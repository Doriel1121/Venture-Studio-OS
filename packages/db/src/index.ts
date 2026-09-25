import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

export * from "./schema.js";
export { schema };
export { OPTIFLOW_PROFILE } from "./fixtures/optiflow.js";

export type Database = NodePgDatabase<typeof schema>;

export function createDb(connectionString: string, options: { max?: number } = {}) {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 });
  const db: Database = drizzle(pool, { schema });
  return { db, pool };
}
