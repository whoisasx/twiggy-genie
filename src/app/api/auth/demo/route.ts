import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { SESSION_COOKIE, clientIp, refuseOtherSites, respond, sessionCookie } from "@/server/http";
import { createDemoUser, publicProfile } from "@/services/accounts";
import { countUse } from "@/services/rate-limit";

/** One click to try the app: a throwaway account with a ready-made profile, and no email or password. */
export async function POST(request: Request) {
  return respond(async () => {
    refuseOtherSites(request);
    const db = getDb();
    await countUse(db, `demo:${clientIp(request)}`, { max: 10, windowSeconds: 60 * 60 });
    await countUse(db, "demo:everyone", { max: 400, windowSeconds: 24 * 60 * 60 });
    const { user, token, expiresAt } = await createDemoUser(db);
    (await cookies()).set(SESSION_COOKIE, token, sessionCookie(expiresAt));
    return { profile: publicProfile(user) };
  });
}
