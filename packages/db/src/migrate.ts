import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./index.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");

const { db, pool } = createDb(url, { max: 1 });
try {
  // Extensions must exist before the first migration creates vector columns.
  // docker/postgres/init.sql does this too, but managed databases don't run it.
  await pool.query("CREATE EXTENSION IF NOT EXISTS vector");
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
  console.log("Migrations applied.");
} finally {
  await pool.end();
}
