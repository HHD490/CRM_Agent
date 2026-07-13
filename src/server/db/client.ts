import { mkdirSync } from "node:fs";
import path from "node:path";

import BetterSqlite3 from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";

import * as schema from "./schema";

export type AppDatabase = BetterSQLite3Database<typeof schema>;
export const DEFAULT_DATABASE_URL = "./data/crm-agent.db";

export function createDatabase(filename = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL) {
  if (filename !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }
  const sqlite = new BetterSqlite3(filename);
  sqlite.pragma("foreign_keys = ON");
  return drizzle(sqlite, { schema });
}
