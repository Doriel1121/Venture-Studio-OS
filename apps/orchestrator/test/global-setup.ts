import { fileURLToPath } from "node:url";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres://vsos:vsos@localhost:5432/vsos";
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://vsos:vsos@localhost:5432/vsos_test";

/** Creates a fresh `vsos_test` database and applies all migrations once per test session. */
export default async function setup() {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query("DROP DATABASE IF EXISTS vsos_test WITH (FORCE)");
  await admin.query("CREATE DATABASE vsos_test");
  await admin.end();

  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 1 });
  await pool.query("CREATE EXTENSION IF NOT EXISTS vector");
  await migrate(drizzle(pool), { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
  await pool.end();
}
