import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireUser, respond } from "@/server/http";
import { trackOrder } from "@/services/orders";

export const maxDuration = 300;

const CHECK_EVERY_MS = 4000;
/** Close before the hosting limit. The browser connects again by itself. */
const CLOSE_AFTER_MS = 240_000;

/** Pushes the order to the browser whenever its status or remaining time changes (server-sent events). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const user = await requireUser(request);
    const { id } = await params;
    const db = getDb();
    let order = await trackOrder(db, user.id, id); // Answers 404 before the stream starts.

    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const started = Date.now();
        let sent = "";
        try {
          while (!request.signal.aborted) {
            const data = JSON.stringify(order);
            controller.enqueue(encoder.encode(data === sent ? ": still here\n\n" : `data: ${data}\n\n`));
            sent = data;
            if (order.status === "DELIVERED" || order.status === "CANCELLED" || Date.now() - started > CLOSE_AFTER_MS) break;
            await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
            order = await trackOrder(db, user.id, id);
          }
          controller.close();
        } catch (error) {
          if (!request.signal.aborted) {
            console.error(error);
            try { controller.close(); } catch { /* Already closed. */ }
          }
        }
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" } });
  });
}
