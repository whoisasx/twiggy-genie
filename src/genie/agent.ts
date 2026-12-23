import Anthropic from "@anthropic-ai/sdk";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { config } from "../config";
import { finishEvents, startEvent } from "./describe";
import type { GenieEvent } from "./events";
import { SYSTEM_PROMPT } from "./prompt";

/** Stops a confused model from calling tools forever. */
const MAX_MODEL_CALLS = 12;
const MAX_TOKENS = 8000;

/** The one part of the Claude SDK we use, so tests can replace it. */
export type Model = Pick<Anthropic["messages"], "stream">;

export interface ToolCall { name: string; input: unknown; failed: boolean; result: unknown }

export interface TurnResult {
  /** Everything to add to the saved chat. */
  messages: Anthropic.MessageParam[];
  text: string;
  toolCalls: ToolCall[];
  modelCalls: number;
  usage: { input: number; cacheRead: number; cacheWrite: number; output: number };
}

export class GenieStopped extends Error {}

function readResult(result: CallToolResult): { text: string; data: unknown } {
  const text = result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
  if (result.structuredContent) return { text, data: result.structuredContent };
  try {
    return { text, data: JSON.parse(text) };
  } catch {
    return { text, data: { error: { message: text } } };
  }
}

/** Answers one user message: ask Claude, run the tools it wants, give back the results, repeat until it is done. */
export async function runTurn(options: {
  model: Model;
  mcp: Client;
  history: Anthropic.MessageParam[];
  context: string;
  userText: string;
  emit?: (event: GenieEvent) => void;
}): Promise<TurnResult> {
  const emit = options.emit ?? (() => {});
  const { tools: mcpTools } = await options.mcp.listTools();
  const tools: Anthropic.Tool[] = mcpTools.map((tool) => ({
    name: tool.name, description: tool.description, input_schema: tool.inputSchema as Anthropic.Tool.InputSchema, eager_input_streaming: true,
  }));

  const added: Anthropic.MessageParam[] = [{
    role: "user", content: [{ type: "text", text: `<context>${options.context}</context>` }, { type: "text", text: options.userText }],
  }];
  const result: TurnResult = {
    messages: added, text: "", toolCalls: [], modelCalls: 0, usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  };

  /** Previews made during this turn. The user hasn't seen them yet, so they can't have said yes to them. */
  const unseenPreviews = new Set<string>();
  /** Set when the server asks for an approval in this turn. The user has to answer that first. */
  let approvalPending = false;
  const notYes = looksLikeNotYes(options.userText);

  const runTool = async (block: Anthropic.ToolUseBlock): Promise<Anthropic.ToolResultBlockParam> => {
    emit(startEvent(block.id, block.name, block.input));
    const confirmationId = (block.input as { confirmation_id?: unknown } | null)?.confirmation_id;
    let outcome: { failed: boolean; text: string; data: unknown };
    const refusal = block.name !== "place_order" ? null
      : typeof confirmationId === "string" && unseenPreviews.has(confirmationId.trim())
        ? "The user has not seen this preview yet. Show it and wait for their yes."
        : approvalPending ? "The user has not answered the approval question yet. Ask it and wait for their yes."
          : notYes ? "The user's newest message is a question or a no, not a yes. Answer it, and place the order only after a clear yes."
            : null;
    if (refusal) {
      const data = { error: { code: "USER_HAS_NOT_CONFIRMED", message: refusal } };
      outcome = { failed: true, text: JSON.stringify(data), data };
    } else {
      // The MCP server checks the input against its schema before running anything.
      const reply = await options.mcp.callTool({ name: block.name, arguments: block.input as Record<string, unknown> }) as CallToolResult;
      outcome = { failed: reply.isError === true, ...readResult(reply) };
    }
    if (block.name === "place_order" && (outcome.data as { error?: { code?: string } } | null)?.error?.code === "APPROVAL_REQUIRED") {
      approvalPending = true;
    }
    if (block.name === "preview_order" && !outcome.failed) {
      unseenPreviews.add((outcome.data as { confirmation_id: string }).confirmation_id);
    }
    result.toolCalls.push({ name: block.name, input: block.input, failed: outcome.failed, result: outcome.data });
    for (const event of finishEvents(block.id, block.name, block.input, outcome.failed, outcome.data)) emit(event);
    return { type: "tool_result", tool_use_id: block.id, content: outcome.text, is_error: outcome.failed };
  };

  while (true) {
    const lastChance = result.modelCalls === MAX_MODEL_CALLS - 1;
    const message = await askClaude(options.model, {
      model: config.GENIE_MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: config.GENIE_EFFORT },
      // Two cache points: the fixed part shared by all users, and this chat so far.
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      cache_control: { type: "ephemeral" },
      tools,
      ...(lastChance ? { tool_choice: { type: "none" as const } } : {}),
      messages: [...options.history, ...added],
    }, (delta) => {
      result.text += delta;
      emit({ type: "text", delta });
    });

    result.modelCalls += 1;
    result.usage.input += message.usage.input_tokens;
    result.usage.cacheRead += message.usage.cache_read_input_tokens ?? 0;
    result.usage.cacheWrite += message.usage.cache_creation_input_tokens ?? 0;
    result.usage.output += message.usage.output_tokens;

    const calls = message.content.filter((block) => block.type === "tool_use");
    if (message.stop_reason === "tool_use" && calls.length > 0 && !lastChance) {
      added.push({ role: "assistant", content: message.content });
      // One after another: "add, then preview" must happen in that order.
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const call of calls) results.push(await runTool(call));
      added.push({ role: "user", content: results });
      if (result.text && !result.text.endsWith("\n")) result.text += "\n";
      continue;
    }
    // A reply that was cut off or declined can hold half a tool call, so it is never run or saved.
    if (message.stop_reason !== "end_turn" || calls.length > 0 || !message.content.some((block) => block.type === "text")) {
      throw new GenieStopped(`The model stopped early: ${message.stop_reason}`);
    }
    added.push({ role: "assistant", content: message.content });
    return result;
  }
}

/**
 * True when a message plainly isn't a yes: it asks something, or it starts with a no. The model
 * decides what counts as a yes, but it must never place an order on a message like these.
 */
export function looksLikeNotYes(text: string): boolean {
  const said = text.trim().toLowerCase();
  return said.endsWith("?") || /^(no|nope|nah|nahi|nahin|mat|cancel|stop|wait|ruko|don'?t|do not)(?![a-z])/.test(said);
}

/** Streams one reply. Tries again if the connection drops or a tool call arrives as broken JSON, before any text is shown. */
async function askClaude(model: Model, params: Anthropic.MessageStreamParams, onText: (delta: string) => void): Promise<Anthropic.Message> {
  for (let attempt = 1; ; attempt++) {
    let shown = false;
    try {
      const stream = model.stream(params);
      stream.on("text", (delta) => {
        shown = true;
        onText(delta);
      });
      return await stream.finalMessage();
    } catch (error) {
      // The SDK already retries API errors such as rate limits.
      if (error instanceof Anthropic.APIError || shown || attempt === 3) throw error;
    }
  }
}
