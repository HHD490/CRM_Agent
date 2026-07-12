# CRM Opportunity Agent PoC Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a demo-stable web application that turns uploaded or live two-person Mandarin conversations into evidence-backed, continuously updated CRM opportunities, with correction tools, exports, and simulated CRM sync.

**Architecture:** Use one Next.js/TypeScript application for UI and server routes, a SQLite event-backed store, and strict domain services between AI suggestions and persisted opportunity state. OpenAI adapters provide diarized file/realtime transcription and structured opportunity analysis; replay adapters use frozen fixtures so the complete demo remains available without external APIs.

**Tech Stack:** Node.js 22, pnpm 10, Next.js 16 App Router, React 19, TypeScript, Zod, Drizzle ORM with SQLite/better-sqlite3, OpenAI JavaScript SDK, Vitest/Testing Library, Playwright.

**Approved Design:** `docs/superpowers/specs/2026-07-12-crm-opportunity-agent-poc-design.md`

## Global Constraints

- Single demo user; no login, tenant, organization, or role system.
- Support MP3, WAV, and M4A demo files up to 10 minutes.
- Primary speech scope is one salesperson and one customer, Mandarin with occasional English product names.
- Create an opportunity only when customer-side evidence contains both a concrete business need and buying/progression intent.
- Unknown values remain `null`; never infer missing customer, amount, date, quantity, or decision-maker facts.
- AI suggestions never write directly to SQLite; all mutations pass through the deterministic state manager.
- Every AI-created or AI-updated field stores transcript segment evidence.
- Uploaded and realtime demo audio is stored locally by session so evidence can seek to the corresponding timestamp.
- Manual field edits are locked against silent AI overwrite.
- File and realtime flows share the same normalized transcript and opportunity pipeline.
- Stable transcript segments trigger analysis; partial transcript text is display-only.
- Realtime final segments are debounced for 1.5 seconds; the UI measures the target of an applied opportunity change within about 5 seconds of segment finalization.
- Finish every session with a full reconciliation pass.
- Default live adapters use `gpt-4o-transcribe-diarize` for diarized transcription and a configurable Responses API model for structured analysis.
- `AI_MODE=replay` must run the complete demo with no network access and must visibly label the session “演示回放”.
- No real CRM integration; sync produces a clearly labeled simulated external ID.

---

## Planned File Structure

```text
src/
  app/
    api/
      exports/opportunities/route.ts
      opportunities/route.ts
      opportunities/[opportunityId]/route.ts
      opportunities/[opportunityId]/merge/route.ts
      opportunities/[opportunityId]/split/route.ts
      realtime/call/route.ts
      sessions/route.ts
      sessions/import/route.ts
      sessions/[sessionId]/route.ts
      sessions/[sessionId]/audio/route.ts
      sessions/[sessionId]/reconcile/route.ts
      sessions/[sessionId]/segments/route.ts
      sync/route.ts
    opportunities/page.tsx
    sessions/[sessionId]/page.tsx
    sync/page.tsx
    globals.css
    layout.tsx
    page.tsx
  features/
    opportunities/OpportunityDetail.tsx
    opportunities/OpportunityLibrary.tsx
    opportunities/OpportunityCard.tsx
    realtime/useRealtimeTranscription.ts
    sync/SyncPanel.tsx
    workbench/SessionControls.tsx
    workbench/TranscriptPane.tsx
    workbench/Workbench.tsx
  lib/
    domain/context.ts
    domain/domain-packs.ts
    domain/schemas.ts
    domain/state-manager.ts
    domain/types.ts
  server/
    db/client.ts
    db/repositories.ts
    db/schema.ts
    providers/analyzer/openai-analyzer.ts
    providers/analyzer/replay-analyzer.ts
    providers/analyzer/types.ts
    providers/stt/openai-stt.ts
    providers/stt/replay-stt.ts
    providers/stt/types.ts
    services/provider-factory.ts
    services/session-orchestrator.ts
    storage/audio-store.ts
  test/
    fixtures/golden-scenarios.ts
    setup.ts
e2e/
  demo-flow.spec.ts
drizzle.config.ts
eslint.config.mjs
playwright.config.ts
vitest.config.ts
```

The boundaries are deliberate: `providers` translate external services, `domain` owns business rules without framework dependencies, `repositories` own persistence, `services` orchestrate use cases, and `features` render UI.

---

### Task 1: Bootstrap the Tested Next.js Application

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `next.config.ts`
- Create: `eslint.config.mjs`
- Create: `vitest.config.ts`
- Create: `playwright.config.ts`
- Create: `src/test/setup.ts`
- Create: `src/app/layout.tsx`
- Create: `src/app/page.tsx`
- Create: `src/app/globals.css`
- Create: `.env.example`
- Modify: `.gitignore`

**Interfaces:**
- Produces: build/test commands used by every later task.
- Produces: environment contract `OPENAI_API_KEY`, `OPPORTUNITY_MODEL`, `STT_MODEL`, `REALTIME_MODEL`, `AI_MODE`, `DATABASE_URL`.

- [ ] **Step 1: Write the failing shell-level smoke check**

Run before creating `package.json`:

```bash
pnpm test
```

Expected: FAIL because the repository has no package manifest.

- [ ] **Step 2: Add the package manifest and dependencies**

Create `package.json` with these scripts and dependencies, then run `pnpm install` so `pnpm-lock.yaml` freezes the resolved versions. Run `pnpm exec playwright install chromium` once so the end-to-end gate has a browser:

```json
{
  "name": "crm-opportunity-agent-poc",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "lint": "eslint .",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "playwright test",
    "db:generate": "drizzle-kit generate",
    "db:migrate": "drizzle-kit migrate"
  },
  "dependencies": {
    "better-sqlite3": "latest",
    "drizzle-orm": "latest",
    "lucide-react": "latest",
    "nanoid": "latest",
    "next": "16.x",
    "openai": "latest",
    "react": "19.x",
    "react-dom": "19.x",
    "zod": "latest"
  },
  "devDependencies": {
    "@playwright/test": "latest",
    "@testing-library/jest-dom": "latest",
    "@testing-library/react": "latest",
    "@types/better-sqlite3": "latest",
    "@types/node": "latest",
    "@types/react": "latest",
    "@types/react-dom": "latest",
    "drizzle-kit": "latest",
    "eslint": "latest",
    "eslint-config-next": "16.x",
    "jsdom": "latest",
    "typescript": "latest",
    "vitest": "latest"
  }
}
```

