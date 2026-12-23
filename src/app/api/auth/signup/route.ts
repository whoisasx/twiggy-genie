import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { SESSION_COOKIE, clientIp, readJson, refuseOtherSites, respond, sessionCookie } from "@/server/http";
import { publicProfile, signUp } from "@/services/accounts";
import { countUse } from "@/services/rate-limit";

export async function POST(request: Request) {
  return respond(async () => {
    refuseOtherSites(request);
    const db = getDb();
    await countUse(db, `signup:${clientIp(request)}`, { max: 20, windowSeconds: 60 * 60 });
    const { user, token, expiresAt } = await signUp(db, await readJson(request));
    (await cookies()).set(SESSION_COOKIE, token, sessionCookie(expiresAt));
    return { profile: publicProfile(user) };
  });
}
