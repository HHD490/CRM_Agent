import { expect, it, vi } from "vitest";

import { buildAnalysisContext } from "@/lib/domain/context";
import type {
  AnalysisResult,
  OpportunitySuggestion,
  TranscriptSegment,
} from "@/lib/domain/types";
import { createTestDatabase } from "@/server/db/client";
import { createRepositories } from "@/server/db/repositories";
import { ReplayOpportunityAnalyzer } from "@/server/providers/analyzer/replay-analyzer";
import type {
  AnalysisContext,
  OpportunityAnalyzer,
} from "@/server/providers/analyzer/types";
import { ReplaySttProvider } from "@/server/providers/stt/replay-stt";
import { createProviders } from "@/server/services/provider-factory";
import {
  createReplayOrchestrator,
  SessionOrchestrator,
} from "@/server/services/session-orchestrator";
import { goldenScenarios } from "@/test/fixtures/golden-scenarios";

function makeSession(
  id = "session-1",
  overrides: Partial<{
    domain: "general" | "enterprise_software" | "equipment_procurement";
    domainMode: "auto" | "manual";
    speakerMap: Record<string, "sales" | "customer" | "unknown">;
  }> = {},
) {
  return {
    id,
    sourceType: "replay" as const,
    title: "Replay",
    domain: overrides.domain ?? ("general" as const),
    domainMode: overrides.domainMode ?? ("auto" as const),
    status: "active",
    speakerMap: overrides.speakerMap ?? { customer: "customer" as const },
    rollingSummary: "",
    audioPath: null,
    createdAt: "2026-07-13T00:00:00.000Z",
    endedAt: null,
  };
}

function makeSegment(
  id: string,
  endMs: number,
  overrides: Partial<TranscriptSegment> = {},
): TranscriptSegment {
  return {
    id,
    sessionId: "session-1",
    speaker: "customer",
    role: "customer",
    startMs: endMs - 100,
    endMs,
    text: id,
    isFinal: true,
    confidence: "high",
    ...overrides,
  };
}

function noopResult(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
  return {
    detectedDomain: "general",
    rollingSummary: "summary",
    suggestions: [],
    ...overrides,
  };
}

function createSuggestion(
  fields: OpportunitySuggestion["fields"],
  evidenceId: string,
): OpportunitySuggestion {
  return {
    operation: "CREATE",
    targetOpportunityId: null,
    fields,
    evidence: Object.fromEntries(
      Object.keys(fields).map((field) => [field, [evidenceId]]),
    ),
    confidence: "high",
    reason: "fixture",
  };
}

it("creates one opportunity then updates it when the budget changes", async () => {
  const orchestrator = createReplayOrchestrator("enterprise_budget_change");
  orchestrator.repositories.sessions.create(makeSession());

  for (const segment of goldenScenarios.enterpriseBudgetChange.segments) {
    await orchestrator.acceptFinalSegment("session-1", segment);
  }

  const opportunities = orchestrator.repositories.opportunities.listBySession("session-1");
  expect(opportunities).toHaveLength(1);
  expect(opportunities[0]?.fields.budget?.amountMin).toBe(500000);
});

it("does not create opportunities from a salesperson-only introduction", async () => {
  const orchestrator = createReplayOrchestrator("sales_only_introduction");
  orchestrator.repositories.sessions.create(
    makeSession("session-1", { speakerMap: { sales: "sales" } }),
  );

  for (const segment of goldenScenarios.salesOnlyIntroduction.segments) {
    await orchestrator.acceptFinalSegment("session-1", segment);
  }

  expect(orchestrator.repositories.opportunities.listBySession("session-1")).toEqual([]);
});

it("uses both the 20-segment and 120-second rolling context ceilings", () => {
  const segments = Array.from({ length: 25 }, (_, index) =>
    makeSegment(`segment-${index}`, index * 10_000),
  );

  const context = buildAnalysisContext({
    domain: "general",
    domainMode: "auto",
    rollingSummary: "before",
    segments,
    opportunities: [],
    suppressedEvidenceIds: [],
  });

  expect(context.recentSegments.map(({ id }) => id)).toEqual(
    Array.from({ length: 13 }, (_, index) => `segment-${index + 12}`),
  );
});

it("caps a dense rolling context at the last 20 final segments", () => {
  const segments = Array.from({ length: 25 }, (_, index) =>
    makeSegment(`segment-${index}`, index * 1_000),
  );
  const context = buildAnalysisContext({
    domain: "general",
    domainMode: "auto",
    rollingSummary: "",
    segments,
    opportunities: [],
    suppressedEvidenceIds: [],
  });

  expect(context.recentSegments).toHaveLength(20);
  expect(context.recentSegments[0]?.id).toBe("segment-5");
});

