import { expect, it, vi } from "vitest";

import { buildAnalysisContext } from "@/lib/domain/context";
import { DOMAIN_PACKS } from "@/lib/domain/domain-packs";
import { applyManualEdit, undoAiCreate } from "@/lib/domain/state-manager";
import type {
  AnalysisResult,
  OpportunitySuggestion,
  TranscriptSegment,
} from "@/lib/domain/types";
import { createRepositories } from "@/server/db/repositories";
import { ReplayOpportunityAnalyzer } from "@/server/providers/analyzer/replay-analyzer";
import type { ReplayAnalysisVariants } from "@/server/providers/analyzer/replay-analyzer";
import type {
  AnalysisContext,
  OpportunityAnalyzer,
} from "@/server/providers/analyzer/types";
import { ReplaySttProvider } from "@/server/providers/stt/replay-stt";
import { createProviders } from "@/server/services/provider-factory";
import { SessionOrchestrator } from "@/server/services/session-orchestrator";
import { goldenScenarios } from "@/test/fixtures/golden-scenarios";
import { createReplayOrchestrator } from "@/test/support/replay-orchestrator";
import { createTestDatabase } from "@/test/support/test-database";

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

function replayEntry(result: AnalysisResult): ReplayAnalysisVariants {
  return {
    incremental: result,
    reconcile: { empty: result, populated: result },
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

function rawDatabase(database: ReturnType<typeof createTestDatabase>) {
  return (database as typeof database & {
    $client: { exec(sql: string): void };
  }).$client;
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((next) => { resolve = next; });
  return { promise, resolve };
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
    mode: "incremental",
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
  expect(context.mode).toBe("incremental");
});

it("caps a dense rolling context at the last 20 final segments", () => {
  const segments = Array.from({ length: 25 }, (_, index) =>
    makeSegment(`segment-${index}`, index * 1_000),
  );
  const context = buildAnalysisContext({
    mode: "incremental",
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

it("does not let an analyzer mutate the global or next context domain pack", () => {
  const original = [...DOMAIN_PACKS.enterprise_software.vocabulary];
  const input = {
    mode: "incremental" as const,
    domain: "enterprise_software" as const,
    domainMode: "auto" as const,
    rollingSummary: "",
    segments: [makeSegment("segment-1", 1_000)],
    opportunities: [],
    suppressedEvidenceIds: [],
  };
  const first = buildAnalysisContext(input);

  try {
    try {
      (first.domainPack.vocabulary as string[]).push("污染");
    } catch {
      // A frozen clone may reject mutation, which is the preferred behavior.
    }
    const second = buildAnalysisContext(input);
    expect(first.domainPack).not.toBe(DOMAIN_PACKS.enterprise_software);
    expect(DOMAIN_PACKS.enterprise_software.vocabulary).toEqual(original);
    expect(second.domainPack.vocabulary).toEqual(original);
    expect(Object.isFrozen(first.domainPack)).toBe(true);
    expect(Object.isFrozen(first.domainPack.vocabulary)).toBe(true);
  } finally {
    const vocabulary = DOMAIN_PACKS.enterprise_software.vocabulary as unknown as string[];
    vocabulary.splice(original.length);
  }
});

it("persists a final segment before analysis and updates auto domain and capped summary", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const analyzer: OpportunityAnalyzer = {
    analyze: vi.fn(async (context) => {
      expect(repositories.segments.listBySession("session-1")).toHaveLength(1);
      expect(context.recentSegments).toHaveLength(1);
      expect(context.mode).toBe("incremental");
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

it("serializes distinct segment analyses so a slower earlier mutation commits first", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const firstResult = deferred<AnalysisResult>();
  const contexts: AnalysisContext[] = [];
  const analyze = vi.fn(async (context: AnalysisContext) => {
    contexts.push(context);
    if (contexts.length === 1) return firstResult.promise;
    return noopResult({
      rollingSummary: "second committed",
      suggestions: context.currentOpportunities.length > 0 ? [{
        operation: "UPDATE",
        targetOpportunityId: "opportunity-1",
        fields: { needSummary: "second saw first" },
        evidence: { needSummary: ["segment-2"] },
        confidence: "high",
        reason: "ordered second mutation",
      }] : [],
    });
  });
  const ids = ["opportunity-1", "event-create", "event-update"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });

  const first = orchestrator.acceptFinalSegment(
    "session-1",
    makeSegment("segment-1", 1_000),
  );
  await vi.waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
  const second = orchestrator.acceptFinalSegment(
    "session-1",
    makeSegment("segment-2", 2_000),
  );
  await Promise.resolve();

  const callsBeforeFirstReleased = analyze.mock.calls.length;
  firstResult.resolve(noopResult({
    rollingSummary: "first committed",
    suggestions: [createSuggestion({ title: "First" }, "segment-1")],
  }));
  await Promise.all([first, second]);

  expect(callsBeforeFirstReleased).toBe(1);
  expect(contexts).toHaveLength(2);
  expect(contexts[1]?.rollingSummary).toBe("first committed");
  expect(contexts[1]?.currentOpportunities).toEqual([
    expect.objectContaining({
      id: "opportunity-1",
      fields: expect.objectContaining({ title: "First" }),
    }),
  ]);
  expect(repositories.opportunities.get("opportunity-1")).toMatchObject({
    fields: expect.objectContaining({
      title: "First",
      needSummary: "second saw first",
    }),
  });
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-create",
    "event-update",
  ]);
});

it("keeps a manually selected domain", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(
    makeSession("session-1", { domain: "equipment_procurement", domainMode: "manual" }),
  );
  const analyzer = new ReplayOpportunityAnalyzer({
    "segment-1": replayEntry(
      noopResult({ detectedDomain: "enterprise_software" }),
    ),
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

it("uses the detected session domain for a common-field-only CREATE", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const ids = ["opportunity-1", "event-create"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze: async () => noopResult({
      detectedDomain: "enterprise_software",
      suggestions: [createSuggestion({ title: "Common-only CRM" }, "segment-1")],
    }) },
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });

  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000));

  expect(repositories.sessions.get("session-1")?.domain).toBe("enterprise_software");
  expect(repositories.opportunities.get("opportunity-1")?.domain).toBe("enterprise_software");
});

it("reclassifies existing opportunities on a manual domain override even when analysis is NOOP", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  let call = 0;
  const analyze = vi.fn(async () => {
    call += 1;
    return call === 1
      ? noopResult({
          detectedDomain: "enterprise_software",
          suggestions: [createSuggestion({ title: "CRM" }, "segment-1")],
        })
      : noopResult({
          detectedDomain: "enterprise_software",
          suggestions: [{
            operation: "NOOP",
            targetOpportunityId: null,
            fields: {},
            evidence: {},
            confidence: "high",
            reason: "manual domain only",
          }],
        });
  });
  const ids = ["opportunity-1", "event-create", "event-domain"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });
  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000));

  await orchestrator.updateConfiguration("session-1", {
    domain: "equipment_procurement",
    domainMode: "manual",
  });

  expect(repositories.opportunities.get("opportunity-1")?.domain).toBe("equipment_procurement");
  expect(repositories.events.listByOpportunity("opportunity-1")).toEqual([
    expect.objectContaining({ type: "opportunity_created" }),
    expect.objectContaining({
      id: "event-domain",
      type: "domain_reclassified",
      actor: "system",
      oldValue: "enterprise_software",
      newValue: "equipment_procurement",
    }),
  ]);
});

