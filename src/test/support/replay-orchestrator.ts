import { createRepositories } from "@/server/db/repositories";
import { createProviders } from "@/server/services/provider-factory";
import { SessionOrchestrator } from "@/server/services/session-orchestrator";
import {
  goldenScenarioFixtures,
  type GoldenScenarioId,
} from "@/test/fixtures/golden-scenarios";
import { createTestDatabase } from "@/test/support/test-database";

export function createReplayOrchestrator(
  scenarioId: GoldenScenarioId,
): SessionOrchestrator {
  const fixture = goldenScenarioFixtures[scenarioId];
  const providers = createProviders({
    aiMode: "replay",
    replayScenario: fixture,
  });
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
