import { describe, expect, it, vi } from "vitest";

import { applySuggestion } from "@/lib/domain/state-manager";
import type { Opportunity, TranscriptSegment } from "@/lib/domain/types";
import { createRepositories } from "@/server/db/repositories";
import { createRuntime, withRuntime } from "@/server/services/runtime";
import { buildOpportunityLibraryItems } from "@/server/services/opportunity-library";
import { createTestDatabase } from "@/test/support/test-database";

import { POST as mergeOpportunity } from "./[opportunityId]/merge/route";
import { POST as splitOpportunityRoute } from "./[opportunityId]/split/route";
import { PATCH as patchOpportunity } from "./[opportunityId]/route";

const now = "2026-07-13T10:00:00.000Z";

function opportunity(id: string, title: string): Opportunity {
  return {
    id,
    domain: "enterprise_software",
    fields: {
      title,
      customerCompany: "示例科技",
      contactPerson: null,
      needSummary: `${title}的需求`,
      productsServices: [title.includes("迁移") ? "数据迁移" : "CRM"],
      budget: { raw: title.includes("迁移") ? "20 万" : "50 万", amountMin: title.includes("迁移") ? 200_000 : 500_000, amountMax: null, currency: "CNY" },
      purchaseTiming: "10 月",
      stage: "needs_confirmed",
      purchaseIntent: "high",
      decisionMakers: null,
      nextActions: ["安排演示"],
      owner: null,
      enterpriseSoftware: {
        deploymentMode: null, userCount: 200, subscriptionTerm: null,
        integrations: null, migration: null, pocRequirement: null,
      },
      equipmentProcurement: null,
    },
    fieldConfidence: {
      title: "high", customerCompany: "high", contactPerson: null, needSummary: "high",
      productsServices: "high", budget: "high", purchaseTiming: "high", stage: "high",
      purchaseIntent: "high", decisionMakers: null, nextActions: "high", owner: null,
      "enterpriseSoftware.deploymentMode": null, "enterpriseSoftware.userCount": "high",
      "enterpriseSoftware.subscriptionTerm": null, "enterpriseSoftware.integrations": null,
      "enterpriseSoftware.migration": null, "enterpriseSoftware.pocRequirement": null,
      "equipmentProcurement.model": null, "equipmentProcurement.specification": null,
      "equipmentProcurement.quantity": null, "equipmentProcurement.delivery": null,
      "equipmentProcurement.installation": null, "equipmentProcurement.warranty": null,
    },
    fieldLocks: {},
    needsReviewFields: [],
    createdAt: now,
    updatedAt: now,
  };
}

