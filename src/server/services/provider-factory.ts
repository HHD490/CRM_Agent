import OpenAI from "openai";

import {
  OpenAIOpportunityAnalyzer,
  type OpenAIAnalyzerClient,
} from "@/server/providers/analyzer/openai-analyzer";
import { ReplayOpportunityAnalyzer } from "@/server/providers/analyzer/replay-analyzer";
import type { OpportunityAnalyzer } from "@/server/providers/analyzer/types";
import { ReplaySttProvider } from "@/server/providers/stt/replay-stt";
import type { SttProvider } from "@/server/providers/stt/types";
import type { ReplayScenario } from "@/server/providers/replay/catalog";

export interface ProviderFactoryInput {
  aiMode?: string;
  replayScenario?: ReplayScenario;
  openAIKey?: string;
  opportunityModel?: string;
  openAIClient?: OpenAIAnalyzerClient;
}

export interface ProviderBundle {
  stt: SttProvider;
  analyzer: OpportunityAnalyzer;
}

export function createProviders(input: ProviderFactoryInput = {}): ProviderBundle {
  const aiMode = input.aiMode ?? process.env.AI_MODE;
  if (aiMode !== "replay" && aiMode !== "live") {
    throw new Error(`Unsupported AI_MODE: ${aiMode ?? "unset"}`);
  }

  let liveApiKey = "";
  if (aiMode === "live") {
    const configuredKey = input.openAIKey ?? process.env.OPENAI_API_KEY;
    if (!configuredKey?.trim()) {
      throw new Error("OPENAI_API_KEY is required when AI_MODE=live");
    }
    liveApiKey = configuredKey;
  }
  if (!input.replayScenario) {
    throw new Error(`Replay fixture is required when AI_MODE=${aiMode}`);
  }

  const stt = new ReplaySttProvider(input.replayScenario.transcriptEvents);
  if (aiMode === "replay") {
    return {
      stt,
      analyzer: new ReplayOpportunityAnalyzer(
        input.replayScenario.analysisBySegmentId,
      ),
    };
  }

  const client =
    input.openAIClient ??
    (new OpenAI({ apiKey: liveApiKey }) as unknown as OpenAIAnalyzerClient);
  return {
    stt,
    analyzer: new OpenAIOpportunityAnalyzer(
      client,
      input.opportunityModel ?? process.env.OPPORTUNITY_MODEL ?? "gpt-5-mini",
    ),
  };
}
