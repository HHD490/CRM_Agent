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
- Sequential suggestions are committed one transition at a time as required. Each individual `saveTransition` is atomic; if a later suggestion fails, earlier successfully committed suggestions remain.