it("persists a final segment before analysis and updates auto domain and capped summary", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const analyzer: OpportunityAnalyzer = {
    analyze: vi.fn(async (context) => {
      expect(repositories.segments.listBySession("session-1")).toHaveLength(1);
      expect(context.recentSegments).toHaveLength(1);
      return noopResult({
        detectedDomain: "enterprise_software",
        rollingSummary: "摘".repeat(900),
      });
    }),
  };
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer,
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => "unused",
  });

  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000));

  expect(repositories.sessions.get("session-1")).toEqual(
    expect.objectContaining({ domain: "enterprise_software", rollingSummary: "摘".repeat(800) }),
  );
});

it("keeps a manually selected domain", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(
    makeSession("session-1", { domain: "equipment_procurement", domainMode: "manual" }),
  );
  const analyzer = new ReplayOpportunityAnalyzer({
    "segment-1": noopResult({ detectedDomain: "enterprise_software" }),
  });
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer,
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => "unused",
  });

  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000));

  expect(repositories.sessions.get("session-1")?.domain).toBe("equipment_procurement");
});

it("persists domain and summary but ignores suggestions until a customer is mapped", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(
    makeSession("session-1", { speakerMap: { speaker: "unknown" } }),
  );
  const result = noopResult({
    detectedDomain: "enterprise_software",
    rollingSummary: "客户映射前摘要",
    suggestions: [createSuggestion({ title: "不可创建" }, "segment-1")],
  });
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({ "segment-1": result }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => "must-not-be-called",
  });

  await orchestrator.acceptFinalSegment(
    "session-1",
    makeSegment("segment-1", 1_000, { speaker: "speaker", role: "customer" }),
  );

  expect(repositories.sessions.get("session-1")).toEqual(
    expect.objectContaining({ domain: "enterprise_software", rollingSummary: "客户映射前摘要" }),
  );
  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);
});

it("applies multiple suggestions sequentially against freshly persisted state", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const suggestions: OpportunitySuggestion[] = [
    createSuggestion({ title: "CRM", budget: { raw: "30万", amountMin: 300000, amountMax: null, currency: "CNY" } }, "segment-1"),
    {
      operation: "UPDATE",
      targetOpportunityId: "opportunity-1",
      fields: { budget: { raw: "50万", amountMin: 500000, amountMax: null, currency: "CNY" } },
      evidence: { budget: ["segment-1"] },
      confidence: "high",
      reason: "budget corrected",
    },
  ];
  const generated = ["opportunity-1", "event-create", "event-update"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-1": noopResult({ suggestions }),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => generated.shift() ?? "unexpected",
  });

  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000));

  expect(repositories.opportunities.listBySession("session-1")).toEqual([
    expect.objectContaining({
      id: "opportunity-1",
      fields: expect.objectContaining({ budget: expect.objectContaining({ amountMin: 500000 }) }),
    }),
  ]);
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-create",
    "event-update",
  ]);
});

it("reconciles with every final segment after a customer mapping is added", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(
    makeSession("session-1", { speakerMap: { speaker: "unknown" } }),
  );
  for (let index = 0; index < 25; index += 1) {
    repositories.segments.insert(
      makeSegment(`segment-${index}`, (index + 1) * 10_000, {
        speaker: "speaker",
        role: "unknown",
      }),
    );
  }
  repositories.sessions.setSpeakerMap("session-1", { speaker: "customer" });
  const analyze = vi.fn(async (context: AnalysisContext) => {
    expect(context.recentSegments).toHaveLength(25);
    expect(context.recentSegments.every(({ role }) => role === "customer")).toBe(true);
    return noopResult();
  });
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => "unused",
  });

  await orchestrator.reconcile("session-1");

  expect(analyze).toHaveBeenCalledOnce();
});