it("reclassifies existing opportunities on auto reconciliation even when analysis is NOOP", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  let call = 0;
  const analyze = vi.fn(async () => {
    call += 1;
    return call === 1
      ? noopResult({
          detectedDomain: "enterprise_software",
          suggestions: [createSuggestion({ title: "Cross-domain" }, "segment-1")],
        })
      : noopResult({
          detectedDomain: "equipment_procurement",
          suggestions: [{
            operation: "NOOP",
            targetOpportunityId: null,
            fields: {},
            evidence: {},
            confidence: "high",
            reason: "domain changed on full reconciliation",
          }],
        });
  });
  const ids = ["opportunity-1", "event-create", "event-domain"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });
  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000));

  await orchestrator.reconcile("session-1");

  expect(repositories.sessions.get("session-1")?.domain).toBe("equipment_procurement");
  expect(repositories.opportunities.get("opportunity-1")?.domain).toBe("equipment_procurement");
  expect(repositories.events.listByOpportunity("opportunity-1")).toEqual([
    expect.objectContaining({ type: "opportunity_created" }),
    expect.objectContaining({
      id: "event-domain",
      type: "domain_reclassified",
      oldValue: "enterprise_software",
      newValue: "equipment_procurement",
    }),
  ]);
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
    analyzer: new ReplayOpportunityAnalyzer({ "segment-1": replayEntry(result) }),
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
  const commitAnalysis = vi.spyOn(repositories, "commitAnalysis");
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-1": replayEntry(noopResult({ suggestions })),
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
  expect(commitAnalysis).toHaveBeenCalledOnce();
});

