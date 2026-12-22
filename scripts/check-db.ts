import { config } from "dotenv";
import { sql } from "drizzle-orm";
config({ path: ".env.local", quiet: true });

/** Read-only: prints what is in the connected database. */
async function main() {
  const { getDb } = await import("../src/db/client");
  const started = Date.now();
  const result = await getDb().execute(sql`
    select (select count(*)::int from restaurants) as restaurants,
           (select count(*)::int from restaurants where not is_open) as closed,
           (select count(*)::int from dishes) as dishes,
           (select count(distinct city)::int from restaurants) as cities,
           (select count(*)::int from dishes where 'peanut' = any(allergens)) as peanut_dishes,
           (select count(*)::int from users) as users`);
  console.log((result as unknown as { rows: unknown[] }).rows[0], `${Date.now() - started} ms`);
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
