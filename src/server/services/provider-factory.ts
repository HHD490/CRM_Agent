import OpenAI from "openai";

import type { OpportunitySuggestionFields } from "@/lib/domain/types";
import {
  OpenAIOpportunityAnalyzer,
  type OpenAIAnalyzerClient,
} from "@/server/providers/analyzer/openai-analyzer";
import {
  ReplayOpportunityAnalyzer,
  type ReplayAnalysisVariants,
} from "@/server/providers/analyzer/replay-analyzer";
import type { OpportunityAnalyzer } from "@/server/providers/analyzer/types";
import {
  OpenAISttProvider,
  type OpenAISttClient,
} from "@/server/providers/stt/openai-stt";
import { ReplaySttProvider } from "@/server/providers/stt/replay-stt";
import type { SttProvider } from "@/server/providers/stt/types";
import type { ReplayScenario } from "@/server/providers/replay/catalog";

export interface ProviderFactoryInput {
  aiMode?: string;
  replayScenario?: ReplayScenario;
  replayAnalyzerScenarios?: readonly ReplayScenario[];
  openAIKey?: string;
  opportunityModel?: string;
  openAIClient?: OpenAIAnalyzerClient;
  openAISttClient?: OpenAISttClient;
  sttModel?: string;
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
  if (aiMode === "replay") {
    if (!input.replayScenario) {
      throw new Error("Replay fixture is required when AI_MODE=replay");
    }
    const analysisBySegmentId: Record<string, ReplayAnalysisVariants> = {};
    const opportunityAliases: Record<string, OpportunitySuggestionFields> = {};
    for (const scenario of input.replayAnalyzerScenarios ?? [input.replayScenario]) {
      for (const [segmentId, variants] of Object.entries(scenario.analysisBySegmentId)) {
        if (Object.hasOwn(analysisBySegmentId, segmentId)) {
          throw new Error(`Duplicate replay analysis segment: ${segmentId}`);
        }
        analysisBySegmentId[segmentId] = variants;
      }
      for (const [logicalId, fields] of Object.entries(scenario.opportunityAliases)) {
        if (Object.hasOwn(opportunityAliases, logicalId)) {
          throw new Error(`Duplicate replay opportunity alias: ${logicalId}`);
        }
        opportunityAliases[logicalId] = fields;
      }
    }
    return {
      stt: new ReplaySttProvider(input.replayScenario.transcriptEvents),
      analyzer: new ReplayOpportunityAnalyzer(
        analysisBySegmentId,
        opportunityAliases,
      ),
    };
  }

  const sdkClient =
    input.openAIClient && input.openAISttClient
      ? undefined
      : new OpenAI({ apiKey: liveApiKey });
  const analyzerClient =
    input.openAIClient ?? (sdkClient as unknown as OpenAIAnalyzerClient);
  const sttClient =
    input.openAISttClient ?? (sdkClient as unknown as OpenAISttClient);
  return {
    stt: new OpenAISttProvider(
      sttClient,
      input.sttModel ?? process.env.STT_MODEL ?? "gpt-4o-transcribe-diarize",
    ),
    analyzer: new OpenAIOpportunityAnalyzer(
      analyzerClient,
      input.opportunityModel ?? process.env.OPPORTUNITY_MODEL ?? "gpt-5-mini",
    ),
  };
}