it("persists none of a suggestion batch when a later target is rejected", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const ids = ["opportunity-1", "event-create"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-1": replayEntry(noopResult({
        suggestions: [
          createSuggestion({ title: "Must roll back" }, "segment-1"),
          {
            operation: "UPDATE",
            targetOpportunityId: "missing-opportunity",
            fields: { needSummary: "invalid target" },
            evidence: { needSummary: ["segment-1"] },
            confidence: "high",
            reason: "target rejection probe",
          },
        ],
      })),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });

  await expect(
    orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000)),
  ).rejects.toThrow(/target_not_found/);
  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);
  expect(repositories.events.listBySession("session-1")).toEqual([]);
});

it("persists none of a suggestion batch when a later generated ID is rejected", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const ids = ["opportunity-1", "event-create", "event-create"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-1": replayEntry(noopResult({
        suggestions: [
          createSuggestion({ title: "Must roll back" }, "segment-1"),
          {
            operation: "UPDATE",
            targetOpportunityId: "opportunity-1",
            fields: { needSummary: "ID collision" },
            evidence: { needSummary: ["segment-1"] },
            confidence: "high",
            reason: "ID rejection probe",
          },
        ],
      })),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });

  await expect(
    orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000)),
  ).rejects.toThrow(/id_collision/);
  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);
  expect(repositories.events.listBySession("session-1")).toEqual([]);
});

it("continues after a policy rejection and commits a later valid suggestion", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  repositories.saveTransition("session-1", {
    opportunities: [],
    events: [],
    rejected: [],
    suppressedEvidenceSegmentIds: ["segment-suppressed"],
  });
  const commitAnalysis = vi.spyOn(repositories, "commitAnalysis");
  const ids = ["opportunity-valid", "event-valid"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-1": replayEntry(noopResult({
        suggestions: [
          createSuggestion({ title: "Suppressed" }, "segment-suppressed"),
          createSuggestion({ title: "Suppressed" }, "segment-suppressed"),
          createSuggestion({ title: "Valid" }, "segment-1"),
        ],
      })),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });

  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-1", 1_000));

  expect(repositories.opportunities.listBySession("session-1")).toEqual([
    expect.objectContaining({
      id: "opportunity-valid",
      fields: expect.objectContaining({ title: "Valid" }),
    }),
  ]);
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-valid",
  ]);
  expect(commitAnalysis).toHaveBeenCalledOnce();
  expect(commitAnalysis).toHaveBeenCalledWith(
    "session-1",
    expect.objectContaining({
      transition: expect.objectContaining({
        rejected: [expect.objectContaining({ reason: "suppressed_evidence" })],
      }),
    }),
  );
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
    expect(context.mode).toBe("reconcile");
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

