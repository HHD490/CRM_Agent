import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";

import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { nanoid } from "nanoid";

import { createDatabase } from "@/server/db/client";
import { createRepositories } from "@/server/db/repositories";
import { createProviders } from "@/server/services/provider-factory";
import { SessionOrchestrator } from "@/server/services/session-orchestrator";
import { REPLAY_CATALOG, type ReplayScenarioId } from "@/server/providers/replay/catalog";
import type { OpportunityAnalyzer } from "@/server/providers/analyzer/types";

type Repositories = ReturnType<typeof createRepositories>;

export interface RuntimeDependencies {
  repositories: Repositories;
  analyzer: OpportunityAnalyzer;
  now: () => string;
  idFactory: () => string;
}

export interface AppRuntime extends RuntimeDependencies {
  orchestrator: SessionOrchestrator;
  analyzeSegment: (sessionId: string, segmentId: string) => Promise<void>;
}

export function createRuntime(dependencies: RuntimeDependencies): AppRuntime {
  const orchestrator = new SessionOrchestrator(dependencies);
  const inFlightSegmentAnalysis = new Map<string, Promise<void>>();
  return {
    ...dependencies,
    orchestrator,
    analyzeSegment(sessionId, segmentId) {
      const key = `${sessionId}:${segmentId}`;
      const current = inFlightSegmentAnalysis.get(key);
      if (current) return current;
      const analysis = orchestrator
        .analyzePersistedSegment(sessionId, segmentId)
        .finally(() => {
          if (inFlightSegmentAnalysis.get(key) === analysis) {
            inFlightSegmentAnalysis.delete(key);
          }
        });
      inFlightSegmentAnalysis.set(key, analysis);
      return analysis;
    },
  };
}

const scopedRuntime = new AsyncLocalStorage<AppRuntime>();
let defaultRuntime: AppRuntime | undefined;

function createDefaultRuntime(): AppRuntime {
  const database = createDatabase();
  migrate(database, {
    migrationsFolder: process.env.MIGRATIONS_FOLDER ?? path.resolve(process.cwd(), "drizzle"),
  });

  const requestedScenario = process.env.REPLAY_SCENARIO ?? "enterprise_budget_change";
  if (!(requestedScenario in REPLAY_CATALOG)) {
    throw new Error(`Unsupported REPLAY_SCENARIO: ${requestedScenario}`);
  }
  const replayScenario = REPLAY_CATALOG[requestedScenario as ReplayScenarioId];
  const providers = createProviders({
    aiMode: process.env.AI_MODE ?? "replay",
    replayScenario,
  });
  return createRuntime({
    repositories: createRepositories(database),
    analyzer: providers.analyzer,
    now: () => new Date().toISOString(),
    idFactory: () => nanoid(),
  });
}

export function getRuntime(): AppRuntime {
  return scopedRuntime.getStore() ?? (defaultRuntime ??= createDefaultRuntime());
}

export function withRuntime<Value>(
  runtime: AppRuntime,
  callback: () => Value,
): Value {
  return scopedRuntime.run(runtime, callback);
}
