import path from "node:path";
import { fileURLToPath } from "node:url";

import { migrate } from "drizzle-orm/better-sqlite3/migrator";

import { createDatabase, type AppDatabase } from "@/server/db/client";

const migrationsFolder = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "drizzle",
);

export function createTestDatabase(): AppDatabase {
  const database = createDatabase(":memory:");
  migrate(database, { migrationsFolder });
  return database;
}