it("retracts an AI opportunity when customer evidence is remapped to sales", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(
    makeSession("session-1", { speakerMap: { buyer: "customer" } }),
  );
  const contexts: AnalysisContext[] = [];
  const analyze = vi.fn(async (context: AnalysisContext) => {
    contexts.push(context);
    return contexts.length === 1
      ? noopResult({
          suggestions: [createSuggestion({ title: "Invalid customer signal" }, "segment-invalid")],
        })
      : noopResult({ suggestions: [{
          operation: "NOOP",
          targetOpportunityId: null,
          fields: {},
          evidence: {},
          confidence: "high",
          reason: "role correction leaves no customer opportunity",
        }] });
  });
  const ids = ["opportunity-1", "event-create", "event-retracted"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T03:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });
  await orchestrator.acceptFinalSegment(
    "session-1",
    makeSegment("segment-invalid", 1_000, { speaker: "buyer" }),
  );
  expect(repositories.opportunities.listBySession("session-1")).toHaveLength(1);

  await orchestrator.updateConfiguration("session-1", {
    speakerMap: { buyer: "sales" },
  });

  expect(contexts[1]?.currentOpportunities).toEqual([]);
  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);
  expect(repositories.events.listBySession("session-1")).toEqual([
    expect.objectContaining({ id: "event-create", type: "opportunity_created" }),
    expect.objectContaining({
      id: "event-retracted",
      type: "ai_evidence_retracted",
      actor: "system",
      evidenceSegmentIds: ["segment-invalid"],
      oldValue: expect.objectContaining({ id: "opportunity-1" }),
      newValue: null,
    }),
  ]);
});

it("clears only AI fields whose customer evidence became unknown and keeps manual locks", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(
    makeSession("session-1", {
      speakerMap: { valid_buyer: "customer", mistaken_buyer: "customer" },
    }),
  );
  const contexts: AnalysisContext[] = [];
  const budget = {
    raw: "50万",
    amountMin: 500_000,
    amountMax: null,
    currency: "CNY",
  };
  const analyze = vi.fn(async (context: AnalysisContext) => {
    contexts.push(context);
    if (contexts.length === 1) {
      return noopResult({
        suggestions: [createSuggestion({ title: "Valid title" }, "segment-valid")],
      });
    }
    if (contexts.length === 2) {
      return noopResult({ suggestions: [{
        operation: "UPDATE",
        targetOpportunityId: "opportunity-1",
        fields: { budget },
        evidence: { budget: ["segment-invalid"] },
        confidence: "high",
        reason: "mistaken buyer budget",
      }] });
    }
    return noopResult({ suggestions: [{
      operation: "NOOP",
      targetOpportunityId: null,
      fields: {},
      evidence: {},
      confidence: "high",
      reason: "role correction reconciled",
    }] });
  });
  const ids = ["opportunity-1", "event-create", "event-budget", "event-budget-retracted"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T03:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });
  await orchestrator.acceptFinalSegment(
    "session-1",
    makeSegment("segment-valid", 1_000, { speaker: "valid_buyer" }),
  );
  await orchestrator.acceptFinalSegment(
    "session-1",
    makeSegment("segment-invalid", 2_000, { speaker: "mistaken_buyer" }),
  );
  const manual = applyManualEdit({
    opportunities: repositories.opportunities.listBySession("session-1"),
    opportunityId: "opportunity-1",
    fields: { owner: "演示销售" },
    actor: "user",
    now: "2026-07-13T03:01:00.000Z",
    idFactory: (() => {
      const manualIds = ["event-owner-manual", "event-owner-lock"];
      return () => manualIds.shift() ?? "unexpected-manual";
    })(),
    existingEventIds: repositories.events.idsBySession("session-1"),
  });
  repositories.saveTransition("session-1", manual);

  await orchestrator.updateConfiguration("session-1", {
    speakerMap: { valid_buyer: "customer", mistaken_buyer: "unknown" },
  });

  expect(contexts[2]?.currentOpportunities).toEqual([
    expect.objectContaining({
      fields: expect.objectContaining({
        title: "Valid title",
        budget: null,
        owner: "演示销售",
      }),
      fieldLocks: expect.objectContaining({ owner: true }),
    }),
  ]);
  expect(repositories.opportunities.get("opportunity-1")).toMatchObject({
    fields: expect.objectContaining({
      title: "Valid title",
      budget: null,
      owner: "演示销售",
    }),
    fieldLocks: expect.objectContaining({ owner: true }),
  });
  expect(repositories.events.listByOpportunity("opportunity-1")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "event-budget-retracted",
        type: "field_updated",
        field: "budget",
        actor: "system",
        evidenceSegmentIds: ["segment-invalid"],
        oldValue: budget,
        newValue: null,
      }),
      expect.objectContaining({
        id: "event-owner-manual",
        type: "manual_edit",
        field: "owner",
      }),
    ]),
  );
});

