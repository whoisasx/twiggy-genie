import { getDb } from "@/db/client";
import { clientIp, readJson, respond } from "@/server/http";
import { createTestUser } from "@/services/accounts";
import { countUse } from "@/services/rate-limit";

/** Part of the contest contract: makes a fresh user and returns its MCP token. */
export async function POST(request: Request) {
  return respond(async () => {
    const db = getDb();
    await countUse(db, `test-token:${clientIp(request)}`, { max: 500, windowSeconds: 60 * 60 });
    const { token, warnings } = await createTestUser(db, await readJson(request));
    return Response.json(warnings.length > 0 ? { token, warnings } : { token }, { headers: { "cache-control": "no-store" } });
  });
}
