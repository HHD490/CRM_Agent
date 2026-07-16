import OpenAI from "openai";
import OSS from "ali-oss";

import type { OpportunitySuggestionFields } from "@/lib/domain/types";
import {
  DeepSeekOpportunityAnalyzer,
  type DeepSeekAnalyzerClient,
} from "@/server/providers/analyzer/deepseek-analyzer";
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
import { BailianSttProvider } from "@/server/providers/stt/bailian-stt";
import { ReplaySttProvider } from "@/server/providers/stt/replay-stt";
import type { SttProvider } from "@/server/providers/stt/types";
import {
  LlmSpeakerRoleClassifier,
  type SpeakerRoleChatClient,
} from "@/server/providers/speaker-role/llm-speaker-role-classifier";
import type { SpeakerRoleClassifier } from "@/server/providers/speaker-role/types";
import type { ReplayScenario } from "@/server/providers/replay/catalog";
import {
  OssAudioTransport,
  type OssObjectClient,
  type RemoteAudioTransport,
} from "@/server/storage/oss-audio-transport";

export interface ProviderFactoryInput {
  aiMode?: string;
  replayScenario?: ReplayScenario;
  replayAnalyzerScenarios?: readonly ReplayScenario[];
  openAIKey?: string;
  opportunityModel?: string;
  openAIClient?: OpenAIAnalyzerClient;
  openAISttClient?: OpenAISttClient;
  speakerRoleClient?: SpeakerRoleChatClient;
  sttModel?: string;
  llmProvider?: string;
  llmCostMode?: string;
  sttProvider?: string;
  deepSeekKey?: string;
  deepSeekBaseUrl?: string;
  deepSeekModel?: string;
  deepSeekLowCostModel?: string;
  deepSeekClient?: DeepSeekAnalyzerClient;
  dashscopeApiKey?: string;
  bailianApiHost?: string;
  bailianFileModel?: string;
  bailianSpeakerCount?: number;
  ossRegion?: string;
  ossEndpoint?: string;
  ossBucket?: string;
  ossPrefix?: string;
  ossAccessKeyId?: string;
  ossAccessKeySecret?: string;
  ossClient?: OssObjectClient;
  remoteAudioTransport?: RemoteAudioTransport;
}

export interface ProviderBundle {
  stt: SttProvider;
  analyzer: OpportunityAnalyzer;
  speakerClassifier?: SpeakerRoleClassifier;
}

function required(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`${name} is required when AI_MODE=live`);
  return value.trim();
}