it("passes suppression and existing event IDs into every transition", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const create = createSuggestion({ title: "Original" }, "segment-original");
  const firstIds = ["opportunity-1", "event-existing"];
  const initial = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-original": replayEntry(noopResult({ suggestions: [create] })),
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
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-next": replayEntry(results),
    }),
    now: () => "2026-07-13T02:00:00.000Z",
    idFactory: () => "event-existing",
  });

  await expect(
    orchestrator.acceptFinalSegment("session-1", makeSegment("segment-next", 2_000)),
  ).rejects.toThrow(/id_collision/);

  expect(repositories.opportunities.listBySession("session-1")).toEqual([
    expect.objectContaining({
      id: "opportunity-1",
      fields: expect.objectContaining({ title: "Original", needSummary: null }),
    }),
  ]);
  expect(repositories.events.listBySession("session-1")).toHaveLength(1);
});

it("does not recreate an undone opportunity from AI update evidence on reconciliation", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  let call = 0;
  const budget = {
    raw: "50万",
    amountMin: 500_000,
    amountMax: null,
    currency: "CNY",
  };
  const analyzer: OpportunityAnalyzer = {
    analyze: vi.fn(async () => {
      call += 1;
      if (call === 1) {
        return noopResult({ suggestions: [
          createSuggestion({ title: "Undo target" }, "segment-create"),
        ] });
      }
      if (call === 2) {
        return noopResult({ suggestions: [{
          operation: "UPDATE",
          targetOpportunityId: "opportunity-1",
          fields: { budget },
          evidence: { budget: ["segment-update"] },
          confidence: "high",
          reason: "later AI update",
        }] });
      }
      return noopResult({ suggestions: [
        createSuggestion({ title: "Must stay suppressed", budget }, "segment-update"),
      ] });
    }),
  };
  const ids = ["opportunity-1", "event-create", "event-update"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer,
    now: () => "2026-07-13T04:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });
  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-create", 1_000));
  await orchestrator.acceptFinalSegment("session-1", makeSegment("segment-update", 2_000));

  const undo = undoAiCreate({
    opportunities: repositories.opportunities.listBySession("session-1"),
    opportunityId: "opportunity-1",
    eventHistory: repositories.events.listByOpportunity("opportunity-1"),
    actor: "user",
    now: "2026-07-13T04:01:00.000Z",
    idFactory: () => "event-undo",
    existingEventIds: repositories.events.idsBySession("session-1"),
  });
  repositories.saveTransition("session-1", undo);
  await orchestrator.reconcile("session-1");

  expect(repositories.suppressedEvidence.listBySession("session-1")).toEqual([
    "segment-create",
    "segment-update",
  ]);
  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);
  expect(repositories.events.listByOpportunity("opportunity-1")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "event-undo",
        type: "ai_create_undone",
        evidenceSegmentIds: ["segment-create", "segment-update"],
      }),
    ]),
  );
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
      mode: "incremental",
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
  expect(result).toEqual(
    fixture.analysisBySegmentId[fixture.segments[0]!.id]?.incremental,
  );
});

