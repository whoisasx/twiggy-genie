import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { requireSecret } from "../config";
import * as schema from "./schema";

/** Works for both the real database and the in-memory one used by the tests. */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

let shared: Database | undefined;

/** Connects on first use, so the build doesn't need a database. */
export function getDb(): Database {
  shared ??= drizzle(new Pool({ connectionString: requireSecret("DATABASE_URL"), max: 5 }), { schema });
  return shared;
}
