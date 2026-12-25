import Anthropic from "@anthropic-ai/sdk";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireSecret } from "@/config";
import { getDb } from "@/db/client";
import { GenieStopped, runTurn } from "@/genie/agent";
import { connectGenie } from "@/genie/connect";
import { SPOKEN } from "@/genie/prompt";
import { buildContext } from "@/genie/context";
import type { GenieEvent } from "@/genie/events";
import { readJson, requireLoggedInUser, respond } from "@/server/http";
import { parseInput } from "@/services/accounts";
import { finishReply, startReply } from "@/services/chat";
import { countUse } from "@/services/rate-limit";
import { getWeather } from "@/services/weather";

export const maxDuration = 120;

const DAY = 24 * 60 * 60;
const input = z.object({ message: z.string().trim().min(1).max(1000), voice: z.boolean().default(false) });

/** Sends the reply as it is written: one JSON event per line. */
export async function POST(request: NextRequest) {
  return respond(async () => {
    const user = await requireLoggedInUser(request);
    const { message, voice } = parseInput(input, await readJson(request));
    const db = getDb();
    // One slow call must not use up the whole request: 30 seconds each, and no new call after 55.
    const claude = new Anthropic({ apiKey: requireSecret("ANTHROPIC_API_KEY"), timeout: 30_000, maxRetries: 1 });
    const deadline = Date.now() + 55_000;
    // Limits per person and for the whole site, so nobody can run up a big bill.
    await countUse(db, `chat:${user.id}`, { max: 150, windowSeconds: DAY });
    await countUse(db, "chat:everyone", { max: 3000, windowSeconds: DAY });
    const { id, history } = await startReply(db, user.id);

    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        const emit = (event: GenieEvent) => {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            open = false; // The visitor left. Finish anyway, so the chat is saved.
          }
        };
        let added: Anthropic.MessageParam[] = [];
        try {
          const [context, mcp] = await Promise.all([getWeather(user.city).then((weather) => buildContext(db, user, new Date(), weather)), connectGenie(db, user)]);
          const turn = await runTurn({ model: claude.messages, mcp, history, context: voice ? `${context}\n${SPOKEN}` : context, userText: message, emit, deadline });
          added = turn.messages;
          console.log(JSON.stringify({ event: "genie_turn", model_calls: turn.modelCalls, tools: turn.toolCalls.map((call) => call.name), ...turn.usage }));
        } catch (error) {
          console.error(error);
          // Tools may already have run. Save what happened, so the chat never forgets a placed order.
          const stopped = error instanceof GenieStopped ? error : null;
          added = stopped?.partial ?? [];
          emit({ type: "error", message: stopped?.orderPlaced
            ? "Your order was placed, but Genie couldn't finish its reply. The order is shown above."
            : stopped?.cause instanceof Anthropic.RateLimitError || error instanceof Anthropic.RateLimitError
              ? "Genie is very busy. Please try again in a minute."
              : "Genie couldn't finish that. Your cart is safe. Please try again." });
        }
        try {
          await finishReply(db, id, added);
        } catch (error) {
          console.error(error);
        }
        emit({ type: "done" });
        try {
          controller.close();
        } catch {
          // Already closed, because the visitor left.
        }
      },
    });
    return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
  });
}
