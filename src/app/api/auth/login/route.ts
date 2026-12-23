import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { SESSION_COOKIE, clientIp, readJson, refuseOtherSites, respond, sessionCookie } from "@/server/http";
import { logIn, publicProfile } from "@/services/accounts";
import { countUse } from "@/services/rate-limit";

export async function POST(request: Request) {
  return respond(async () => {
    refuseOtherSites(request);
    const db = getDb();
    await countUse(db, `login-ip:${clientIp(request)}`, { max: 60, windowSeconds: 15 * 60 });
    const { user, token, expiresAt } = await logIn(db, await readJson(request), new Date(), clientIp(request));
    (await cookies()).set(SESSION_COOKIE, token, sessionCookie(expiresAt));
    return { profile: publicProfile(user) };
  });
}
