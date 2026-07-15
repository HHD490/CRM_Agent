import { describe, expect, it, vi } from "vitest";

import { buildAnalysisContext } from "@/lib/domain/context";

import {
  DeepSeekOpportunityAnalyzer,
  type DeepSeekAnalyzerClient,
  type DeepSeekAnalyzerRequest,
} from "./deepseek-analyzer";

describe("DeepSeekOpportunityAnalyzer", () => {
  it("uses JSON Output and parses a valid no-op response", async () => {
    const create = vi.fn(async (_request: DeepSeekAnalyzerRequest) => {
      void _request;
      return {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                detectedDomain: "general",
                rollingSummary: "",
                suggestions: [],
              }),
            },
          },
        ],
      };
    });
    const analyzer = new DeepSeekOpportunityAnalyzer(
      { chat: { completions: { create } } } as DeepSeekAnalyzerClient,
      "deepseek-v4-pro",
    );

    const result = await analyzer.analyze(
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

    expect(result).toEqual({
      detectedDomain: "general",
      rollingSummary: "",
      suggestions: [],
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "deepseek-v4-pro",
        response_format: { type: "json_object" },
        temperature: 0,
      }),
    );
    expect(create.mock.calls[0]?.[0].messages[0]?.content).toContain(
      "Return only one valid JSON object",
    );
  });
});