it("selects explicit replay results by analysis mode and current state", async () => {
  const catalog = {
    "segment-1": {
      incremental: noopResult({ rollingSummary: "incremental" }),
      reconcile: {
        empty: noopResult({ rollingSummary: "reconcile-empty" }),
        populated: noopResult({ rollingSummary: "reconcile-populated" }),
      },
    },
  };
  const analyzer = new ReplayOpportunityAnalyzer(
    catalog,
  );
  const base = {
    domain: "general" as const,
    domainMode: "auto" as const,
    rollingSummary: "",
    segments: [makeSegment("segment-1", 1_000)],
    suppressedEvidenceIds: [],
  };

  await expect(
    analyzer.analyze(buildAnalysisContext({ ...base, mode: "incremental", opportunities: [] })),
  ).resolves.toEqual(catalog["segment-1"].incremental);
  await expect(
    analyzer.analyze(buildAnalysisContext({ ...base, mode: "reconcile", opportunities: [] })),
  ).resolves.toEqual(catalog["segment-1"].reconcile.empty);
  await expect(
    analyzer.analyze(
      buildAnalysisContext({
        ...base,
        mode: "reconcile",
        opportunities: [{} as never],
      }),
    ),
  ).resolves.toEqual(catalog["segment-1"].reconcile.populated);
});

it("creates from full history after speaker mapping and does not duplicate on repeated reconcile", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(
    makeSession("session-1", { speakerMap: { buyer: "unknown" } }),
  );
  const create = createSuggestion({ title: "Recovered from history" }, "segment-1");
  const catalog = {
    "segment-1": {
      incremental: noopResult({ suggestions: [create] }),
      reconcile: {
        empty: noopResult({ suggestions: [create] }),
        populated: noopResult({
          suggestions: [
            {
              operation: "NOOP",
              targetOpportunityId: null,
              fields: {},
              evidence: {},
              confidence: "high",
              reason: "already reconciled",
            },
          ],
        }),
      },
    },
  };
  const ids = ["opportunity-1", "event-create"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer(
      catalog,
    ),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => ids.shift() ?? "unexpected",
  });

  await orchestrator.acceptFinalSegment(
    "session-1",
    makeSegment("segment-1", 1_000, { speaker: "buyer", role: "unknown" }),
  );
  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);

  repositories.sessions.setSpeakerMap("session-1", { buyer: "customer" });
  await orchestrator.reconcile("session-1");
  await orchestrator.reconcile("session-1");

  expect(repositories.opportunities.listBySession("session-1")).toHaveLength(1);
  expect(repositories.events.listBySession("session-1")).toHaveLength(1);
});

it("uses the frozen runtime replay catalog for empty and populated reconciliation", async () => {
  const orchestrator = createReplayOrchestrator("enterprise_budget_change");
  orchestrator.repositories.sessions.create(
    makeSession("session-1", { speakerMap: { customer: "unknown" } }),
  );
  for (const segment of goldenScenarios.enterpriseBudgetChange.segments) {
    await orchestrator.acceptFinalSegment("session-1", segment);
  }
  expect(orchestrator.repositories.opportunities.listBySession("session-1")).toEqual([]);

  orchestrator.repositories.sessions.setSpeakerMap("session-1", {
    customer: "customer",
  });
  await orchestrator.reconcile("session-1");
  await orchestrator.reconcile("session-1");

  expect(orchestrator.repositories.opportunities.listBySession("session-1")).toEqual([
    expect.objectContaining({
      fields: expect.objectContaining({
        budget: expect.objectContaining({ amountMin: 500000 }),
      }),
    }),
  ]);
  expect(orchestrator.repositories.events.listBySession("session-1")).toHaveLength(1);
  expect(
    Object.isFrozen(
      goldenScenarios.enterpriseBudgetChange.analysisBySegmentId[
        "enterprise-budget-50"
      ]?.reconcile,
    ),
  ).toBe(true);
});

