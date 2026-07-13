import { describe, expect, it } from "vitest";

import {
  applyManualEdit,
  applySuggestion,
  mergeOpportunities,
  splitOpportunity,
  undoAiCreate,
} from "./state-manager";
import type {
  Budget,
  Opportunity,
  OpportunityEvent,
  OpportunityFieldKey,
  OpportunityFields,
  OpportunitySuggestion,
} from "./types";

const NOW = "2026-07-12T12:00:00.000Z";

function ids(prefix = "event") {
  let next = 0;
  return () => `${prefix}-${++next}`;
}

function sequenceIds(...values: string[]) {
  let next = 0;
  return () => {
    const value = values[next++];
    if (!value) throw new Error("test id sequence exhausted");
    return value;
  };
}

function emptyFields(): OpportunityFields {
  return {
    title: null,
    customerCompany: null,
    contactPerson: null,
    needSummary: null,
    productsServices: null,
    budget: null,
    purchaseTiming: null,
    stage: null,
    purchaseIntent: null,
    decisionMakers: null,
    nextActions: null,
    owner: null,
    enterpriseSoftware: null,
    equipmentProcurement: null,
  };
}

function opportunity(
  fields: Partial<OpportunityFields> = {},
  overrides: Partial<Opportunity> = {},
): Opportunity {
  return {
    id: "opp-1",
    domain: "general",
    fields: { ...emptyFields(), title: "原商机", ...fields },
    fieldConfidence: {
      title: "high",
      customerCompany: null,
      contactPerson: null,
      needSummary: null,
      productsServices: null,
      budget: null,
      purchaseTiming: null,
      stage: null,
      purchaseIntent: null,
      decisionMakers: null,
      nextActions: null,
      owner: null,
      "enterpriseSoftware.deploymentMode": null,
      "enterpriseSoftware.userCount": null,
      "enterpriseSoftware.subscriptionTerm": null,
      "enterpriseSoftware.integrations": null,
      "enterpriseSoftware.migration": null,
      "enterpriseSoftware.pocRequirement": null,
      "equipmentProcurement.model": null,
      "equipmentProcurement.specification": null,
      "equipmentProcurement.quantity": null,
      "equipmentProcurement.delivery": null,
      "equipmentProcurement.installation": null,
      "equipmentProcurement.warranty": null,
    },
    fieldLocks: {},
    needsReviewFields: [],
    createdAt: "2026-07-12T10:00:00.000Z",
    updatedAt: "2026-07-12T10:00:00.000Z",
    ...overrides,
  };
}

function budget(raw: string, amount: number): Budget {
  return {
    raw,
    amountMin: amount,
    amountMax: amount,
    currency: "CNY",
  };
}

function suggestion(
  overrides: Partial<OpportunitySuggestion> = {},
): OpportunitySuggestion {
  return {
    operation: "UPDATE",
    targetOpportunityId: "opp-1",
    fields: { title: "新商机" },
    evidence: { title: ["seg-1"] },
    confidence: "high",
    reason: "客户确认",
    ...overrides,
  };
}