- [ ] **Step 3: Add minimal app and test configuration**

Create a server-rendered home page with links to `/sessions/new`, `/opportunities`, and `/sync`. Configure ESLint with `eslint-config-next/core-web-vitals` and `eslint-config-next/typescript`. Configure Vitest with `environment: "jsdom"`, `setupFiles: ["./src/test/setup.ts"]`, and alias `@` to `./src`. Configure Playwright to start `pnpm dev` on port 3000. Add `.env.example`:

```js
// eslint.config.mjs
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  globalIgnores([".next/**", "drizzle/**", "playwright-report/**", "test-results/**"])
]);
```

```dotenv
OPENAI_API_KEY=
OPPORTUNITY_MODEL=gpt-5-mini
STT_MODEL=gpt-4o-transcribe-diarize
REALTIME_MODEL=gpt-realtime
AI_MODE=replay
DATABASE_URL=./data/crm-agent.db
```

Append these entries to `.gitignore`:

```gitignore
.next/
node_modules/
data/
test-results/
playwright-report/
.env
```

- [ ] **Step 4: Verify the baseline**

Run:

```bash
pnpm test
pnpm build
```

Expected: Vitest exits 0 with no test failures; Next.js production build succeeds.

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml tsconfig.json next.config.ts eslint.config.mjs vitest.config.ts playwright.config.ts src/test src/app .env.example .gitignore
git commit -m "chore: bootstrap CRM agent app"
```

---

### Task 2: Define Domain Contracts and Field Semantics

**Files:**
- Create: `src/lib/domain/types.ts`
- Create: `src/lib/domain/schemas.ts`
- Create: `src/lib/domain/domain-packs.ts`
- Test: `src/lib/domain/schemas.test.ts`

**Interfaces:**
- Produces: `TranscriptSegment`, `Opportunity`, `OpportunitySuggestion`, `AnalysisResult`, `OpportunityEvent`, `DomainPack`.
- Produces: `opportunitySuggestionSchema.parse(input)` for provider validation.

- [ ] **Step 1: Write failing schema tests**

```ts
import { describe, expect, it } from "vitest";
import { opportunitySuggestionSchema } from "./schemas";

describe("opportunitySuggestionSchema", () => {
  it("requires evidence for every changed field", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: { budget: { raw: "50 万", amountMin: 500000, amountMax: 500000, currency: "CNY" } },
      evidence: {},
      confidence: "high",
      reason: "客户修改预算"
    });
    expect(result.success).toBe(false);
  });

  it("accepts NOOP without field changes", () => {
    expect(opportunitySuggestionSchema.parse({
      operation: "NOOP",
      targetOpportunityId: null,
      fields: {},
      evidence: {},
      confidence: "high",
      reason: "仅为销售产品介绍"
    }).operation).toBe("NOOP");
  });
});
```

- [ ] **Step 2: Run the tests and confirm failure**

Run: `pnpm vitest run src/lib/domain/schemas.test.ts`

Expected: FAIL because `./schemas` does not exist.

- [ ] **Step 3: Implement the domain types and strict schemas**

Use explicit unions:

```ts
export type Confidence = "high" | "medium" | "low";
export type DomainId = "general" | "enterprise_software" | "equipment_procurement";
export type OpportunityOperation = "CREATE" | "UPDATE" | "FLAG_DUPLICATE" | "MARK_LOST" | "NOOP";
export type OpportunityStage = "initial_interest" | "needs_confirmed" | "solution_evaluation" | "poc" | "commercial_negotiation" | "won" | "lost" | "cancelled";

export interface TranscriptSegment {
  id: string;
  sessionId: string;
  speaker: string;
  role: "sales" | "customer" | "unknown";
  startMs: number;
  endMs: number;
  text: string;
  isFinal: true;
  confidence: Confidence | null;
}

export interface AnalysisResult {
  detectedDomain: DomainId;
  rollingSummary: string;
  suggestions: OpportunitySuggestion[];
}
```

Define `OpportunityFields` with nullable common fields and `enterpriseSoftware`/`equipmentProcurement` extension objects. Define `OpportunitySuggestion` with `fields: Partial<OpportunityFields>` and `evidence: Partial<Record<keyof OpportunityFields, string[]>>`. Define `Opportunity.fieldConfidence` with the same field keys. Add a Zod `superRefine` that rejects every changed field lacking at least one segment ID. `NOOP` must have empty `fields` and `evidence`.

- [ ] **Step 4: Add the three domain packs**

```ts
export const DOMAIN_PACKS = {
  general: { id: "general", label: "通用", vocabulary: [], fields: [] },
  enterprise_software: {
    id: "enterprise_software",
    label: "企业软件",
    vocabulary: ["用户数", "账号", "订阅", "私有化", "集成", "数据迁移", "POC"],
    fields: ["deploymentMode", "userCount", "subscriptionTerm", "integrations", "migration", "pocRequirement"]
  },
  equipment_procurement: {
    id: "equipment_procurement",
    label: "设备采购",
    vocabulary: ["型号", "规格", "数量", "交期", "安装", "调试", "维保"],
    fields: ["model", "specification", "quantity", "delivery", "installation", "warranty"]
  }
} as const;
```

- [ ] **Step 5: Run tests and commit**

Run: `pnpm vitest run src/lib/domain/schemas.test.ts`

Expected: both tests PASS.

```bash
git add src/lib/domain
git commit -m "feat: define opportunity domain contracts"
```

---

### Task 3: Implement the Deterministic Opportunity State Manager

**Files:**
- Create: `src/lib/domain/state-manager.ts`
- Test: `src/lib/domain/state-manager.test.ts`

**Interfaces:**
- Consumes: `Opportunity[]`, `OpportunitySuggestion`, `actor`.
- Produces: `applySuggestion(input): { opportunities: Opportunity[]; events: OpportunityEvent[]; rejected: RejectedChange[] }`.
- Produces: `applyManualEdit`, `mergeOpportunities`, `splitOpportunity`, `undoAiCreate`.

- [ ] **Step 1: Write failing tests for the critical invariants**

```ts
it("updates budget without creating a duplicate and records old/new values", () => {
  const result = applySuggestion({
    opportunities: [existingOpportunity({ budget: { raw: "30 万", amountMin: 300000, amountMax: 300000, currency: "CNY" } })],
    suggestion: suggestion({ operation: "UPDATE", fields: { budget: budget("50 万", 500000) }, evidence: { budget: ["seg-9"] } }),
    actor: "ai"
  });
  expect(result.opportunities).toHaveLength(1);
  expect(result.opportunities[0].fields.budget?.amountMin).toBe(500000);
  expect(result.events[0]).toMatchObject({ type: "field_updated", field: "budget", evidenceSegmentIds: ["seg-9"] });
});

