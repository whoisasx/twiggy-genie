import { eq, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { rateLimits } from "../db/schema";
import { AppError } from "./errors";

/**
 * Counts one use and refuses once the limit is passed. Kept in the database because serverless
 * copies of the app don't share memory. A single statement, so parallel requests can't slip through.
 */
export async function countUse(
  db: Database,
  key: string,
  limit: { max: number; windowSeconds: number },
  now = new Date(),
): Promise<void> {
  const resetsAt = new Date(now.getTime() + limit.windowSeconds * 1000);
  const nowText = now.toISOString();
  const [row] = await db.insert(rateLimits).values({ key, used: 1, resetsAt }).onConflictDoUpdate({
    target: rateLimits.key,
    set: {
      used: sql`case when ${rateLimits.resetsAt} <= ${nowText}::timestamptz then 1 else ${rateLimits.used} + 1 end`,
      resetsAt: sql`case when ${rateLimits.resetsAt} <= ${nowText}::timestamptz then excluded.resets_at else ${rateLimits.resetsAt} end`,
    },
  }).returning();
  if (row.used > limit.max) {
    const seconds = Math.max(1, Math.ceil((row.resetsAt.getTime() - now.getTime()) / 1000));
    throw new AppError("RATE_LIMITED", "Too many tries. Please wait and try again.", { retry_after_seconds: seconds });
  }
}

/** Forgets a count, for example failed logins once the right password arrives. */
export async function clearUse(db: Database, key: string): Promise<void> {
  await db.delete(rateLimits).where(eq(rateLimits.key, key));
}
