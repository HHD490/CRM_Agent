import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import BetterSqlite3 from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

import * as schema from "./schema";

export type AppDatabase = BetterSQLite3Database<typeof schema>;
const moduleUrl = import.meta.url;
const migrationsFolder = fileURLToPath(new URL("../../../drizzle", moduleUrl));

export function createDatabase(filename = process.env.DATABASE_URL ?? "./data/crm-agent.sqlite") {
  if (filename !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }
  const sqlite = new BetterSqlite3(filename);
  sqlite.pragma("foreign_keys = ON");
  return drizzle(sqlite, { schema });
}

export function createTestDatabase(): AppDatabase {
  const database = createDatabase(":memory:");
  migrate(database, { migrationsFolder });
  return database;
}
