import { describe, expect, it } from "vitest";

import { applySuggestion } from "@/lib/domain/state-manager";
import type { Opportunity } from "@/lib/domain/types";
import { buildAnalysisContext } from "@/lib/domain/context";
import { createProviders } from "@/server/services/provider-factory";
import { goldenScenarios } from "@/test/fixtures/golden-scenarios";

const scenario = goldenScenarios.enterpriseBudgetChange;

function runtimeOpportunity(id: string, title = "华东 CRM 升级项目"): Opportunity {
  const creation = scenario.analysisBySegmentId["enterprise-budget-30"]!
    .incremental.suggestions[0]!;
  const ids = [id, `${id}-created`];
  const result = applySuggestion({
    opportunities: [],
    suggestion: {
      ...creation,
      fields: { ...creation.fields, title },
    },
    actor: "ai",
    now: "2026-07-13T10:00:00.000Z",
    idFactory: () => ids.shift()!,
  });
  return result.opportunities[0]!;
}

function secondSegmentContext(opportunities: Opportunity[]) {
  return buildAnalysisContext({
    mode: "incremental",
    domain: "enterprise_software",
    domainMode: "auto",
    rollingSummary: "客户计划采购私有化 CRM，初始预算三十万元。",
    segments: scenario.segments.slice(0, 2),
    opportunities,
    suppressedEvidenceIds: [],
  });
}

describe("ReplayOpportunityAnalyzer logical opportunity targets", () => {
  it("maps a frozen logical target to the single matching runtime opportunity", async () => {
    const analyzer = createProviders({
      aiMode: "replay",
      replayScenario: scenario,
    }).analyzer;

    const result = await analyzer.analyze(
      secondSegmentContext([runtimeOpportunity("runtime-random-id")]),
    );

    expect(result.suggestions[0]).toMatchObject({
      operation: "UPDATE",
      targetOpportunityId: "runtime-random-id",
    });
  });

  it("rejects a configured logical target when no current opportunity matches", async () => {
    const analyzer = createProviders({
      aiMode: "replay",
      replayScenario: scenario,
    }).analyzer;

    await expect(analyzer.analyze(
      secondSegmentContext([runtimeOpportunity("runtime-other", "其他采购")]),
    )).rejects.toThrow(/Replay target enterprise-budget-opportunity not found/);
  });

  it("rejects a configured logical target when multiple opportunities match", async () => {
    const analyzer = createProviders({
      aiMode: "replay",
      replayScenario: scenario,
    }).analyzer;

    await expect(analyzer.analyze(secondSegmentContext([
      runtimeOpportunity("runtime-one"),
      runtimeOpportunity("runtime-two"),
    ]))).rejects.toThrow(/Replay target enterprise-budget-opportunity is ambiguous/);
  });

  it("defers an unresolved target only when no trusted customer can pass the role gate", async () => {
    const analyzer = createProviders({
      aiMode: "replay",
      replayScenario: scenario,
    }).analyzer;
    const unmappedSegments = scenario.segments.slice(0, 2).map((segment) => ({
      ...segment,
      role: "unknown" as const,
    }));

    const result = await analyzer.analyze(buildAnalysisContext({
      mode: "incremental",
      domain: "enterprise_software",
      domainMode: "auto",
      rollingSummary: "",
      segments: unmappedSegments,
      opportunities: [],
      suppressedEvidenceIds: [],
    }));

    expect(result.suggestions[0]?.targetOpportunityId).toBe(
      "enterprise-budget-opportunity",
    );
  });

  it("still rejects an empty target set when a trusted customer is present", async () => {
    const analyzer = createProviders({
      aiMode: "replay",
      replayScenario: scenario,
    }).analyzer;

    await expect(analyzer.analyze(
      secondSegmentContext([]),
    )).rejects.toThrow(/Replay target enterprise-budget-opportunity not found/);
  });
});
