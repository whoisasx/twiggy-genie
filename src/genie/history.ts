import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import { finishEvents } from "./describe";
import { applyEvent, type ChatItem, type GenieEvent } from "./events";

/** Rebuilds the chat on screen from the saved messages, by replaying the same events as the live chat. */
export function toChatItems(messages: MessageParam[]): ChatItem[] {
  const calls = new Map<string, { name: string; input: unknown }>();
  const events: GenieEvent[] = [];
  for (const { role, content } of messages) {
    if (typeof content === "string") continue;
    for (const block of content) {
      if (block.type === "text" && !(role === "user" && block.text.startsWith("<context>"))) {
        events.push(role === "user" ? { type: "user", text: block.text } : { type: "text", delta: block.text });
      } else if (block.type === "tool_use") {
        calls.set(block.id, { name: block.name, input: block.input });
      } else if (block.type === "tool_result") {
        const call = calls.get(block.tool_use_id);
        if (!call) continue;
        let result: unknown = null;
        try {
          result = JSON.parse(String(block.content));
        } catch {
          // Not JSON, for example an input error. The step is still shown as failed.
        }
        events.push(...finishEvents(block.tool_use_id, call.name, call.input, block.is_error === true, result));
      }
    }
  }
  return events.reduce(applyEvent, []);
}