it("provider factory selects replay providers in replay mode", () => {
  const providers = createProviders({
    aiMode: "replay",
    replayScenario: goldenScenarios.enterpriseBudgetChange,
  });

  expect(providers.stt).toBeInstanceOf(ReplaySttProvider);
  expect(providers.analyzer).toBeInstanceOf(ReplayOpportunityAnalyzer);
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

it("can durably persist a final without analyzing until explicitly requested", async () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(makeSession());
  const analyze = vi.fn(async () => noopResult());
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => "unused",
  });

  const persisted = orchestrator.persistFinalSegment(
    "session-1",
    makeSegment("segment-pending", 1_000),
  );
  expect(persisted).toMatchObject({
    id: "segment-pending",
    analysisStatus: "pending",
  });
  expect(analyze).not.toHaveBeenCalled();

  await orchestrator.analyzePersistedSegment("session-1", "segment-pending");
  expect(analyze).toHaveBeenCalledTimes(1);
  expect(repositories.segments.get("segment-pending")?.analysisStatus).toBe("completed");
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
      "segment-other": replayEntry(noopResult({
        suggestions: [createSuggestion({ title: "Owned elsewhere" }, "segment-other")],
      })),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => firstIds.shift() ?? "unexpected-first",
  });
  await first.acceptFinalSegment(
    "session-other",
    makeSegment("segment-other", 1_000, { sessionId: "session-other" }),
  );
  const secondIds = [
    "valid-opportunity",
    "event-valid",
    "shared-opportunity",
    "event-session-1",
  ];
  const second = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-failing": replayEntry(noopResult({
        suggestions: [
          createSuggestion({ title: "Valid first" }, "segment-failing"),
          createSuggestion({ title: "Ownership conflict" }, "segment-failing"),
        ],
      })),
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

it("atomically commits incremental domain, summary, transition, and segment completion", async () => {
  const database = createTestDatabase();
  const repositories = createRepositories(database);
  repositories.sessions.create(makeSession());
  const seedIds = ["opportunity-existing", "event-seed"];
  const seed = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-seed": replayEntry(noopResult({
        suggestions: [createSuggestion({ title: "Before" }, "segment-seed")],
      })),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => seedIds.shift() ?? "unexpected-seed-id",
  });
  await seed.acceptFinalSegment("session-1", makeSegment("segment-seed", 1_000));
  repositories.sessions.setDomain("session-1", "general", "auto");
  repositories.sessions.setRollingSummary("session-1", "summary-before");

  rawDatabase(database).exec(`
    CREATE TRIGGER fail_segment_completion
    BEFORE UPDATE OF analysis_status ON transcript_segments
    WHEN NEW.analysis_status = 'completed'
    BEGIN
      SELECT RAISE(ABORT, 'injected segment completion failure');
    END;
  `);
  const contexts: AnalysisContext[] = [];
  const analyze = vi.fn(async (context: AnalysisContext) => {
    contexts.push(context);
    return noopResult({
      detectedDomain: "enterprise_software",
      rollingSummary: "summary-after",
      suggestions: [{
        operation: "UPDATE",
        targetOpportunityId: "opportunity-existing",
        fields: { needSummary: "Recovered need" },
        evidence: { needSummary: ["segment-atomic"] },
        confidence: "high",
        reason: "atomic commit probe",
      }],
    });
  });
  const eventIds = ["event-failed-attempt", "event-retry"];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T02:00:00.000Z",
    idFactory: () => eventIds.shift() ?? "unexpected-analysis-id",
  });
  const input = makeSegment("segment-atomic", 2_000);

  await expect(orchestrator.acceptFinalSegment("session-1", input)).rejects.toThrow(
    /injected segment completion failure/,
  );
  expect(repositories.segments.get("segment-atomic")).toMatchObject({
    analysisStatus: "failed",
  });
  expect(repositories.sessions.get("session-1")).toMatchObject({
    domain: "general",
    rollingSummary: "summary-before",
  });
  expect(repositories.opportunities.get("opportunity-existing")).toMatchObject({
    fields: expect.objectContaining({ title: "Before", needSummary: null }),
  });
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-seed",
  ]);

  rawDatabase(database).exec("DROP TRIGGER fail_segment_completion");
  await orchestrator.acceptFinalSegment("session-1", input);
  await orchestrator.acceptFinalSegment("session-1", input);

  expect(contexts.map(({ rollingSummary }) => rollingSummary)).toEqual([
    "summary-before",
    "summary-before",
  ]);
  expect(repositories.sessions.get("session-1")).toMatchObject({
    domain: "enterprise_software",
    rollingSummary: "summary-after",
  });
  expect(repositories.segments.get("segment-atomic")).toMatchObject({
    analysisStatus: "completed",
  });
  expect(repositories.opportunities.get("opportunity-existing")).toMatchObject({
    fields: expect.objectContaining({ title: "Before", needSummary: "Recovered need" }),
  });
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-seed",
    "event-retry",
  ]);
  expect(analyze).toHaveBeenCalledTimes(2);
});