it("rejects AI overwrite of a manually locked field", () => {
  const result = applySuggestion({
    opportunities: [existingOpportunity({ fieldLocks: ["budget"] })],
    suggestion: suggestion({ operation: "UPDATE", fields: { budget: budget("50 万", 500000) }, evidence: { budget: ["seg-9"] } }),
    actor: "ai"
  });
  expect(result.rejected).toEqual([{ field: "budget", reason: "manual_lock", evidenceSegmentIds: ["seg-9"] }]);
});
```

Add separate tests for `CREATE`, `NOOP`, `FLAG_DUPLICATE`, `MARK_LOST`, merge, split, and preventing an undone AI opportunity from being recreated from the same evidence IDs. Add a test proving that a low-confidence suggestion sets `needsReview` on changed critical fields (`budget`, `purchaseTiming`, enterprise `userCount`, equipment `quantity`) while still creating/updating the opportunity.

- [ ] **Step 2: Run tests and verify failure**

Run: `pnpm vitest run src/lib/domain/state-manager.test.ts`

Expected: FAIL because `state-manager.ts` does not exist.

- [ ] **Step 3: Implement minimal pure state transitions**

The main function must validate before copying state:

```ts
export function applySuggestion(input: ApplySuggestionInput): TransitionResult {
  const suggestion = opportunitySuggestionSchema.parse(input.suggestion);
  if (suggestion.operation === "NOOP") return unchanged(input.opportunities);
  if (suggestion.operation === "CREATE") return createFromSuggestion(input, suggestion);
  const target = input.opportunities.find((item) => item.id === suggestion.targetOpportunityId);
  if (!target) return rejectedTarget(input.opportunities, suggestion);
  if (suggestion.operation === "FLAG_DUPLICATE") return flagDuplicate(input, target, suggestion);
  if (suggestion.operation === "MARK_LOST") return markLost(input, target, suggestion);
  return updateFieldsRespectingLocks(input, target, suggestion);
}
```

Use immutable copies. For each update event store `oldValue`, `newValue`, `evidenceSegmentIds`, `actor`, `confidence`, and ISO timestamp. Copy the suggestion confidence into each changed field’s `fieldConfidence`. Manual edits add the field name to `fieldLocks`; AI updates never remove locks. Low-confidence critical fields also enter `needsReviewFields`; a manual edit or later high-confidence evidenced update removes that field from review.

- [ ] **Step 4: Run the focused and full domain tests**

Run:

```bash
pnpm vitest run src/lib/domain/state-manager.test.ts
pnpm vitest run src/lib/domain
```

Expected: all state-manager and schema tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/domain/state-manager.ts src/lib/domain/state-manager.test.ts
git commit -m "feat: add deterministic opportunity state manager"
```

---

### Task 4: Add SQLite Persistence and Event History

**Files:**
- Create: `drizzle.config.ts`
- Create: `src/server/db/client.ts`
- Create: `src/server/db/schema.ts`
- Create: `src/server/db/repositories.ts`
- Test: `src/server/db/repositories.test.ts`

**Interfaces:**
- Produces: `sessionRepository`, `segmentRepository`, `opportunityRepository`, `eventRepository`, `syncRepository`.
- Produces: `saveTransition(sessionId, TransitionResult)` as one SQLite transaction.

- [ ] **Step 1: Write a failing repository transaction test**

```ts
it("persists an opportunity snapshot and its events atomically", () => {
  const db = createTestDatabase();
  const repos = createRepositories(db);
  repos.saveTransition("session-1", transitionFixture());
  expect(repos.opportunities.listBySession("session-1")).toHaveLength(1);
  expect(repos.events.listByOpportunity("opp-1")).toHaveLength(2);
});
```

Also test unique segment IDs, session ordering, and rollback when an event insert fails.

- [ ] **Step 2: Run the test and verify failure**

Run: `pnpm vitest run src/server/db/repositories.test.ts`

Expected: FAIL because the repositories do not exist.

- [ ] **Step 3: Define the schema**

Create tables with these keys:

```ts
export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  sourceType: text("source_type", { enum: ["upload", "realtime", "replay"] }).notNull(),
  title: text("title").notNull(),
  domain: text("domain").notNull(),
  domainMode: text("domain_mode", { enum: ["auto", "manual"] }).notNull().default("auto"),
  status: text("status").notNull(),
  speakerMapJson: text("speaker_map_json").notNull().default("{}"),
  rollingSummary: text("rolling_summary").notNull().default(""),
  audioPath: text("audio_path"),
  createdAt: text("created_at").notNull(),
  endedAt: text("ended_at")
});
```

Add `transcript_segments`, `opportunities`, `opportunity_events`, `suppressed_evidence`, and `sync_records`. Store domain objects as validated JSON only at repository boundaries; keep searchable columns for session ID, status, domain, duplicate flag, and sync status.

- [ ] **Step 4: Implement transaction-safe repositories**

`saveTransition` must use `db.transaction`, upsert each opportunity snapshot, append each event, and add undone evidence IDs to `suppressed_evidence`. Parse all JSON through the Task 2 schemas when reading.

- [ ] **Step 5: Generate migration, run tests, and commit**

Run:

```bash
pnpm db:generate
pnpm vitest run src/server/db/repositories.test.ts
```

Expected: migration is generated and all repository tests PASS.

```bash
git add drizzle.config.ts drizzle src/server/db
git commit -m "feat: persist sessions and opportunity history"
```

