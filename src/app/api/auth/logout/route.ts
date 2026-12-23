import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { SESSION_COOKIE, refuseOtherSites, respond } from "@/server/http";
import { revokeToken } from "@/services/accounts";

export async function POST(request: Request) {
  return respond(async () => {
    refuseOtherSites(request);
    const store = await cookies();
    const token = store.get(SESSION_COOKIE)?.value;
    if (token) await revokeToken(getDb(), token);
    store.delete(SESSION_COOKIE);
    return { ok: true };
  });
}
