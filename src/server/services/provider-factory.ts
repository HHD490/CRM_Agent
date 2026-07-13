import { ReplayOpportunityAnalyzer } from "@/server/providers/analyzer/replay-analyzer";
import type { OpportunityAnalyzer } from "@/server/providers/analyzer/types";
import { ReplaySttProvider } from "@/server/providers/stt/replay-stt";
import type { SttProvider } from "@/server/providers/stt/types";
import type { GoldenScenario } from "@/test/fixtures/golden-scenarios";

export interface ProviderFactoryInput {
  aiMode?: string;
  replayFixture?: GoldenScenario;
}

export interface ProviderBundle {
  stt: SttProvider;
  analyzer: OpportunityAnalyzer;
}

export function createProviders(input: ProviderFactoryInput = {}): ProviderBundle {
  const aiMode = input.aiMode ?? process.env.AI_MODE;
  if (aiMode !== "replay") {
    throw new Error(`Unsupported AI_MODE: ${aiMode ?? "unset"}`);
  }
  if (!input.replayFixture) {
    throw new Error("Replay fixture is required when AI_MODE=replay");
  }
  return {
    stt: new ReplaySttProvider(input.replayFixture.transcriptEvents),
    analyzer: new ReplayOpportunityAnalyzer(input.replayFixture.analysisBySegmentId),
  };
}