describe("applySuggestion", () => {
  it("creates a complete immutable snapshot and an audited creation event", () => {
    const original: Opportunity[] = [];
    const result = applySuggestion({
      opportunities: original,
      suggestion: suggestion({
        operation: "CREATE",
        targetOpportunityId: null,
        fields: {
          title: "企业 CRM",
          enterpriseSoftware: { userCount: 300 },
        },
        evidence: {
          title: ["seg-1"],
          "enterpriseSoftware.userCount": ["seg-2"],
        },
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(original).toEqual([]);
    expect(result.opportunities).toHaveLength(1);
    expect(result.opportunities[0]).toMatchObject({
      id: "event-1",
      domain: "enterprise_software",
      fields: {
        title: "企业 CRM",
        enterpriseSoftware: { userCount: 300 },
      },
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(result.events).toEqual([
      expect.objectContaining({
        id: "event-2",
        type: "opportunity_created",
        opportunityId: "event-1",
        evidenceSegmentIds: ["seg-1", "seg-2"],
        fieldEvidence: {
          title: ["seg-1"],
          "enterpriseSoftware.userCount": ["seg-2"],
        },
        actor: "ai",
        confidence: "high",
        timestamp: NOW,
      }),
    ]);
    expect(result.rejected).toEqual([]);
  });

  it.each([
    { fields: {}, evidence: {} },
    { fields: {}, evidence: { title: ["seg-unrelated"] } },
    { fields: { enterpriseSoftware: {} }, evidence: {} },
    { fields: { equipmentProcurement: {} }, evidence: {} },
  ])("rejects CREATE without a changed leaf: %#", ({ fields, evidence }) => {
    const result = applySuggestion({
      opportunities: [],
      suggestion: suggestion({
        operation: "CREATE",
        targetOpportunityId: null,
        fields,
        evidence,
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([]);
    expect(result.events).toEqual([]);
    expect(result.rejected[0].reason).toBe("empty_create");
  });

  it("updates budget in place and records old/new values", () => {
    const oldBudget = budget("30 万", 300000);
    const existing = opportunity({ budget: oldBudget });
    const result = applySuggestion({
      opportunities: [existing],
      suggestion: suggestion({
        fields: { budget: budget("50 万", 500000) },
        evidence: { budget: ["seg-9"] },
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toHaveLength(1);
    expect(result.opportunities[0]).not.toBe(existing);
    expect(existing.fields.budget).toEqual(oldBudget);
    expect(result.opportunities[0].fields.budget?.amountMin).toBe(500000);
    expect(result.events[0]).toMatchObject({
      type: "field_updated",
      field: "budget",
      oldValue: oldBudget,
      newValue: budget("50 万", 500000),
      evidenceSegmentIds: ["seg-9"],
      actor: "ai",
      confidence: "high",
      timestamp: NOW,
    });
  });

  it("rejects CREATE atomically when its opportunity ID already exists", () => {
    const existing = opportunity();
    const opportunities = [existing];
    const result = applySuggestion({
      opportunities,
      suggestion: suggestion({
        operation: "CREATE",
        targetOpportunityId: null,
      }),
      actor: "ai",
      now: NOW,
      idFactory: () => "opp-1",
      existingEventIds: [],
    });

    expect(result.opportunities).toBe(opportunities);
    expect(result.events).toEqual([]);
    expect(result.rejected[0].reason).toBe("id_collision");
  });

  it("rejects CREATE atomically when its event ID already exists", () => {
    const opportunities: Opportunity[] = [];
    const result = applySuggestion({
      opportunities,
      suggestion: suggestion({
        operation: "CREATE",
        targetOpportunityId: null,
      }),
      actor: "ai",
      now: NOW,
      idFactory: sequenceIds("opp-new", "event-existing"),
      existingEventIds: ["event-existing"],
    });

    expect(result.opportunities).toBe(opportunities);
    expect(result.events).toEqual([]);
    expect(result.rejected[0].reason).toBe("id_collision");
  });

  it("rejects a multi-field UPDATE when generated event IDs collide", () => {
    const existing = opportunity({ budget: budget("30 万", 300000) });
    const opportunities = [existing];
    const result = applySuggestion({
      opportunities,
      suggestion: suggestion({
        fields: { title: "新标题", budget: budget("50 万", 500000) },
        evidence: { title: ["seg-title"], budget: ["seg-budget"] },
      }),
      actor: "ai",
      now: NOW,
      idFactory: sequenceIds("event-same", "event-same"),
      existingEventIds: [],
    });

    expect(result.opportunities).toBe(opportunities);
    expect(result.events).toEqual([]);
    expect(result.rejected[0].reason).toBe("id_collision");
  });

  it("rejects the whole update when AI tries to overwrite a manual lock", () => {
    const existing = opportunity({}, { fieldLocks: { budget: true } });
    const result = applySuggestion({
      opportunities: [existing],
      suggestion: suggestion({
        fields: { budget: budget("50 万", 500000), title: "不能部分更新" },
        evidence: { budget: ["seg-9"], title: ["seg-10"] },
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([existing]);
    expect(result.events).toEqual([]);
    expect(result.rejected).toEqual([
      {
        field: "budget",
        reason: "manual_lock",
        evidenceSegmentIds: ["seg-9"],
      },
    ]);
  });

  it("marks changed low-confidence critical leaves for review", () => {
    const result = applySuggestion({
      opportunities: [
        opportunity(
          {
            enterpriseSoftware: {
              deploymentMode: null,
              userCount: 100,
              subscriptionTerm: null,
              integrations: null,
              migration: null,
              pocRequirement: null,
            },
          },
          { domain: "enterprise_software" },
        ),
      ],
      suggestion: suggestion({
        fields: {
          budget: budget("50 万", 500000),
          purchaseTiming: "Q4",
          enterpriseSoftware: { userCount: 300 },
        },
        evidence: {
          budget: ["seg-b"],
          purchaseTiming: ["seg-t"],
          "enterpriseSoftware.userCount": ["seg-u"],
        },
        confidence: "low",
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities[0].needsReviewFields).toEqual([
      "budget",
      "purchaseTiming",
      "enterpriseSoftware.userCount",
    ]);
    expect(result.opportunities[0].fieldConfidence).toMatchObject({
      budget: "low",
      purchaseTiming: "low",
      "enterpriseSoftware.userCount": "low",
    });
    expect(result.events.filter((event) => event.type === "review_required")).toHaveLength(3);
  });

  it("clears review after a later high-confidence evidenced update", () => {
    const existing = opportunity(
      { budget: budget("30 万", 300000) },
      { needsReviewFields: ["budget"] },
    );
    const result = applySuggestion({
      opportunities: [existing],
      suggestion: suggestion({
        fields: { budget: budget("50 万", 500000) },
        evidence: { budget: ["seg-9"] },
        confidence: "high",
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities[0].needsReviewFields).toEqual([]);
    expect(result.events.map((event) => event.type)).toEqual([
      "field_updated",
      "review_cleared",
    ]);
  });

  it("keeps review after only a medium-confidence update", () => {
    const result = applySuggestion({
      opportunities: [
        opportunity(
          { budget: budget("30 万", 300000) },
          { needsReviewFields: ["budget"] },
        ),
      ],
      suggestion: suggestion({
        fields: { budget: budget("40 万", 400000) },
        evidence: { budget: ["seg-medium"] },
        confidence: "medium",
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities[0].needsReviewFields).toEqual(["budget"]);
    expect(result.events.map((event) => event.type)).toEqual(["field_updated"]);
  });

  it("returns NOOP without changing references or creating events", () => {
    const existing = opportunity();
    const opportunities = [existing];
    const result = applySuggestion({
      opportunities,
      suggestion: suggestion({
        operation: "NOOP",
        targetOpportunityId: null,
        fields: {},
        evidence: {},
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toBe(opportunities);
    expect(result.opportunities[0]).toBe(existing);
    expect(result.events).toEqual([]);
    expect(result.rejected).toEqual([]);
  });

  it("flags a duplicate without mutating unrelated opportunity fields", () => {
    const existing = opportunity({ owner: "王敏" });
    const result = applySuggestion({
      opportunities: [existing],
      suggestion: suggestion({
        operation: "FLAG_DUPLICATE",
        fields: {},
        evidence: { title: ["seg-dup"] },
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([existing]);
    expect(result.events).toEqual([
      expect.objectContaining({
        type: "duplicate_flagged",
        opportunityId: "opp-1",
        evidenceSegmentIds: ["seg-dup"],
      }),
    ]);
  });

  it("marks lost only with an evidenced lost or cancelled stage", () => {
    const existing = opportunity({ stage: "poc" });
    const accepted = applySuggestion({
      opportunities: [existing],
      suggestion: suggestion({
        operation: "MARK_LOST",
        fields: { stage: "lost" },
        evidence: { stage: ["seg-lost"] },
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });
    const rejected = applySuggestion({
      opportunities: [existing],
      suggestion: suggestion({
        operation: "MARK_LOST",
        fields: { stage: "won" },
        evidence: { stage: ["seg-won"] },
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(accepted.opportunities[0].fields.stage).toBe("lost");
    expect(accepted.events[0]).toMatchObject({
      type: "marked_lost",
      oldValue: "poc",
      newValue: "lost",
      evidenceSegmentIds: ["seg-lost"],
    });
    expect(rejected.opportunities).toEqual([existing]);
    expect(rejected.events).toEqual([]);
    expect(rejected.rejected[0]).toMatchObject({
      field: "stage",
      reason: "invalid_lost_stage",
    });
  });

  it("rejects MARK_LOST carrying fields other than stage", () => {
    const existing = opportunity({ stage: "poc", owner: "王敏" });
    const result = applySuggestion({
      opportunities: [existing],
      suggestion: suggestion({
        operation: "MARK_LOST",
        fields: { stage: "lost", owner: "其他销售" },
        evidence: { stage: ["seg-lost"], owner: ["seg-owner"] },
      }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([existing]);
    expect(result.events).toEqual([]);
    expect(result.rejected[0].reason).toBe("invalid_lost_stage");
  });

  it("rejects a transition whose target does not exist", () => {
    const existing = opportunity();
    const result = applySuggestion({
      opportunities: [existing],
      suggestion: suggestion({ targetOpportunityId: "missing" }),
      actor: "ai",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([existing]);
    expect(result.rejected[0].reason).toBe("target_not_found");
  });
});

describe("applyManualEdit", () => {
  it("preserves other fields, locks every edited leaf, and clears review", () => {
    const existing = opportunity(
      {
        owner: "王敏",
        enterpriseSoftware: {
          deploymentMode: "SaaS",
          userCount: 100,
          subscriptionTerm: "一年",
          integrations: null,
          migration: null,
          pocRequirement: null,
        },
      },
      {
        domain: "enterprise_software",
        needsReviewFields: ["enterpriseSoftware.userCount"],
      },
    );
    const result = applyManualEdit({
      opportunities: [existing],
      opportunityId: "opp-1",
      fields: { enterpriseSoftware: { userCount: 300 } },
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities[0].fields.enterpriseSoftware).toEqual({
      deploymentMode: "SaaS",
      userCount: 300,
      subscriptionTerm: "一年",
      integrations: null,
      migration: null,
      pocRequirement: null,
    });
    expect(result.opportunities[0].fieldLocks).toMatchObject({
      "enterpriseSoftware.userCount": true,
    });
    expect(result.opportunities[0].needsReviewFields).toEqual([]);
    expect(result.events.map((event) => event.type)).toEqual([
      "manual_edit",
      "field_locked",
      "review_cleared",
    ]);
    expect(result.events[0]).toMatchObject({
      field: "enterpriseSoftware.userCount",
      evidenceSegmentIds: [],
      actor: "user",
      confidence: null,
      oldValue: 100,
      newValue: 300,
    });
  });
});

describe("mergeOpportunities", () => {
  it("atomically replaces sources with the explicit merged snapshot", () => {
    const first = opportunity({}, { id: "opp-1" });
    const second = opportunity({ title: "另一商机" }, { id: "opp-2" });
    const untouched = opportunity({ title: "保留商机" }, { id: "opp-3" });
    const merged = opportunity(
      {
        title: "调用者明确合并的商机",
        owner: null,
        productsServices: ["CRM"],
      },
      { id: "opp-merged", createdAt: NOW, updatedAt: NOW },
    );
    const sourceOpportunityIds = ["opp-1", "opp-2"];
    const result = mergeOpportunities({
      opportunities: [first, second, untouched],
      sourceOpportunityIds,
      mergedOpportunity: merged,
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([untouched, merged]);
    expect(result.events).toEqual([
      expect.objectContaining({
        type: "opportunities_merged",
        opportunityId: "opp-merged",
        oldValue: ["opp-1", "opp-2"],
        newValue: "opp-merged",
      }),
    ]);

    merged.fields.title = "调用后篡改";
    merged.fields.productsServices?.push("ERP");
    untouched.fields.title = "调用后篡改保留项";
    sourceOpportunityIds.push("opp-3");

    expect(result.opportunities[0].fields.title).toBe("保留商机");
    expect(result.opportunities[1].fields.title).toBe("调用者明确合并的商机");
    expect(result.opportunities[1].fields.productsServices).toEqual(["CRM"]);
    expect(result.events[0].oldValue).toEqual(["opp-1", "opp-2"]);
  });

  it("rejects invalid sources without partially applying", () => {
    const existing = opportunity();
    const result = mergeOpportunities({
      opportunities: [existing],
      sourceOpportunityIds: ["opp-1", "missing"],
      mergedOpportunity: opportunity({}, { id: "opp-merged" }),
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([existing]);
    expect(result.events).toEqual([]);
    expect(result.rejected[0].reason).toBe("invalid_merge");
  });
});

describe("splitOpportunity", () => {
  it("atomically replaces the source with explicit outputs and allocations", () => {
    const source = opportunity();
    const untouched = opportunity({ title: "保留商机" }, { id: "opp-keep" });
    const outputA = opportunity(
      { title: "软件", productsServices: ["CRM"] },
      { id: "opp-a" },
    );
    const outputB = opportunity({ title: "设备" }, { id: "opp-b" });
    const allocations: Record<string, OpportunityFieldKey[]> = {
      "opp-a": ["title", "budget"],
      "opp-b": ["equipmentProcurement.quantity"],
    };
    const result = splitOpportunity({
      opportunities: [source, untouched],
      sourceOpportunityId: "opp-1",
      splitOpportunities: [outputA, outputB],
      fieldAllocations: allocations,
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([untouched, outputA, outputB]);
    expect(result.events).toEqual([
      expect.objectContaining({
        type: "opportunity_split",
        opportunityId: "opp-1",
        oldValue: "opp-1",
        newValue: {
          opportunityIds: ["opp-a", "opp-b"],
          fieldAllocations: allocations,
        },
      }),
    ]);

    outputA.fields.title = "调用后篡改";
    outputA.fields.productsServices?.push("ERP");
    untouched.fields.title = "调用后篡改保留项";
    allocations["opp-a"].push("owner");

    expect(result.opportunities[0].fields.title).toBe("保留商机");
    expect(result.opportunities[1].fields.title).toBe("软件");
    expect(result.opportunities[1].fields.productsServices).toEqual(["CRM"]);
    expect(result.events[0].newValue).toEqual({
      opportunityIds: ["opp-a", "opp-b"],
      fieldAllocations: {
        "opp-a": ["title", "budget"],
        "opp-b": ["equipmentProcurement.quantity"],
      },
    });
  });

  it("rejects incomplete allocations without partially applying", () => {
    const source = opportunity();
    const result = splitOpportunity({
      opportunities: [source],
      sourceOpportunityId: "opp-1",
      splitOpportunities: [
        opportunity({}, { id: "opp-a" }),
        opportunity({}, { id: "opp-b" }),
      ],
      fieldAllocations: { "opp-a": ["title"] },
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([source]);
    expect(result.events).toEqual([]);
    expect(result.rejected[0].reason).toBe("invalid_split");
  });

  it.each([
    {
      name: "an empty output allocation",
      fieldAllocations: { "opp-a": [], "opp-b": ["title"] },
    },
    {
      name: "a field allocated to multiple outputs",
      fieldAllocations: { "opp-a": ["title"], "opp-b": ["title"] },
    },
    {
      name: "an invalid field path",
      fieldAllocations: { "opp-a": ["notAField"], "opp-b": ["title"] },
    },
  ])("rejects $name atomically", ({ fieldAllocations }) => {
    const source = opportunity();
    const opportunities = [source];
    const result = splitOpportunity({
      opportunities,
      sourceOpportunityId: "opp-1",
      splitOpportunities: [
        opportunity({}, { id: "opp-a" }),
        opportunity({}, { id: "opp-b" }),
      ],
      fieldAllocations:
        fieldAllocations as Record<string, OpportunityFieldKey[]>,
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toBe(opportunities);
    expect(result.events).toEqual([]);
    expect(result.rejected[0].reason).toBe("invalid_split");
  });
});

describe("undoAiCreate and evidence suppression", () => {
  const creationEvent: OpportunityEvent = {
    id: "event-create",
    opportunityId: "opp-ai",
    type: "opportunity_created",
    evidenceSegmentIds: ["seg-1", "seg-2"],
    actor: "ai",
    confidence: "high",
    timestamp: "2026-07-12T10:00:00.000Z",
  };

  it("undoes only an AI-created opportunity and returns suppression IDs", () => {
    const aiOpportunity = opportunity({}, { id: "opp-ai" });
    const result = undoAiCreate({
      opportunities: [aiOpportunity],
      opportunityId: "opp-ai",
      eventHistory: [creationEvent],
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([]);
    expect(result.suppressedEvidenceSegmentIds).toEqual(["seg-1", "seg-2"]);
    expect(result.events).toEqual([
      expect.objectContaining({
        type: "ai_create_undone",
        opportunityId: "opp-ai",
        evidenceSegmentIds: ["seg-1", "seg-2"],
      }),
    ]);
  });

  it("suppresses all AI evidence recorded before undo, including later updates", () => {
    const aiOpportunity = opportunity({}, { id: "opp-ai" });
    const updateEvent: OpportunityEvent = {
      id: "event-update",
      opportunityId: "opp-ai",
      type: "field_updated",
      field: "budget",
      evidenceSegmentIds: ["seg-3"],
      actor: "ai",
      confidence: "high",
      timestamp: "2026-07-12T10:01:00.000Z",
    };
    const result = undoAiCreate({
      opportunities: [aiOpportunity],
      opportunityId: "opp-ai",
      eventHistory: [creationEvent, updateEvent],
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.suppressedEvidenceSegmentIds).toEqual(["seg-1", "seg-2", "seg-3"]);
    expect(result.events[0]?.evidenceSegmentIds).toEqual(["seg-1", "seg-2", "seg-3"]);
  });

  it("rejects undo without a matching AI creation event", () => {
    const existing = opportunity({}, { id: "opp-ai" });
    const result = undoAiCreate({
      opportunities: [existing],
      opportunityId: "opp-ai",
      eventHistory: [{ ...creationEvent, actor: "user" }],
      actor: "user",
      now: NOW,
      idFactory: ids(),
    });

    expect(result.opportunities).toEqual([existing]);
    expect(result.rejected[0].reason).toBe("not_ai_created");
  });

  it("blocks recreation only when all creation evidence is suppressed", () => {
    const base = {
      opportunities: [] as Opportunity[],
      actor: "ai" as const,
      now: NOW,
      idFactory: ids(),
    };
    const blocked = applySuggestion({
      ...base,
      suggestion: suggestion({
        operation: "CREATE",
        targetOpportunityId: null,
        fields: { title: "被撤销的商机" },
        evidence: { title: ["seg-1", "seg-2"] },
      }),
      suppressedEvidenceSegmentIds: ["seg-1", "seg-2", "other"],
    });
    const allowed = applySuggestion({
      ...base,
      idFactory: ids(),
      suggestion: suggestion({
        operation: "CREATE",
        targetOpportunityId: null,
        fields: { title: "有新证据的商机" },
        evidence: { title: ["seg-1", "seg-new"] },
      }),
      suppressedEvidenceSegmentIds: ["seg-1", "seg-2"],
    });

    expect(blocked.opportunities).toEqual([]);
    expect(blocked.rejected[0].reason).toBe("suppressed_evidence");
    expect(allowed.opportunities).toHaveLength(1);
  });
});
