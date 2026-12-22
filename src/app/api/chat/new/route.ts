import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireUser, respond } from "@/server/http";
import { newConversation } from "@/services/chat";

/** Starts an empty chat. The cart and orders stay. */
export async function POST(request: NextRequest) {
  return respond(async () => {
    await newConversation(getDb(), (await requireUser(request)).id);
    return { ok: true };
  });
}
