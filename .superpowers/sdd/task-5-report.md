# Task 5 Report: Context, Replay Providers, and Session Orchestration

## Status

Implemented context assembly, frozen replay fixtures/providers, replay-only provider selection, and deterministic session orchestration. The repository layer now exposes typed analysis input with live speaker-role remapping and deterministically ordered existing event IDs.

## RED evidence

- `pnpm vitest run src/server/services/session-orchestrator.test.ts`
  - Failed before production code because `@/lib/domain/context` did not exist.
- Added the missing-session regression and reran the focused suite.
  - Failed with `FOREIGN KEY constraint failed` instead of `Session not found: missing`.
  - Added the explicit pre-insert session check, then observed GREEN.

The initial RED suite covered budget create/update, sales-only gating, both context ceilings, automatic/manual domain behavior, summary capping, customer mapping, sequential suggestions, full reconciliation, suppression/event-ID forwarding, and replay provider selection.

## GREEN and verification

- `pnpm vitest run src/server/services/session-orchestrator.test.ts`
  - PASS: 15 tests.
- `pnpm vitest run src/server/services/session-orchestrator.test.ts src/server/db/repositories.test.ts`
  - PASS: 29 tests at the focused repository checkpoint.
- `pnpm vitest run src/lib/domain src/server`
  - PASS: 94 tests across 6 files.
- `pnpm test`
  - PASS: 95 tests across 7 files.
- `pnpm lint`
  - PASS.
- `pnpm exec tsc --noEmit`
  - PASS.
- `git diff --check`
  - PASS.

Failure-path tests confirm that the final transcript segment remains persisted when analysis or transition persistence fails, while no partial opportunity/event state from the failed transition is written.

## Files

- `src/lib/domain/context.ts`
- `src/server/providers/stt/types.ts`
- `src/server/providers/stt/replay-stt.ts`
- `src/server/providers/analyzer/types.ts`
- `src/server/providers/analyzer/replay-analyzer.ts`
- `src/server/services/provider-factory.ts`
- `src/server/services/session-orchestrator.ts`
- `src/server/services/session-orchestrator.test.ts`
- `src/server/db/repositories.ts`
- `src/server/db/repositories.test.ts`
- `src/test/fixtures/golden-scenarios.ts`

## Concerns / intentional boundaries

- Only `AI_MODE=replay` is supported; live OpenAI/API/UI behavior is intentionally absent.
- `createReplayOrchestrator` uses an isolated in-memory migrated repository and fixture-supplied deterministic IDs/timestamps. Replay scenario behavior remains frozen in fixture data, not conditionals in orchestration code.
- Suggestions are evaluated sequentially against fresh in-memory state and persisted once per successful analysis batch.

## Review-fix cycle

The review resolution changed suggestion persistence from per-suggestion commits to one batch-atomic transition and added replay reconciliation modes plus runtime dependency boundaries.

### Additional RED evidence

- Focused orchestration suite: 7 expected failures showed missing `mode`, mutable/shared `domainPack`, two `saveTransition` calls, and retained first-suggestion state after later target/ID rejection.
- Replay-mode suite: explicit incremental/reconcile catalog expectations failed because the analyzer returned the undifferentiated fixture entry; post-map reconciliation could not select empty/populated results.
- Policy rejection test failed when `suppressed_evidence` incorrectly aborted the batch.
- Combined-result test failed when duplicate policy rejections were forwarded twice.

### Review GREEN and final verification

- Suggestions now apply sequentially in memory and reserve current opportunity IDs plus persisted/accumulated event IDs. Structural rejection or final ownership failure produces zero opportunity/event/suppression writes for the batch; `suppressed_evidence` and `manual_lock` are deduplicated policy rejections and valid later suggestions still commit.
- `saveTransition` is called exactly once per completed analysis with accumulated events, deduplicated rejections, and deduplicated suppression IDs.
- `AnalysisContext.mode` selects frozen `incremental`, `reconcile.empty`, or `reconcile.populated` results. Speaker mapping followed by full reconciliation creates from history, while repeated reconciliation is idempotent.
- Domain packs are deep-cloned and recursively frozen per context.
- Runtime replay data is in `src/server/providers/replay/catalog.ts`; test database and deterministic composition are confined to `src/test/support/replay-orchestrator.ts`.
- Production import scan for `createTestDatabase`, `@/test`, `src/test`, and golden fixtures returned no matches under non-test `src/server` modules.

Final commands:

- `pnpm vitest run src/server/services/session-orchestrator.test.ts` — PASS, 22 tests.
- `pnpm vitest run src/lib/domain src/server` — PASS, 101 tests.
- `pnpm test` — PASS, 102 tests.
- `pnpm lint` — PASS with no warnings.
- `pnpm exec tsc --noEmit` — PASS.
- `git diff --check` — PASS.

Updated boundary: suggestions are no longer persisted one at a time. Successful suggestions within one analysis are persisted as one atomic combined transition; prior analyses remain committed normally.
