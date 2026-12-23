import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireLoggedInUser, respond } from "@/server/http";
import { replaceMcpToken } from "@/services/accounts";

/** For connecting Claude, Cursor or another assistant to your own account. */
export async function POST(request: NextRequest) {
  return respond(async () => {
    const { token, expiresAt } = await replaceMcpToken(getDb(), (await requireLoggedInUser(request)).id);
    return Response.json({ token, expires_at: expiresAt.toISOString() }, { headers: { "cache-control": "no-store" } });
  });
}
