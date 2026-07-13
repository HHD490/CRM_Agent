import { defineConfig } from "@playwright/test";
import path from "node:path";

import { createE2eDatabaseDirectory } from "./e2e/database-lifecycle";
import { BROWSER_HTTP_ORIGIN } from "./e2e/network-policy";

const databaseDirectory =
  process.env.CRM_E2E_DATABASE_DIRECTORY ?? createE2eDatabaseDirectory();
process.env.CRM_E2E_DATABASE_DIRECTORY = databaseDirectory;
const nodeOptions = [
  process.env.NODE_OPTIONS,
  `--import=${path.resolve("e2e/network-guard.mjs")}`,
].filter(Boolean).join(" ");

export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: BROWSER_HTTP_ORIGIN,
  },
  webServer: {
    command: "pnpm dev --hostname 127.0.0.1",
    url: BROWSER_HTTP_ORIGIN,
    reuseExistingServer: false,
    env: {
      AI_MODE: "replay",
      REPLAY_SCENARIO: "enterprise_budget_change",
      OPENAI_API_KEY: "",
      E2E_LOOPBACK_ONLY: "1",
      NODE_OPTIONS: nodeOptions,
      DATABASE_URL: path.join(databaseDirectory, "crm-agent.db"),
    },
  },
});