function normalizedOssEndpoint(value: string): string {
  return value.replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

export function createProviders(input: ProviderFactoryInput = {}): ProviderBundle {
  const aiMode = input.aiMode ?? process.env.AI_MODE;
  if (aiMode !== "replay" && aiMode !== "live") {
    throw new Error(`Unsupported AI_MODE: ${aiMode ?? "unset"}`);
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

  const llmProvider = input.llmProvider ?? process.env.LLM_PROVIDER ?? "openai";
  const llmCostMode = input.llmCostMode ?? process.env.LLM_COST_MODE ?? "standard";
  const sttProvider = input.sttProvider ?? process.env.STT_PROVIDER ?? "openai";
  if (llmProvider !== "openai" && llmProvider !== "deepseek") {
    throw new Error(`Unsupported LLM_PROVIDER: ${llmProvider}`);
  }
  if (llmCostMode !== "standard" && llmCostMode !== "low") {
    throw new Error(`Unsupported LLM_COST_MODE: ${llmCostMode}`);
  }
  if (sttProvider !== "openai" && sttProvider !== "bailian") {
    throw new Error(`Unsupported STT_PROVIDER: ${sttProvider}`);
  }

  let openAISdk: OpenAI | undefined;
  const getOpenAISdk = () => {
    if (!openAISdk) {
      const key = required(
        input.openAIKey ?? process.env.OPENAI_API_KEY,
        "OPENAI_API_KEY",
      );
      openAISdk = new OpenAI({ apiKey: key });
    }
    return openAISdk;
  };

  let analyzer: OpportunityAnalyzer;
  let speakerClassifier: SpeakerRoleClassifier | undefined;
  if (llmProvider === "deepseek") {
    const deepSeekClient =
      input.deepSeekClient ??
      (new OpenAI({
        apiKey: required(
          input.deepSeekKey ?? process.env.DEEPSEEK_API_KEY,
          "DEEPSEEK_API_KEY",
        ),
        baseURL:
          input.deepSeekBaseUrl ??
          process.env.DEEPSEEK_BASE_URL ??
          "https://api.deepseek.com",
      }) as unknown as DeepSeekAnalyzerClient);
    const model = llmCostMode === "low"
      ? input.deepSeekLowCostModel ??
        process.env.DEEPSEEK_LOW_COST_MODEL ??
        "deepseek-v4-flash"
      : input.deepSeekModel ??
        process.env.DEEPSEEK_MODEL ??
        "deepseek-v4-pro";
    analyzer = new DeepSeekOpportunityAnalyzer(
      deepSeekClient,
      model,
      llmCostMode === "low"
        ? { maxTokens: 4_096, thinking: "disabled" }
        : { thinking: "enabled" },
    );
    speakerClassifier = new LlmSpeakerRoleClassifier(
      deepSeekClient as unknown as SpeakerRoleChatClient,
      model,
      llmCostMode === "low"
        ? {
            maxTokens: 768,
            maxSegmentsPerSpeaker: 8,
            thinking: "disabled",
          }
        : { thinking: "enabled" },
    );
  } else {
    const analyzerClient =
      input.openAIClient ??
      (getOpenAISdk() as unknown as OpenAIAnalyzerClient);
    const model = input.opportunityModel ??
      process.env.OPPORTUNITY_MODEL ??
      "gpt-5-mini";
    analyzer = new OpenAIOpportunityAnalyzer(
      analyzerClient,
      model,
    );
    const speakerRoleClient = input.speakerRoleClient ??
      (input.openAIClient
        ? undefined
        : getOpenAISdk() as unknown as SpeakerRoleChatClient);
    speakerClassifier = speakerRoleClient
      ? new LlmSpeakerRoleClassifier(speakerRoleClient, model)
      : undefined;
  }

  let stt: SttProvider;
  if (sttProvider === "bailian") {
    const speakerCount =
      input.bailianSpeakerCount ??
      Number(process.env.BAILIAN_SPEAKER_COUNT ?? "2");
    if (!Number.isInteger(speakerCount) || speakerCount < 2 || speakerCount > 100) {
      throw new Error("BAILIAN_SPEAKER_COUNT must be an integer from 2 to 100");
    }
    const audioTransport =
      input.remoteAudioTransport ??
      new OssAudioTransport(
        input.ossClient ??
          (new OSS({
            region: required(
              input.ossRegion ?? process.env.ALIYUN_OSS_REGION,
              "ALIYUN_OSS_REGION",
            ),
            endpoint: normalizedOssEndpoint(
              required(
                input.ossEndpoint ?? process.env.ALIYUN_OSS_ENDPOINT,
                "ALIYUN_OSS_ENDPOINT",
              ),
            ),
            bucket: required(
              input.ossBucket ?? process.env.ALIYUN_OSS_BUCKET,
              "ALIYUN_OSS_BUCKET",
            ),
            accessKeyId: required(
              input.ossAccessKeyId ??
                process.env.ALIBABA_CLOUD_ACCESS_KEY_ID,
              "ALIBABA_CLOUD_ACCESS_KEY_ID",
            ),
            accessKeySecret: required(
              input.ossAccessKeySecret ??
                process.env.ALIBABA_CLOUD_ACCESS_KEY_SECRET,
              "ALIBABA_CLOUD_ACCESS_KEY_SECRET",
            ),
            secure: true,
            authorizationV4: true,
          }) as unknown as OssObjectClient),
        required(
          input.ossPrefix ?? process.env.ALIYUN_OSS_PREFIX,
          "ALIYUN_OSS_PREFIX",
        ),
      );
    stt = new BailianSttProvider({
      apiKey: required(
        input.dashscopeApiKey ?? process.env.DASHSCOPE_API_KEY,
        "DASHSCOPE_API_KEY",
      ),
      apiHost: required(
        input.bailianApiHost ?? process.env.BAILIAN_API_HOST,
        "BAILIAN_API_HOST",
      ),
      model:
        input.bailianFileModel ??
        process.env.BAILIAN_FILE_MODEL ??
        "fun-asr",
      speakerCount,
      audioTransport,
    });
  } else {
    const sttClient =
      input.openAISttClient ??
      (getOpenAISdk() as unknown as OpenAISttClient);
    stt = new OpenAISttProvider(
      sttClient,
      input.sttModel ?? process.env.STT_MODEL ?? "gpt-4o-transcribe-diarize",
    );
  }

  return {
    stt,
    analyzer,
    speakerClassifier,
  };
}