---

### Task 5: Build Context Assembly, Replay Providers, and Session Orchestration

**Files:**
- Create: `src/lib/domain/context.ts`
- Create: `src/server/providers/stt/types.ts`
- Create: `src/server/providers/stt/replay-stt.ts`
- Create: `src/server/providers/analyzer/types.ts`
- Create: `src/server/providers/analyzer/replay-analyzer.ts`
- Create: `src/server/services/provider-factory.ts`
- Create: `src/server/services/session-orchestrator.ts`
- Create: `src/test/fixtures/golden-scenarios.ts`
- Test: `src/server/services/session-orchestrator.test.ts`

**Interfaces:**
- Produces: `SttProvider.transcribeFile(file): AsyncIterable<TranscriptEvent>`.
- Produces: `OpportunityAnalyzer.analyze(input): Promise<AnalysisResult>`.
- Produces: `SessionOrchestrator.acceptFinalSegment(sessionId, segment)` and `reconcile(sessionId)`.

Use these provider contracts exactly:

```ts
export type TranscriptEvent =
  | { type: "partial"; text: string; segmentId: string | null }
  | { type: "final"; segment: TranscriptSegment };

export interface SttProvider {
  transcribeFile(input: { sessionId: string; file: File }): AsyncIterable<TranscriptEvent>;
}

export interface OpportunityAnalyzer {
  analyze(input: AnalysisContext): Promise<AnalysisResult>;
}
```

- [ ] **Step 1: Write a failing orchestration test**

```ts
it("creates one opportunity then updates it when the budget changes", async () => {
  const orchestrator = createReplayOrchestrator("enterprise_budget_change");
  for (const segment of goldenScenarios.enterpriseBudgetChange.segments) {
    await orchestrator.acceptFinalSegment("session-1", segment);
  }
  const opportunities = orchestrator.repositories.opportunities.listBySession("session-1");
  expect(opportunities).toHaveLength(1);
  expect(opportunities[0].fields.budget?.amountMin).toBe(500000);
});
```

Add a negative scenario asserting that a salesperson-only product introduction creates zero opportunities.

- [ ] **Step 2: Run the test and verify failure**

Run: `pnpm vitest run src/server/services/session-orchestrator.test.ts`

Expected: FAIL because the orchestrator does not exist.

- [ ] **Step 3: Implement context assembly**

```ts
export function buildAnalysisContext(input: BuildContextInput): AnalysisContext {
  const recent = input.segments.slice(-20);
  return {
    domainPack: DOMAIN_PACKS[input.domain],
    recentSegments: recent,
    rollingSummary: input.rollingSummary,
    currentOpportunities: input.opportunities.map(toAnalyzerSnapshot),
    suppressedEvidenceIds: input.suppressedEvidenceIds
  };
}
```

If 20 segments represent less than 2 minutes, keep up to 20; otherwise keep only segments whose `endMs` is within 2 minutes of the newest segment. The full reconciliation path receives all final segments plus current snapshots.

- [ ] **Step 4: Implement replay providers and orchestrator**

The replay STT provider yields `partial` and `final` events from frozen fixtures with optional timing. The replay analyzer matches fixture segment IDs to a frozen `AnalysisResult`, including detected domain and the next rolling summary. The provider factory selects replay providers when `AI_MODE=replay`.

The orchestrator uses this exact order:

```ts
const context = buildAnalysisContext(await repositories.sessions.analysisInput(sessionId));
const result = await analyzer.analyze(context);
if (context.domainMode === "auto") await repositories.sessions.setDomain(sessionId, result.detectedDomain);
await repositories.sessions.setRollingSummary(sessionId, result.rollingSummary.slice(0, 800));
for (const suggestion of result.suggestions) {
  const current = repositories.opportunities.listBySession(sessionId);
  repositories.saveTransition(sessionId, applySuggestion({ opportunities: current, suggestion, actor: "ai" }));
}
```

In manual domain mode, the analyzer still returns `detectedDomain` for diagnostics but the orchestrator does not change the selected domain. `reconcile(sessionId)` uses all final segments, current snapshots, locks, and suppressed evidence rather than only the recent window.
If no speaker is mapped to `customer`, persist transcript and detected domain but discard all non-`NOOP` suggestions; after the user maps a customer speaker, `PATCH /sessions/:id` triggers full reconciliation. This prevents a salesperson’s introduction from becoming a customer opportunity before roles are known.

- [ ] **Step 5: Run tests and commit**

Run: `pnpm vitest run src/server/services/session-orchestrator.test.ts`

Expected: the update and negative scenarios PASS.

```bash
git add src/lib/domain/context.ts src/server/providers src/server/services src/test/fixtures
git commit -m "feat: orchestrate replay transcription and opportunity updates"
```

---

### Task 6: Expose Session and Opportunity API Routes

**Files:**
- Create: `src/app/api/sessions/route.ts`
- Create: `src/app/api/sessions/[sessionId]/route.ts`
- Create: `src/app/api/sessions/[sessionId]/segments/route.ts`
- Create: `src/app/api/sessions/[sessionId]/reconcile/route.ts`
- Create: `src/app/api/opportunities/route.ts`
- Create: `src/app/api/opportunities/[opportunityId]/route.ts`
- Test: `src/app/api/sessions/routes.test.ts`

**Interfaces:**
- Produces: `POST /api/sessions`, `GET /api/sessions/:id`, `PATCH /api/sessions/:id`, `POST /api/sessions/:id/segments`, `POST /api/sessions/:id/reconcile`.
- Produces: `GET /api/opportunities`, `PATCH /api/opportunities/:id`, `DELETE /api/opportunities/:id` (undo AI create only).

- [ ] **Step 1: Write failing route tests**

```ts
it("accepts a final segment and returns the updated session projection", async () => {
  const response = await postFinalSegment({
    sessionId: "session-1",
    segment: customerSegment("seg-3", "我们预算 50 万，计划 10 月上线")
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ sessionId: "session-1", transcript: expect.any(Array), opportunities: expect.any(Array) });
});
```

Add tests for invalid partial segments, missing session, protected manual fields, and idempotent duplicate segment submission.

- [ ] **Step 2: Run tests and verify failure**

