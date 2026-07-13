import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:3000",
  },
  webServer: {
    command: "pnpm dev",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: false,
    env: {
      AI_MODE: "replay",
      REPLAY_SCENARIO: "enterprise_budget_change",
      OPENAI_API_KEY: "",
      DATABASE_URL: `/tmp/crm-agent-e2e-${process.pid}.db`,
    },
  },
});