it("atomically commits reconciliation domain, summary, transition, and completion flag", async () => {
  const database = createTestDatabase();
  const repositories = createRepositories(database);
  repositories.sessions.create(makeSession());
  const seedIds = ["opportunity-existing", "event-seed"];
  const seed = new SessionOrchestrator({
    repositories,
    analyzer: new ReplayOpportunityAnalyzer({
      "segment-seed": replayEntry(noopResult({
        suggestions: [createSuggestion({ title: "Before" }, "segment-seed")],
      })),
    }),
    now: () => "2026-07-13T01:00:00.000Z",
    idFactory: () => seedIds.shift() ?? "unexpected-seed-id",
  });
  await seed.acceptFinalSegment("session-1", makeSegment("segment-seed", 1_000));
  repositories.sessions.setDomain("session-1", "general", "auto");
  repositories.sessions.setRollingSummary("session-1", "summary-before");
  repositories.sessions.setReconciliationRequired("session-1", true);

  rawDatabase(database).exec(`
    CREATE TRIGGER fail_reconciliation_completion
    BEFORE UPDATE OF reconciliation_required ON sessions
    WHEN OLD.reconciliation_required = 1 AND NEW.reconciliation_required = 0
    BEGIN
      SELECT RAISE(ABORT, 'injected reconciliation completion failure');
    END;
  `);
  const contexts: AnalysisContext[] = [];
  const analyze = vi.fn(async (context: AnalysisContext) => {
    contexts.push(context);
    return noopResult({
      detectedDomain: "enterprise_software",
      rollingSummary: "summary-after",
      suggestions: [{
        operation: "UPDATE",
        targetOpportunityId: "opportunity-existing",
        fields: { purchaseTiming: "Q4" },
        evidence: { purchaseTiming: ["segment-seed"] },
        confidence: "high",
        reason: "atomic reconciliation probe",
      }],
    });
  });
  const eventIds = [
    "event-domain-failed",
    "event-update-failed",
    "event-domain-retry",
    "event-update-retry",
  ];
  const orchestrator = new SessionOrchestrator({
    repositories,
    analyzer: { analyze },
    now: () => "2026-07-13T02:00:00.000Z",
    idFactory: () => eventIds.shift() ?? "unexpected-analysis-id",
  });

  await expect(orchestrator.reconcile("session-1")).rejects.toThrow(
    /injected reconciliation completion failure/,
  );
  expect(repositories.sessions.get("session-1")).toMatchObject({
    domain: "general",
    rollingSummary: "summary-before",
    reconciliationRequired: true,
  });
  expect(repositories.opportunities.get("opportunity-existing")).toMatchObject({
    fields: expect.objectContaining({ title: "Before", purchaseTiming: null }),
  });
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-seed",
  ]);

  rawDatabase(database).exec("DROP TRIGGER fail_reconciliation_completion");
  await orchestrator.reconcile("session-1");

  expect(contexts.map(({ rollingSummary }) => rollingSummary)).toEqual([
    "summary-before",
    "summary-before",
  ]);
  expect(repositories.sessions.get("session-1")).toMatchObject({
    domain: "enterprise_software",
    rollingSummary: "summary-after",
    reconciliationRequired: false,
  });
  expect(repositories.opportunities.get("opportunity-existing")).toMatchObject({
    fields: expect.objectContaining({ title: "Before", purchaseTiming: "Q4" }),
  });
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-seed",
    "event-domain-retry",
    "event-update-retry",
  ]);
  expect(analyze).toHaveBeenCalledTimes(2);
});