Run: `pnpm vitest run src/app/api/sessions/routes.test.ts`

Expected: FAIL because route modules do not exist.

- [ ] **Step 3: Implement route handlers**

Every handler must parse request data with Zod and return the common error shape:

```ts
type ApiError = { error: { code: string; message: string; retryable: boolean } };
```

`POST /segments` accepts final segments only, returns 409 for an existing ID with different content, and returns the unchanged projection for an identical retry. `PATCH /sessions/:id` accepts only `{ speakerMap?, domain?, domainMode? }`; if speaker mapping or effective domain changes it calls `reconcile` before returning the fresh projection. `PATCH /opportunities/:id` calls `applyManualEdit` so changed fields become locked. `DELETE` records `undo_ai_create` and suppression evidence; it must reject deletion of non-AI-created records.

Use this request schema for session changes:

```ts
const updateSessionSchema = z.object({
  speakerMap: z.record(z.string(), z.enum(["sales", "customer", "unknown"])).optional(),
  domain: z.enum(["general", "enterprise_software", "equipment_procurement"]).optional(),
  domainMode: z.enum(["auto", "manual"]).optional()
}).refine((value) => Object.keys(value).length > 0, "empty update");
```

- [ ] **Step 4: Run route and full tests**

Run:

```bash
pnpm vitest run src/app/api/sessions/routes.test.ts
pnpm test
```

Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/sessions src/app/api/opportunities
git commit -m "feat: expose session and opportunity APIs"
```

---

### Task 7: Implement OpenAI Structured Opportunity Analysis

**Files:**
- Create: `src/server/providers/analyzer/openai-analyzer.ts`
- Create: `src/server/providers/analyzer/prompt.ts`
- Test: `src/server/providers/analyzer/openai-analyzer.test.ts`
- Modify: `src/server/services/provider-factory.ts`

**Interfaces:**
- Implements: `OpportunityAnalyzer.analyze(input): Promise<AnalysisResult>`.
- Consumes: strict JSON schema derived from `opportunitySuggestionSchema`.

- [ ] **Step 1: Write a failing mocked-SDK test**

```ts
it("parses strict structured output and preserves evidence IDs", async () => {
  const client = fakeOpenAIResponse({
    detectedDomain: "enterprise_software",
    rollingSummary: "客户计划为华东 200 人团队采购 CRM。",
    suggestions: [{
      operation: "CREATE",
      targetOpportunityId: null,
      fields: { title: "华东 CRM 升级", needSummary: "200 人使用的 CRM" },
      evidence: { title: ["seg-2"], needSummary: ["seg-2"] },
      confidence: "high",
      reason: "客户提出具体需求并确认推进"
    }]
  });
  const analyzer = new OpenAIOpportunityAnalyzer(client, "gpt-5-mini");
  const result = await analyzer.analyze(contextFixture());
  expect(result.detectedDomain).toBe("enterprise_software");
  expect(result.suggestions[0].evidence.title).toEqual(["seg-2"]);
});
```

Add a test that an invalid response throws `AnalyzerOutputError` and does not return partial suggestions.

- [ ] **Step 2: Run test and verify failure**

Run: `pnpm vitest run src/server/providers/analyzer/openai-analyzer.test.ts`

Expected: FAIL because the adapter does not exist.

- [ ] **Step 3: Implement the prompt and strict Responses call**

The prompt must state: only customer evidence can establish need/intent; sales text may provide context but cannot establish a field; unknown values stay null; each changed field needs segment IDs; prefer UPDATE when the identity rule matches; use FLAG_DUPLICATE when uncertain; return NOOP when thresholds are unmet. It must also choose one `detectedDomain` and return an updated factual `rollingSummary` no longer than 800 Chinese characters; the summary cannot introduce facts absent from transcript evidence.

Use a strict JSON schema response:

```ts
const response = await client.responses.create({
  model: this.model,
  input: buildAnalyzerMessages(input),
  text: {
    format: {
      type: "json_schema",
      name: "opportunity_suggestions",
      strict: true,
      schema: opportunitySuggestionsJsonSchema
    }
  }
});
return analyzerResponseSchema.parse(JSON.parse(response.output_text));
```

Retry only transport failures and invalid structured output once. Never retry a valid `NOOP`.

- [ ] **Step 4: Run tests and switch factory behavior**

When `AI_MODE=live`, create `OpenAIOpportunityAnalyzer`; when `replay`, keep the frozen provider. Missing `OPENAI_API_KEY` in live mode must fail startup with a clear message.

Run: `pnpm vitest run src/server/providers/analyzer/openai-analyzer.test.ts`

Expected: all adapter tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/providers/analyzer src/server/services/provider-factory.ts
git commit -m "feat: analyze opportunities with structured AI output"
```

---

### Task 8: Add Diarized File Transcription and Import Streaming

**Files:**
- Create: `src/server/providers/stt/openai-stt.ts`
- Create: `src/server/storage/audio-store.ts`
- Create: `src/app/api/sessions/import/route.ts`
- Create: `src/app/api/sessions/[sessionId]/audio/route.ts`
- Test: `src/server/providers/stt/openai-stt.test.ts`
- Test: `src/app/api/sessions/import/route.test.ts`
- Modify: `src/server/services/provider-factory.ts`

**Interfaces:**
- Implements: `SttProvider.transcribeFile(file): AsyncIterable<TranscriptEvent>`.
- Produces: `POST /api/sessions/import` as newline-delimited JSON events: `session`, `partial`, `final`, `opportunities`, `complete`, `error`.
- Produces: `PUT/GET /api/sessions/:id/audio` for local evidence audio storage and range playback.

- [ ] **Step 1: Write failing transcription normalization tests**

```ts
it("normalizes diarized segments without losing timestamps or speaker", async () => {
  const provider = openAiSttWithEvents([
    { type: "transcript.text.segment", id: "seg_1", start: 1.2, end: 3.4, speaker: "A", text: "我们需要一套 CRM" }
  ]);
  const events = await collect(provider.transcribeFile(fakeWav()));
  expect(events[0]).toMatchObject({ type: "final", segment: { speaker: "A", startMs: 1200, endMs: 3400 } });
});
```

