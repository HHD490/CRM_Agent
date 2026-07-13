# CRM Golden Demo Task 12 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lock six deterministic CRM golden scenarios and one offline public demo path that reliably exercises the workbench, opportunity library, and simulated CRM sync.

**Architecture:** Extend the existing frozen replay catalog rather than introducing a second inference path. Golden tests run the real session orchestrator against an in-memory migrated database and compare exact final opportunities/events. The public golden-demo button honestly seeds two frozen replay sessions through the existing import API—equipment first, enterprise budget-change second—then navigates to the enterprise workbench so the library already contains the equipment opportunity.

**Tech Stack:** TypeScript, Next.js App Router, Vitest, SQLite/Drizzle, React Testing Library, Playwright.

## Global Constraints

- `AI_MODE=replay` must not require `OPENAI_API_KEY`, microphone access, or network access.
- Use only public `/sessions`, `/opportunities`, and `/sync` product surfaces in the E2E flow.
- Realtime instructions must require explicit `当前说话人：销售 / 客户`; only imported recordings may claim automatic diarization.
- Every simulated result must remain labeled `演示回放`, `黄金演示数据集`, or `模拟 CRM 同步`.
- Do not implement Task 13 or use the in-app browser.

---

### Task 1: Six exact golden scenario projections

**Files:**
- Modify: `src/server/providers/replay/catalog.ts`
- Modify: `src/test/fixtures/golden-scenarios.ts`
- Modify: `src/test/support/replay-orchestrator.ts`
- Create: `src/test/golden-scenarios.test.ts`

**Interfaces:**
- Produces: `goldenScenarioIds`, six fixtures containing final segments, partial events, speaker map, expected domain, incremental/reconcile suggestions, generated IDs, and exact projection.
- Produces: `runGoldenScenario(id)` returning exact domain, per-segment opportunity counts, opportunities, and events.

- [ ] **Step 1: Write failing scenario-contract and exact-projection tests**

Assert the six IDs exactly, assert every fixture contract field, then call `runGoldenScenario` and `toEqual` each fixture's `expectedProjection`. Add explicit assertions for reconciliation-only `nextActions`, `30 万 → 50 万` history, complete equipment leaves, two records, duplicate flag, sales-only count zero, and explicit cancellation to `lost`.

- [ ] **Step 2: Verify RED**

Run: `AI_MODE=replay pnpm vitest run src/test/golden-scenarios.test.ts`

Expected: FAIL because the six fixture contracts and runner do not exist.

- [ ] **Step 3: Implement the minimal catalog and runner**

Use deterministic session ID `session-1`, timestamp `2026-07-13T00:00:00.000Z`, and explicit generated ID sequences. Keep `sales_only_introduction` as a compatibility replay fixture for existing Task 5 tests.

- [ ] **Step 4: Verify GREEN**

Run: `AI_MODE=replay pnpm vitest run src/test/golden-scenarios.test.ts`

Expected: six exact projections PASS.

---

### Task 2: Honest two-session public replay dataset

**Files:**
- Modify: `src/app/api/sessions/import/route.test.ts`
- Modify: `src/app/api/sessions/import/route.ts`
- Modify: `src/features/workbench/SessionStart.test.tsx`
- Modify: `src/features/workbench/SessionStart.tsx`

**Interfaces:**
- The replay import form accepts any frozen catalog scenario only when `AI_MODE=replay`.
- `载入黄金演示数据集` imports `equipment_procurement` without navigation, then `enterprise_budget_change` and navigates to that completed session.

- [ ] **Step 1: Write failing dynamic-replay and UI tests**

The route test requests equipment while the default configured replay remains enterprise and expects a complete equipment projection without `fetch`. The component test expects two import requests in order, honest dataset copy, and navigation only to the enterprise session after both streams complete.

- [ ] **Step 2: Verify RED**

Run: `AI_MODE=replay pnpm vitest run src/app/api/sessions/import/route.test.ts src/features/workbench/SessionStart.test.tsx`

Expected: route rejects the non-default scenario and UI makes only one request.

- [ ] **Step 3: Implement per-request replay providers and sequential dataset loading**

Create a request-scoped replay runtime using the selected frozen STT/analyzer scenario while reusing the application repositories, audio store, clock, and ID factory. Refactor import-stream consumption so dataset seeding can suppress navigation for equipment and navigate after the enterprise import completes.

- [ ] **Step 4: Verify GREEN**

Run the same focused command and expect PASS.

---

### Task 3: Offline Playwright path and operator documentation

**Files:**
- Create: `e2e/demo-flow.spec.ts`
- Create: `docs/demo-script.md`
- Create: `public/demo/README.md`
- Modify: `playwright.config.ts` only if an isolated replay database/environment is required.

**Interfaces:**
- Produces: `AI_MODE=replay pnpm test:e2e` gate with no API key.
- Produces: exact two-to-three-minute live/replay operator script and public demo-data disclosure.

- [ ] **Step 1: Write the failing Playwright flow and doc-contract test**

The flow is `/` → `开始商机识别` → `载入黄金演示数据集` → workbench `华东 CRM 升级项目` plus `30 万 → 50 万` → library `边缘服务器采购` → simulated sync `CRM-OPP-`. Block external HTTP(S) requests and fail if `OPENAI_API_KEY` is present in the web-server environment. The doc contract requires explicit current-speaker controls, file-only diarization wording, provider-failure-to-replay rehearsal, and pre-demo checks.

- [ ] **Step 2: Verify RED**

Run unit doc contract and `AI_MODE=replay OPENAI_API_KEY= pnpm test:e2e`; expect missing docs/UI behavior to fail.

- [ ] **Step 3: Add the minimal E2E and documents**

Use role/name locators and state assertions, not sleeps. State clearly that the demo button loads two frozen sessions and simulated sync never writes an external CRM.

- [ ] **Step 4: Verify GREEN**

Run: `AI_MODE=replay OPENAI_API_KEY= pnpm test:e2e`

Expected: PASS using the planned project Playwright workflow.

---

### Task 4: Complete verification and commit

**Files:**
- Create: `.superpowers/sdd/task-12-report.md`

- [ ] **Step 1: Run all gates**

```bash
AI_MODE=replay pnpm vitest run src/test/golden-scenarios.test.ts
AI_MODE=replay pnpm test
AI_MODE=replay pnpm lint
pnpm exec tsc --noEmit
AI_MODE=replay pnpm build
AI_MODE=replay OPENAI_API_KEY= pnpm test:e2e
pnpm db:generate
git diff --check
```

- [ ] **Step 2: Record evidence and boundaries**

Document RED/GREEN outputs, exact scenario coverage, offline E2E result, provider-failure rehearsal, honest replay/simulated wording, and any pre-existing build warning.

- [ ] **Step 3: Commit**

```bash
git add src/test src/server/providers/replay src/app/api/sessions/import src/features/workbench e2e docs/demo-script.md public/demo playwright.config.ts
git commit -m "test: lock golden CRM agent demo flows"
```