function request(path: string, body: unknown): Request {
  return new Request(`http://test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function params(opportunityId: string) {
  return { params: Promise.resolve({ opportunityId }) };
}

function seed(ids: string[] = []) {
  const repositories = createRepositories(createTestDatabase());
  for (const sessionId of ["session-a", "session-b"]) {
    repositories.sessions.create({
      id: sessionId, sourceType: "replay", title: sessionId, domain: "enterprise_software",
      domainMode: "auto", status: "ended", speakerMap: { customer: "customer" }, rollingSummary: "",
      reconciliationRequired: false, audioPath: null, createdAt: now, endedAt: now,
    });
  }
  for (const segment of [
    { id: "seg-a", sessionId: "session-a", text: "CRM 预算 50 万" },
    { id: "seg-b", sessionId: "session-a", text: "另有数据迁移预算 20 万" },
    { id: "seg-cross", sessionId: "session-b", text: "另一会话证据" },
  ]) {
    repositories.segments.insert({
      ...segment, speaker: "customer", role: "unknown", startMs: 0, endMs: 1000,
      isFinal: true, confidence: "high",
    } satisfies TranscriptSegment);
  }
  repositories.saveTransition("session-a", {
    opportunities: [opportunity("opp-a", "CRM 项目"), opportunity("opp-b", "迁移项目")],
    events: [
      { id: "create-a", opportunityId: "opp-a", type: "opportunity_created", evidenceSegmentIds: ["seg-a"], fieldEvidence: { title: ["seg-a"] }, actor: "ai", confidence: "high", timestamp: now },
      { id: "create-b", opportunityId: "opp-b", type: "opportunity_created", evidenceSegmentIds: ["seg-b"], actor: "ai", confidence: "high", timestamp: now },
    ],
    rejected: [], suppressedEvidenceSegmentIds: [],
  });
  repositories.saveTransition("session-b", {
    opportunities: [opportunity("opp-cross", "跨会话项目")],
    events: [{ id: "create-cross", opportunityId: "opp-cross", type: "opportunity_created", evidenceSegmentIds: ["seg-cross"], actor: "ai", confidence: "high", timestamp: now }],
    rejected: [], suppressedEvidenceSegmentIds: [],
  });
  const runtime = createRuntime({
    repositories,
    analyzer: { analyze: vi.fn() },
    now: () => now,
    idFactory: () => ids.shift() ?? crypto.randomUUID(),
  });
  return { repositories, runtime };
}

describe.sequential("opportunity correction routes", () => {
  it("uses only explicit creation field evidence in library byField", () => {
    const { runtime } = seed();
    const item = buildOpportunityLibraryItems(runtime).find(({ id }) => id === "opp-a");

    expect(item?.evidence.byField.title?.map(({ id }) => id)).toEqual(["seg-a"]);
    expect(item?.evidence.byField.budget).toBeUndefined();
    expect(item?.evidence.byField.needSummary).toBeUndefined();
  });

  it("merges only same-session active IDs and exposes both histories and evidence through the merged projection", async () => {
    const { repositories, runtime } = seed(["opp-merged", "event-merge"]);
    const response = await withRuntime(runtime, () => mergeOpportunity(
      request("/api/opportunities/opp-a/merge", { sourceOpportunityId: "opp-b" }),
      params("opp-a"),
    ));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.opportunity).toMatchObject({ id: "opp-merged", sessionId: "session-a" });
    expect(body.opportunity.history.map((event: { id: string }) => event.id)).toEqual([
      "create-a", "create-b", "event-merge",
    ]);
    expect(body.opportunity.evidence.all.map((segment: { id: string }) => segment.id)).toEqual([
      "seg-a", "seg-b",
    ]);
    expect(repositories.opportunities.listBySession("session-a").map(({ id }) => id)).toEqual(["opp-merged"]);

    const cross = await withRuntime(runtime, () => mergeOpportunity(
      request("/api/opportunities/opp-merged/merge", { sourceOpportunityId: "opp-cross" }),
      params("opp-merged"),
    ));
    expect(cross.status).toBe(409);
    expect(await cross.json()).toEqual({
      error: { code: "cross_session_operation", message: expect.any(String), retryable: false },
    });
  });

  it("rejects stale merge IDs with the common API shape", async () => {
    const { runtime } = seed();
    const response = await withRuntime(runtime, () => mergeOpportunity(
      request("/api/opportunities/opp-a/merge", { sourceOpportunityId: "missing" }),
      params("opp-a"),
    ));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "not_found", message: expect.any(String), retryable: false },
    });
  });

  it("transfers both sources' current direct evidence through merge so the merged result can be split again", async () => {
    const { runtime } = seed([
      "opp-merged-chain", "event-merge-chain", "opp-split-chain", "event-split-chain",
    ]);
    const mergedResponse = await withRuntime(runtime, () => mergeOpportunity(
      request("/api/opportunities/opp-a/merge", { sourceOpportunityId: "opp-b" }),
      params("opp-a"),
    ));
    expect(mergedResponse.status).toBe(200);
    const mergedBody = await mergedResponse.json();
    expect(mergedBody.opportunity.evidence.direct.map((segment: { id: string }) => segment.id)).toEqual([
      "seg-a", "seg-b",
    ]);

    const splitResponse = await withRuntime(runtime, () => splitOpportunityRoute(
      request("/api/opportunities/opp-merged-chain/split", {
        title: "重新拆出的 CRM 项目",
        fields: ["budget"],
        evidenceSegmentIds: ["seg-a"],
      }),
      params("opp-merged-chain"),
    ));
    expect(splitResponse.status).toBe(200);
    const splitBody = await splitResponse.json();
    const retained = splitBody.opportunities.find((item: { id: string }) => item.id === "opp-merged-chain");
    const created = splitBody.opportunities.find((item: { id: string }) => item.id === "opp-split-chain");
    expect(retained.evidence.direct.map((segment: { id: string }) => segment.id)).toEqual(["seg-b"]);
    expect(created.evidence.direct.map((segment: { id: string }) => segment.id)).toEqual(["seg-a"]);
  });

  it("splits selected canonical fields with selected same-session evidence and rejects empty, cross-session, or stale input", async () => {
    const { repositories, runtime } = seed(["opp-split", "event-split"]);
    repositories.saveTransition("session-a", {
      opportunities: repositories.opportunities.listBySession("session-a"),
      events: [
        {
          id: "field-budget-a", opportunityId: "opp-a", type: "field_updated", field: "budget",
          evidenceSegmentIds: ["seg-a"], actor: "ai", confidence: "high", timestamp: now,
        },
        {
          id: "field-need-a", opportunityId: "opp-a", type: "field_updated", field: "needSummary",
          evidenceSegmentIds: ["seg-a"], actor: "ai", confidence: "high", timestamp: now,
        },
      ],
      rejected: [], suppressedEvidenceSegmentIds: [],
    });
    const response = await withRuntime(runtime, () => splitOpportunityRoute(
      request("/api/opportunities/opp-a/split", {
        title: "独立 CRM 许可项目",
        fields: ["productsServices", "budget"],
        evidenceSegmentIds: ["seg-a"],
      }),
      params("opp-a"),
    ));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.opportunities).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "opp-a" }),
      expect.objectContaining({ id: "opp-split", fields: expect.objectContaining({ title: "独立 CRM 许可项目", productsServices: ["CRM"] }) }),
    ]));
    expect(repositories.events.listByOpportunity("opp-a").find(({ type }) => type === "opportunity_split")).toMatchObject({
      type: "opportunity_split",
      evidenceSegmentIds: [],
      newValue: expect.objectContaining({
        evidenceAssignments: { "opp-a": [], "opp-split": ["seg-a"] },
      }),
    });
    const createdProjection = body.opportunities.find((item: { id: string }) => item.id === "opp-split");
    const retainedProjection = body.opportunities.find((item: { id: string }) => item.id === "opp-a");
    expect(createdProjection.evidence.direct.map((segment: { id: string }) => segment.id)).toEqual(["seg-a"]);
    expect(createdProjection.evidence.inherited).toEqual([]);
    expect(retainedProjection.evidence.direct).toEqual([]);
    expect(retainedProjection.evidence.inherited.map((segment: { id: string }) => segment.id)).toEqual(["seg-a"]);
    expect(createdProjection.evidence.byField.budget.map((segment: { id: string }) => segment.id)).toEqual(["seg-a"]);
    expect(createdProjection.evidence.byField.needSummary).toBeUndefined();
    expect(retainedProjection.evidence.byField.budget).toBeUndefined();
    expect(retainedProjection.evidence.byField.needSummary).toBeUndefined();

    for (const [bodyValue, status, code] of [
      [{ title: "空字段", fields: [], evidenceSegmentIds: ["seg-a"] }, 400, "validation_error"],
      [{ title: "空证据", fields: ["budget"], evidenceSegmentIds: [] }, 400, "validation_error"],
      [{ title: "跨会话", fields: ["budget"], evidenceSegmentIds: ["seg-cross"] }, 409, "cross_session_operation"],
      [{ title: "失效证据", fields: ["budget"], evidenceSegmentIds: ["missing-segment"] }, 404, "not_found"],
    ] as const) {
      const rejected = await withRuntime(runtime, () => splitOpportunityRoute(
        request("/api/opportunities/opp-a/split", bodyValue), params("opp-a"),
      ));
      expect(rejected.status).toBe(status);
      expect(await rejected.json()).toMatchObject({ error: { code } });
    }

    const staleOpportunity = await withRuntime(runtime, () => splitOpportunityRoute(
      request("/api/opportunities/missing/split", {
        title: "失效商机", fields: ["budget"], evidenceSegmentIds: ["seg-a"],
      }),
      params("missing"),
    ));
    expect(staleOpportunity.status).toBe(404);
    expect(await staleOpportunity.json()).toMatchObject({ error: { code: "not_found" } });
  });

  it("rejects split fields that contain only whitespace, empty arrays, or empty object leaves", async () => {
    const { repositories, runtime } = seed(["must-not-create", "must-not-event"]);
    const empty = opportunity("opp-empty", "空壳商机");
    empty.fields.needSummary = "   ";
    empty.fields.productsServices = [];
    empty.fields.enterpriseSoftware = {
      deploymentMode: null, userCount: null, subscriptionTerm: null,
      integrations: [], migration: null, pocRequirement: null,
    };
    repositories.saveTransition("session-a", {
      opportunities: [...repositories.opportunities.listBySession("session-a"), empty],
      events: [{ id: "create-empty", opportunityId: "opp-empty", type: "opportunity_created", evidenceSegmentIds: ["seg-a"], actor: "ai", confidence: "high", timestamp: now }],
      rejected: [], suppressedEvidenceSegmentIds: [],
    });

    const response = await withRuntime(runtime, () => splitOpportunityRoute(
      request("/api/opportunities/opp-empty/split", {
        title: "不应创建", fields: ["needSummary", "productsServices", "enterpriseSoftware.integrations"],
        evidenceSegmentIds: ["seg-a"],
      }),
      params("opp-empty"),
    ));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "opportunity_conflict" } });
    expect(repositories.opportunities.get("must-not-create")).toBeNull();
  });

  it("keeps manual locks effective against later AI evidence", async () => {
    const { repositories, runtime } = seed(["manual-event", "lock-event"]);
    const response = await withRuntime(runtime, () => patchOpportunity(
      new Request("http://test/api/opportunities/opp-a", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ budget: { raw: "60 万", amountMin: 600_000, amountMax: null, currency: "CNY" } }),
      }),
      params("opp-a"),
    ));
    expect(response.status).toBe(200);
    const locked = repositories.opportunities.get("opp-a")!;
    const ai = applySuggestion({
      opportunities: [locked],
      suggestion: {
        operation: "UPDATE", targetOpportunityId: "opp-a",
        fields: { budget: { raw: "70 万", amountMin: 700_000, amountMax: null, currency: "CNY" } },
        evidence: { budget: ["seg-a"] }, confidence: "high", reason: "客户再次修改",
      },
      actor: "ai", now, idFactory: crypto.randomUUID,
    });
    expect(ai.rejected).toEqual([{ field: "budget", reason: "manual_lock", evidenceSegmentIds: ["seg-a"] }]);
    expect(ai.opportunities[0]?.fields.budget?.raw).toBe("60 万");
  });

  it.each([
    { enterpriseSoftware: { userCount: -1 } },
    { equipmentProcurement: { quantity: -1 } },
    { budget: { raw: "-1", amountMin: -1, amountMax: null, currency: "CNY" } },
    { budget: { raw: "20-10", amountMin: 20, amountMax: 10, currency: "CNY" } },
  ])("rejects invalid manual numeric edits: %#", async (body) => {
    const { runtime } = seed();
    const response = await withRuntime(runtime, () => patchOpportunity(
      new Request("http://test/api/opportunities/opp-a", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      params("opp-a"),
    ));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "validation_error" } });
  });
});