Add tests for MP3/WAV/M4A MIME validation, 10-minute duration rejection when duration is available, provider errors, path traversal rejection, and HTTP byte-range playback.

- [ ] **Step 2: Run tests and verify failure**

Run: `pnpm vitest run src/server/providers/stt/openai-stt.test.ts src/app/api/sessions/import/route.test.ts`

Expected: FAIL because the adapter and route do not exist.

- [ ] **Step 3: Implement the OpenAI transcription adapter**

Call audio transcription with `model: process.env.STT_MODEL`, `response_format: "diarized_json"`, `chunking_strategy: "auto"`, `language: "zh"`, and `stream: true`. Convert `transcript.text.delta` to display-only partial events and `transcript.text.segment` to final `TranscriptSegment` events. Do not assign sales/customer roles until the user sets the speaker map.

- [ ] **Step 4: Implement the NDJSON import route**

Create the session first and save the original upload as `data/audio/<sessionId>.<validated-extension>` through `audio-store.ts`; never use the client filename as a path. Stream each transcript event to the browser, pass final segments to `SessionOrchestrator.acceptFinalSegment`, then call `reconcile`. Each line must be JSON plus `\n`; catch errors and emit one terminal error event with `retryable`.

The audio store contract is:

```ts
export interface AudioStore {
  save(sessionId: string, mimeType: SupportedAudioMime, bytes: Uint8Array): Promise<{ path: string; mimeType: string }>;
  open(sessionId: string, rangeHeader: string | null): Promise<{ stream: ReadableStream; status: 200 | 206; headers: Headers }>;
}
```

`GET /audio` must implement byte ranges so the browser `<audio>` element can seek to evidence timestamps. `PUT /audio` is used only to attach the MediaRecorder blob at the end of a realtime session.

- [ ] **Step 5: Run tests and commit**

Run:

```bash
pnpm vitest run src/server/providers/stt/openai-stt.test.ts src/app/api/sessions/import/route.test.ts
pnpm test
```

Expected: all tests PASS.

```bash
git add src/server/providers/stt src/server/storage src/app/api/sessions/import src/app/api/sessions/*/audio src/server/services/provider-factory.ts
git commit -m "feat: stream diarized recording imports"
```

---

### Task 9: Add Realtime Transcription and Speaker Mapping

**Files:**
- Create: `src/app/api/realtime/call/route.ts`
- Create: `src/features/realtime/useRealtimeTranscription.ts`
- Create: `src/features/realtime/realtime-events.ts`
- Test: `src/features/realtime/useRealtimeTranscription.test.tsx`
- Modify: `src/app/api/sessions/[sessionId]/segments/route.ts`

**Interfaces:**
- Produces: `POST /api/realtime/call` accepting a browser SDP offer and returning the OpenAI SDP answer.
- Produces: `useRealtimeTranscription({ sessionId, speakerMap, onProjection })` with `start`, `stop`, `status`, `partialText`, `error`; `stop` persists the local MediaRecorder evidence track.

- [ ] **Step 1: Write a failing hook test**

```tsx
it("shows partial text but posts only completed diarized segments", async () => {
  vi.useFakeTimers();
  const realtime = fakeRealtimeClient();
  const { result } = renderHook(() => useRealtimeTranscription({ sessionId: "s1", realtime }));
  await act(() => result.current.start());
  realtime.emit({ type: "transcript.text.delta", delta: "我们需要" });
  expect(result.current.partialText).toBe("我们需要");
  expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining("/segments"), expect.anything());
  realtime.emit({ type: "transcript.text.segment", id: "seg-1", speaker: "A", start: 0, end: 2, text: "我们需要 CRM" });
  await act(() => vi.advanceTimersByTimeAsync(1499));
  expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining("/segments"), expect.anything());
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(fetch).toHaveBeenCalledWith("/api/sessions/s1/segments", expect.objectContaining({ method: "POST" }));
  await act(() => result.current.stop());
  expect(fetch).toHaveBeenCalledWith("/api/sessions/s1/audio", expect.objectContaining({ method: "PUT" }));
});
```

- [ ] **Step 2: Run the test and verify failure**

Run: `pnpm vitest run src/features/realtime/useRealtimeTranscription.test.tsx`

Expected: FAIL because the hook does not exist.

- [ ] **Step 3: Implement server-proxied WebRTC call creation**

The browser creates an `RTCPeerConnection`, attaches the microphone stream, creates an SDP offer, and POSTs `{ sdp: offer.sdp }` to the local route. The route uses `OPENAI_API_KEY` server-side and forwards multipart `sdp` plus this session configuration to `POST https://api.openai.com/v1/realtime/calls`:

```ts
const session = {
  type: "realtime",
  model: process.env.REALTIME_MODEL,
  audio: {
    input: {
      noise_reduction: { type: "far_field" },
      transcription: { model: process.env.STT_MODEL, language: "zh" },
      turn_detection: { type: "server_vad", silence_duration_ms: 500, create_response: false, interrupt_response: false }
    }
  }
};
```

Return the SDP answer as `application/sdp`; the browser calls `peerConnection.setRemoteDescription({ type: "answer", sdp })`. The standard API key never reaches the browser. At the same time, start a `MediaRecorder` on the microphone stream, prefer `audio/webm;codecs=opus`, and fall back to the first browser-supported audio MIME type. Queue completed segment events for 1.5 seconds before posting them sequentially; record `finalizedAt` and `projectionReceivedAt` so acceptance testing can calculate whether the approximately 5-second update target was met.

- [ ] **Step 4: Normalize events and apply speaker mapping**

Map diarized speaker labels to `sales`, `customer`, or `unknown` using the session’s speaker map. A mapping change calls `PATCH /api/sessions/:id`, then `POST /reconcile`; the returned projection replaces stale client state. On disconnect, keep final transcript and opportunities, set status `disconnected`, and expose `start()` for reconnect. `stop()` closes WebRTC, builds a Blob from MediaRecorder chunks, PUTs it to `/api/sessions/:id/audio`, and finally calls `/reconcile`; if audio upload fails, keep the transcript/opportunities and show that audio evidence is unavailable.

- [ ] **Step 5: Run tests and commit**

Run:

```bash
pnpm vitest run src/features/realtime/useRealtimeTranscription.test.tsx
pnpm test
```

