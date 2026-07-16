import { describe, expect, it, vi } from "vitest";

import { buildAnalysisContext } from "@/lib/domain/context";
import { DeepSeekOpportunityAnalyzer, type DeepSeekAnalyzerClient } from "@/server/providers/analyzer/deepseek-analyzer";
import { OpenAIOpportunityAnalyzer, type OpenAIAnalyzerClient } from "@/server/providers/analyzer/openai-analyzer";
import { ReplayOpportunityAnalyzer } from "@/server/providers/analyzer/replay-analyzer";
import { BailianSttProvider } from "@/server/providers/stt/bailian-stt";
import { OpenAISttProvider, type OpenAISttClient } from "@/server/providers/stt/openai-stt";
import { ReplaySttProvider } from "@/server/providers/stt/replay-stt";
import { LlmSpeakerRoleClassifier } from "@/server/providers/speaker-role/llm-speaker-role-classifier";
import { createProviders } from "@/server/services/provider-factory";
import { goldenScenarios } from "@/test/fixtures/golden-scenarios";

function liveClient() {
  const create = vi.fn(async (_request: unknown) => {
    void _request;
    return {
      output_text: JSON.stringify({
        detectedDomain: "general",
        rollingSummary: "",
        suggestions: [],
      }),
      output: [],
    };
  });
  const transcribe = vi.fn(async () => (async function* () {})());
  return {
    client: {
      responses: { create },
      audio: { transcriptions: { create: transcribe } },
    } as unknown as OpenAIAnalyzerClient & OpenAISttClient,
    create,
    transcribe,
  };
}

describe("createProviders", () => {
  it("keeps replay mode fully offline and does not require an API key", () => {
    const providers = createProviders({
      aiMode: "replay",
      replayScenario: goldenScenarios.enterpriseBudgetChange,
      openAIKey: undefined,
    });

    expect(providers.stt).toBeInstanceOf(ReplaySttProvider);
    expect(providers.analyzer).toBeInstanceOf(ReplayOpportunityAnalyzer);
  });

  it("fails live startup clearly when OPENAI_API_KEY is missing", () => {
    expect(() =>
      createProviders({
        aiMode: "live",
        openAIKey: "",
      }),
    ).toThrow(/OPENAI_API_KEY is required when AI_MODE=live/);
  });

  it("uses the structured analyzer and diarized STT adapters in live mode", async () => {
    const fake = liveClient();
    const previousModel = process.env.OPPORTUNITY_MODEL;
    delete process.env.OPPORTUNITY_MODEL;
    try {
      const providers = createProviders({
        aiMode: "live",
        openAIKey: "test-key",
        openAIClient: fake.client,
        openAISttClient: fake.client,
      });

      expect(providers.stt).toBeInstanceOf(OpenAISttProvider);
      expect(providers.analyzer).toBeInstanceOf(OpenAIOpportunityAnalyzer);
      await providers.analyzer.analyze(
        buildAnalysisContext({
          mode: "incremental",
          domain: "general",
          domainMode: "auto",
          rollingSummary: "",
          segments: [],
          opportunities: [],
          suppressedEvidenceIds: [],
        }),
      );
      expect(fake.create).toHaveBeenCalledWith(
        expect.objectContaining({ model: "gpt-5-mini" }),
      );
      for await (const _event of providers.stt.transcribeFile({
        sessionId: "session-1",
        file: new File([new Uint8Array([1])], "test.wav", { type: "audio/wav" }),
      })) {
        void _event;
      }
      expect(fake.transcribe).toHaveBeenCalledWith(
        expect.objectContaining({
          model: "gpt-4o-transcribe-diarize",
          response_format: "diarized_json",
          stream: true,
        }),
      );
    } finally {
      if (previousModel === undefined) delete process.env.OPPORTUNITY_MODEL;
      else process.env.OPPORTUNITY_MODEL = previousModel;
    }
  });

  it("selects DeepSeek analysis and Bailian file transcription in live mode", () => {
    const deepSeekClient = {
      chat: {
        completions: {
          create: vi.fn(),
        },
      },
    } as unknown as DeepSeekAnalyzerClient;
    const providers = createProviders({
      aiMode: "live",
      llmProvider: "deepseek",
      sttProvider: "bailian",
      deepSeekKey: "deepseek-test-key",
      deepSeekClient,
      dashscopeApiKey: "dashscope-test-key",
      bailianApiHost: "https://workspace.cn-beijing.maas.aliyuncs.com",
      remoteAudioTransport: {
        upload: vi.fn(),
      },
    });

    expect(providers.analyzer).toBeInstanceOf(DeepSeekOpportunityAnalyzer);
    expect(providers.stt).toBeInstanceOf(BailianSttProvider);
    expect(providers.speakerClassifier).toBeInstanceOf(LlmSpeakerRoleClassifier);
  });

  it("routes DeepSeek low-cost mode through Flash with thinking disabled", async () => {
    const create = vi.fn(async () => ({
      choices: [{
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            detectedDomain: "general",
            rollingSummary: "",
            suggestions: [],
          }),
        },
      }],
    }));
    const providers = createProviders({
      aiMode: "live",
      llmProvider: "deepseek",
      llmCostMode: "low",
      sttProvider: "bailian",
      deepSeekKey: "deepseek-test-key",
      deepSeekClient: {
        chat: { completions: { create } },
      },
      dashscopeApiKey: "dashscope-test-key",
      bailianApiHost: "https://workspace.cn-beijing.maas.aliyuncs.com",
      remoteAudioTransport: { upload: vi.fn() },
    });

    await providers.analyzer.analyze(
      buildAnalysisContext({
        mode: "incremental",
        domain: "general",
        domainMode: "auto",
        rollingSummary: "",
        segments: [],
        opportunities: [],
        suppressedEvidenceIds: [],
      }),
    );

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      model: "deepseek-v4-flash",
      max_tokens: 4_096,
      thinking: { type: "disabled" },
    }));
  });

  it("honors OPPORTUNITY_MODEL in live mode", async () => {
    const fake = liveClient();
    const providers = createProviders({
      aiMode: "live",
      replayScenario: goldenScenarios.enterpriseBudgetChange,
      openAIKey: "test-key",
      opportunityModel: "configured-model",
      openAIClient: fake.client,
      openAISttClient: fake.client,
    });

    await providers.analyzer.analyze(
      buildAnalysisContext({
        mode: "reconcile",
        domain: "general",
        domainMode: "manual",
        rollingSummary: "",
        segments: [],
        opportunities: [],
        suppressedEvidenceIds: [],
      }),
    );
    expect(fake.create).toHaveBeenCalledWith(
      expect.objectContaining({ model: "configured-model" }),
    );
  });

  it("rejects unsupported modes", () => {
    expect(() =>
      createProviders({
        aiMode: "invalid",
        replayScenario: goldenScenarios.enterpriseBudgetChange,
      }),
    ).toThrow(/Unsupported AI_MODE: invalid/);
  });

  it("rejects unsupported LLM cost modes", () => {
    expect(() => createProviders({
      aiMode: "live",
      llmCostMode: "invalid",
    })).toThrow(/Unsupported LLM_COST_MODE: invalid/);
  });
});
