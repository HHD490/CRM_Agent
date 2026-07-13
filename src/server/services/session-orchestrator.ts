import { buildAnalysisContext } from "@/lib/domain/context";
import { applySuggestion } from "@/lib/domain/state-manager";
import type { TranscriptSegment } from "@/lib/domain/types";
import { createTestDatabase } from "@/server/db/client";
import { createRepositories } from "@/server/db/repositories";
import type { OpportunityAnalyzer } from "@/server/providers/analyzer/types";
import {
  goldenScenarioFixtures,
  type GoldenScenarioId,
} from "@/test/fixtures/golden-scenarios";

import { createProviders } from "./provider-factory";

type OrchestratorRepositories = ReturnType<typeof createRepositories>;

export interface SessionOrchestratorDependencies {
  repositories: OrchestratorRepositories;
  analyzer: OpportunityAnalyzer;
  now: () => string;
  idFactory: () => string;
}

export class SessionOrchestrator {
  readonly repositories: OrchestratorRepositories;
  private readonly analyzer: OpportunityAnalyzer;
  private readonly now: () => string;
  private readonly idFactory: () => string;

  constructor(dependencies: SessionOrchestratorDependencies) {
    this.repositories = dependencies.repositories;
    this.analyzer = dependencies.analyzer;
    this.now = dependencies.now;
    this.idFactory = dependencies.idFactory;
  }

  async acceptFinalSegment(
    sessionId: string,
    segment: TranscriptSegment,
  ): Promise<void> {
    if (!this.repositories.sessions.get(sessionId)) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    this.repositories.segments.insert({ ...segment, sessionId });
    await this.analyzeAndApply(sessionId, false);
  }

  async reconcile(sessionId: string): Promise<void> {
    await this.analyzeAndApply(sessionId, true);
  }

  private async analyzeAndApply(
    sessionId: string,
    includeAllSegments: boolean,
  ): Promise<void> {
    const input = this.repositories.sessions.analysisInput(sessionId);
    if (!input) throw new Error(`Session not found: ${sessionId}`);

    const context = buildAnalysisContext({ ...input, includeAllSegments });
    const result = await this.analyzer.analyze(context);
    if (context.domainMode === "auto") {
      this.repositories.sessions.setDomain(sessionId, result.detectedDomain);
    }
    this.repositories.sessions.setRollingSummary(
      sessionId,
      result.rollingSummary.slice(0, 800),
    );

    const hasMappedCustomer = input.segments.some(
      ({ role }) => role === "customer",
    );
    for (const suggestion of result.suggestions) {
      if (!hasMappedCustomer && suggestion.operation !== "NOOP") continue;
      const current = this.repositories.opportunities.listBySession(sessionId);
      const transition = applySuggestion({
        opportunities: current,
        suggestion,
        actor: "ai",
        now: this.now(),
        idFactory: this.idFactory,
        existingEventIds: this.repositories.events.idsBySession(sessionId),
        suppressedEvidenceSegmentIds:
          this.repositories.suppressedEvidence.listBySession(sessionId),
      });
      this.repositories.saveTransition(sessionId, transition);
    }
  }
}

export function createReplayOrchestrator(
  scenarioId: GoldenScenarioId,
): SessionOrchestrator {
  const fixture = goldenScenarioFixtures[scenarioId];
  const providers = createProviders({ aiMode: "replay", replayFixture: fixture });
  const ids = [...fixture.generatedIds];
  return new SessionOrchestrator({
    repositories: createRepositories(createTestDatabase()),
    analyzer: providers.analyzer,
    now: () => "2026-07-13T00:00:00.000Z",
    idFactory: () => {
      const id = ids.shift();
      if (!id) throw new Error(`Replay fixture exhausted IDs: ${scenarioId}`);
      return id;
    },
  });
}