Expected: all tests PASS.

```bash
git add src/app/api/realtime/call src/features/realtime src/app/api/sessions
git commit -m "feat: add realtime diarized transcription"
```

---

### Task 10: Build the Workbench UI

**Files:**
- Create: `src/app/sessions/new/page.tsx`
- Create: `src/app/sessions/[sessionId]/page.tsx`
- Create: `src/features/workbench/Workbench.tsx`
- Create: `src/features/workbench/SessionControls.tsx`
- Create: `src/features/workbench/TranscriptPane.tsx`
- Create: `src/features/workbench/EvidencePlayer.tsx`
- Create: `src/features/opportunities/OpportunityCard.tsx`
- Test: `src/features/workbench/Workbench.test.tsx`
- Modify: `src/app/globals.css`

**Interfaces:**
- Consumes: session projection from Tasks 6, 8, and 9.
- Produces: two-column transcript/opportunity workspace with upload and realtime modes.

- [ ] **Step 1: Write failing UI behavior tests**

```tsx
it("links an updated budget to its transcript evidence", async () => {
  render(<Workbench initialProjection={budgetChangeProjection()} />);
  await userEvent.click(screen.getByRole("button", { name: /预算 50 万/ }));
  expect(screen.getByText("原预算按 30 万，现在调整到 50 万")).toHaveAttribute("data-highlighted", "true");
  expect(screen.getByTestId("evidence-audio")).toHaveProperty("currentTime", 79);
});
```

Add tests for mode selection, speaker mapping, domain auto/manual override, “AI 新建”, “待核对”, changed-field highlight, disconnected status, replay label, and accessible keyboard actions.

- [ ] **Step 2: Run the test and verify failure**

Run: `pnpm vitest run src/features/workbench/Workbench.test.tsx`

Expected: FAIL because the components do not exist.

- [ ] **Step 3: Implement the session start page**

Provide two primary actions: upload a validated audio file or start a realtime session. Create the session through `POST /api/sessions`, then navigate to `/sessions/:id`. In replay mode add “载入黄金演示” and display “演示回放” in the resulting workbench.

- [ ] **Step 4: Implement the two-column workbench**

Use a responsive split layout above 900px and a stacked transcript-first layout below 900px. Session controls include source state, domain selector (`auto`, `general`, `enterprise_software`, `equipment_procurement`), and speaker mapping. Transcript rows display role, timestamp, final/partial state, and low-confidence state. Opportunity cards show core fields and place evidence/history in an expandable section.

`EvidencePlayer` owns one `<audio src="/api/sessions/<id>/audio" controls>` element. Clicking a field evidence link finds the earliest referenced segment, sets `audio.currentTime = segment.startMs / 1000`, calls `audio.play()` only after the user click, scrolls the transcript row into view, and adds `data-highlighted="true"`. If audio is unavailable, transcript highlighting still works and the UI says “音频证据不可用”.

- [ ] **Step 5: Verify UI and commit**

Run:

```bash
pnpm vitest run src/features/workbench/Workbench.test.tsx
pnpm build
```

Expected: component tests and production build PASS.

```bash
git add src/app/sessions src/features/workbench src/features/opportunities/OpportunityCard.tsx src/app/globals.css
git commit -m "feat: build live opportunity workbench"
```

---

### Task 11: Add Correction Tools, Opportunity Library, Export, and Simulated Sync

**Files:**
- Create: `src/features/opportunities/OpportunityDetail.tsx`
- Create: `src/features/opportunities/OpportunityLibrary.tsx`
- Create: `src/app/opportunities/page.tsx`
- Create: `src/app/api/opportunities/[opportunityId]/merge/route.ts`
- Create: `src/app/api/opportunities/[opportunityId]/split/route.ts`
- Create: `src/app/api/exports/opportunities/route.ts`
- Create: `src/features/sync/SyncPanel.tsx`
- Create: `src/app/sync/page.tsx`
- Create: `src/app/api/sync/route.ts`
- Test: `src/features/opportunities/OpportunityLibrary.test.tsx`
- Test: `src/app/api/exports/opportunities/route.test.ts`

**Interfaces:**
- Produces: manual edit, merge, split, undo, CSV/JSON export, and simulated sync workflows.

- [ ] **Step 1: Write failing correction and export tests**

```ts
it("exports raw and normalized amount plus source evidence", async () => {
  const response = await GET(new Request("http://test/api/exports/opportunities?format=json"));
  const body = await response.json();
  expect(body[0]).toMatchObject({
    budget: { raw: "50 万", amountMin: 500000, currency: "CNY" },
    evidence: expect.any(Object)
  });
});
```

Add UI tests that manual edit shows a lock, merge preserves both histories, split requires selecting fields/evidence for the new record, and undo removes the active card but keeps a history event.

- [ ] **Step 2: Run tests and verify failure**

Run: `pnpm vitest run src/features/opportunities/OpportunityLibrary.test.tsx src/app/api/exports/opportunities/route.test.ts`

Expected: FAIL because the routes/components do not exist.

- [ ] **Step 3: Implement corrections and library**

Build filters for all, possible duplicate, and needs review. `OpportunityDetail` exposes core/domain fields, evidence, and event history. Manual edit PATCHes only changed fields. Merge takes `{ sourceOpportunityId }`; split takes `{ fields, evidenceSegmentIds, title }`. Both routes call the pure state-manager functions and persist a single transition.

- [ ] **Step 4: Implement export and simulated sync**

CSV export flattens common fields and serializes arrays with `;`; JSON keeps nested raw/normalized values and evidence. Simulated sync displays a fixed mapping and returns:

```ts
{
  status: "synced",
  externalId: `CRM-OPP-${String(sequence).padStart(5, "0")}`,
  syncedAt: new Date().toISOString()
}
```

Label the entire screen “模拟 CRM 同步”; never use wording that implies a real external write.

- [ ] **Step 5: Run tests and commit**

Run:

```bash
pnpm test
pnpm build
```

Expected: all tests and build PASS.

```bash
git add src/features/opportunities src/features/sync src/app/opportunities src/app/sync src/app/api/opportunities src/app/api/exports src/app/api/sync
git commit -m "feat: add opportunity review export and mock sync"
```