it("passes suppression and existing event IDs into every transition", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const create = createSuggestion({ title: "Original" }, "segment-original");
  const firstIds = ["opportunity-1", "event-existing"];
  const initial = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-original": noopResult({ suggestions: [create] }),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => firstIds.shift() ?? "unexpected-initial",
  });
  await initial.acceptFinalSegment(
    "session-1",
    makeSegment("segment-original", 1_000),
  );
  repositories.saveTransition("session-1", {
    opportunities: repositories.opportunities.listBySession("session-1"),
    events: [],
    rejected: [],
    suppressedEvidenceSegmentIds: ["segment-suppressed"],
  });

  const results = noopResult({
    suggestions: [
      createSuggestion({ title: "Suppressed" }, "segment-suppressed"),
      {
        operation: "UPDATE",
        targetOpportunityId: "opportunity-1",
        fields: { needSummary: "must reject colliding event id" },
        evidence: { needSummary: ["segment-next"] },
        confidence: "high",
        reason: "collision probe",
      },
    ],
  });
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({ "segment-next": results }),
    now: () => "2026-07-13T02:00:00.000Z",
    idFactory: () => "event-existing",
  });

  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-next", 2_000));

  expect(repositories.opportunities.listBySession("session-1")).toEqual([
    expect.objectContaining({
      id: "opportunity-1",
      fields: expect.objectContaining({ title: "Original", needSummary: null }),
    }),
  ]);
  expect(repositories.events.listBySession("session-1")).toHaveLength(1);
});

it("replay providers expose frozen transcript events and analysis results", async () => {
  const fixture = goldenScenarios.enterpriseBudgetChange;
  const stt = new ReplaySttProvider(fixture.transcriptEvents);
  const events = [];
  for await (const event of stt.transcribeFile({
    sessionId: "session-1",
    file: new File(["fixture"], "fixture.wav"),
  })) {
    events.push(event);
  }
  const analyzer = new ReplayOpportunityAnalyzer(fixture.analysisBySegmentId);
  const result = await analyzer.analyze(
    buildAnalysisContext({
      domain: "general",
      domainMode: "auto",
      rollingSummary: "",
      segments: [fixture.segments[0]!],
      opportunities: [],
      suppressedEvidenceIds: [],
    }),
  );

  expect(events.some(({ type }) => type === "partial")).toBe(true);
  expect(events.filter(({ type }) => type === "final")).toHaveLength(fixture.segments.length);
  expect(result).toEqual(fixture.analysisBySegmentId[fixture.segments[0]!.id]);
});

it("provider factory selects replay providers only in replay mode", () => {
  const providers = createProviders({
    aiMode: "replay",
    replayFixture: goldenScenarios.enterpriseBudgetChange,
  });

  expect(providers.stt).toBeInstanceOf(ReplaySttProvider);
  expect(providers.analyzer).toBeInstanceOf(ReplayOpportunityAnalyzer);
  expect(() => createProviders({ aiMode: "live" })).toThrow(/unsupported AI_MODE/i);
});

it("reports a missing session before trying to persist a final segment", async () => {
  const repositories = createRepositories(createTestDatabase());
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({}),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => "unused",
  });

  await expect(
    orchestrator.acceptFinalSegment("missing", makeSegment("segment-1", 1_000)),
  ).rejects.toThrow("Session not found: missing");
});

it("keeps the final segment when analysis fails without writing opportunity state", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze: async () => Promise.reject(new Error("analysis unavailable")) },
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => "unused",
  });

  await expect(
    orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000)),
  ).rejects.toThrow("analysis unavailable");

  expect(repositories.segments.listBySession("session-1")).toHaveLength(1);
  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);
  expect(repositories.events.listBySession("session-1")).toEqual([]);
});

it("keeps the final segment but no partial opportunity state when persistence rejects", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession("session-other"));
  repositories.sessions.create(makeSession());
  const firstIds = ["shared-opportunity", "event-other"];
  const first = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-other": noopResult({
        suggestions: [createSuggestion({ title: "Owned elsewhere" }, "segment-other")],
      }),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => firstIds.shift() ?? "unexpected-first",
  });
  await first.acceptFinalSegment(
    "session-other",
    makeSegment("segment-other", 1_000, { sessionId: "session-other" }),
  );
  const secondIds = ["shared-opportunity", "event-session-1"];
  const second = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-failing": noopResult({
        suggestions: [createSuggestion({ title: "Must roll back" }, "segment-failing")],
      }),
    }),
    now: () => "2026-07-13T02:00:00.000Z",
    idFactory: () => secondIds.shift() ?? "unexpected-second",
  });

  await expect(
    second.acceptFinalSegment("session-1", makeSegment("segment-failing", 2_000)),
  ).rejects.toThrow(/ownership conflict/i);

  expect(repositories.segments.listBySession("session-1")).toHaveLength(1);
  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);
  expect(repositories.events.listBySession("session-1")).toEqual([]);
});