---

### Task 12: Encode Golden Scenarios and End-to-End Demo Safety

**Files:**
- Modify: `src/test/fixtures/golden-scenarios.ts`
- Create: `src/test/golden-scenarios.test.ts`
- Create: `e2e/demo-flow.spec.ts`
- Create: `docs/demo-script.md`
- Create: `public/demo/README.md`

**Interfaces:**
- Produces: six deterministic golden scenarios and a 2–3 minute rehearsal script.
- Produces: replay-mode end-to-end acceptance gate.

- [ ] **Step 1: Add failing golden acceptance tests**

```ts
it.each([
  "enterprise_basic",
  "enterprise_budget_change",
  "equipment_procurement",
  "two_independent_opportunities",
  "ambiguous_duplicate",
  "no_opportunity_or_cancelled"
])("matches the expected final projection for %s", async (scenarioId) => {
  const actual = await runGoldenScenario(scenarioId);
  expect(actual).toEqual(goldenScenarios[scenarioId].expectedProjection);
});
```

- [ ] **Step 2: Run and confirm at least one scenario fails**

Run: `pnpm vitest run src/test/golden-scenarios.test.ts`

Expected: FAIL until all fixture inputs, suggestions, and expected projections are complete.

- [ ] **Step 3: Complete the six frozen scenarios**

Each fixture must contain final segments, partial display events, speaker map, detected domain, analyzer suggestions, reconciliation suggestions, and exact final opportunities/events. Include these assertions: exact opportunity count, exact critical field values, zero false positive in the sales-only case, update history for 30万→50万, two records for independent plans, duplicate flag for ambiguous identity, and cancelled/lost status for explicit cancellation. In `enterprise_basic`, intentionally omit `nextAction` during incremental analysis and add it only in the reconciliation result so the test proves the end-of-session pass repairs a missed field.

- [ ] **Step 4: Add the Playwright demo path**

```ts
test("replay demo completes without external APIs", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "开始商机识别" }).click();
  await page.getByRole("button", { name: "载入黄金演示" }).click();
  await expect(page.getByText("演示回放")).toBeVisible();
  await expect(page.getByText("华东 CRM 升级项目")).toBeVisible();
  await expect(page.getByText("30 万 → 50 万")).toBeVisible();
  await page.getByRole("link", { name: "商机库" }).click();
  await expect(page.getByRole("row", { name: /边缘服务器采购/ })).toBeVisible();
  await page.getByRole("link", { name: "模拟 CRM 同步" }).click();
  await page.getByRole("button", { name: /同步/ }).click();
  await expect(page.getByText(/CRM-OPP-/)).toBeVisible();
});
```

- [ ] **Step 5: Write the operator script and verify all gates**

`docs/demo-script.md` must list the exact click path, realtime enterprise-software dialogue, expected opportunity changes, equipment-recording backup path, API failure switch to replay, and pre-demo checklist for API key, microphone permission, network, and audio output.

Run:

```bash
AI_MODE=replay pnpm test
AI_MODE=replay pnpm build
AI_MODE=replay pnpm test:e2e
```

Expected: unit/integration tests PASS, production build PASS, Playwright demo flow PASS without `OPENAI_API_KEY`.

- [ ] **Step 6: Commit**

```bash
git add src/test e2e docs/demo-script.md public/demo
git commit -m "test: lock golden CRM agent demo flows"
```

---

### Task 13: Final Live-Adapter Validation and Handoff

**Files:**
- Create: `README.md`
- Create: `docs/acceptance-results.md`
- Modify: `.env.example`

**Interfaces:**
- Produces: reproducible local setup and evidence for both replay and live modes.

- [ ] **Step 1: Write the setup and operating guide**

Document Node 22/pnpm 10, `pnpm install`, `pnpm db:migrate`, replay startup, live startup, environment variables, supported audio formats, 10-minute PoC limit, microphone permission, and the explicit non-production limitations from the design spec.

- [ ] **Step 2: Run the complete offline gate**

```bash
AI_MODE=replay pnpm lint
AI_MODE=replay pnpm test
AI_MODE=replay pnpm build
AI_MODE=replay pnpm test:e2e
```

Expected: every command exits 0.

- [ ] **Step 3: Run live smoke tests with credentials**

```bash
AI_MODE=live pnpm dev
```

Manually verify one supported upload and a 2–3 minute two-person Mandarin realtime session. Record actual transcript delay, opportunity update delay, speaker labeling, budget update, evidence navigation, and final reconciliation in `docs/acceptance-results.md`. Do not claim the live gate passed unless each observation has a timestamped result.

- [ ] **Step 4: Verify degraded operation**

Remove `OPENAI_API_KEY`, set `AI_MODE=replay`, restart, and execute the full demo script. Expected: no network-dependent action is required, “演示回放” remains visible, and export/simulated sync still work.

- [ ] **Step 5: Commit**

```bash
git add README.md docs/acceptance-results.md .env.example
git commit -m "docs: add CRM agent setup and acceptance results"
```

---

## Final Verification Checklist

- [ ] `pnpm lint` exits 0.
- [ ] `pnpm test` exits 0.
- [ ] `pnpm build` exits 0.
- [ ] `AI_MODE=replay pnpm test:e2e` exits 0 without an API key.
- [ ] All six golden scenarios match exact final projections.
- [ ] Live file import preserves diarized speaker/timestamp evidence.
- [ ] Live realtime path posts only stable segments to opportunity analysis.
- [ ] Manual field locks block silent AI overwrite.
- [ ] Session reconciliation catches the intentional missed-field fixture.
- [ ] UI visibly distinguishes live mode, disconnected mode, needs-review fields, and replay mode.
- [ ] Simulated sync is never presented as a real CRM write.

## Current API References

- OpenAI audio transcription supports diarized JSON, streaming segment events, known/anonymous speaker labels, and `gpt-4o-transcribe-diarize`: <https://platform.openai.com/docs/api-reference/audio>
- OpenAI Realtime supports WebRTC call creation, input transcription with diarization, noise reduction, and VAD: <https://platform.openai.com/docs/api-reference/realtime>
- OpenAI Responses structured output supports strict JSON Schema: <https://platform.openai.com/docs/api-reference/responses>
