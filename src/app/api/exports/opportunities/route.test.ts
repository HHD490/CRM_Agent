import { describe, expect, it, vi } from "vitest";

import { applySuggestion } from "@/lib/domain/state-manager";
import type { Opportunity, TranscriptSegment } from "@/lib/domain/types";
import { createRepositories } from "@/server/db/repositories";
import { createRuntime, withRuntime } from "@/server/services/runtime";
import { createTestDatabase } from "@/test/support/test-database";

import { POST as splitOpportunity } from "../../opportunities/[opportunityId]/split/route";
import { GET } from "./route";

const now = "2026-07-13T10:00:00.000Z";

function opportunity(fieldOverrides: Partial<Opportunity["fields"]> = {}): Opportunity {
  return {
    id: "opp-export",
    domain: "enterprise_software",
    fields: {
      title: "华东, \"CRM\"\n升级",
      customerCompany: "示例科技",
      contactPerson: null,
      needSummary: "客户需要升级",
      productsServices: ["CRM, 企业版", "数据迁移"],
      budget: { raw: "50 万", amountMin: 500_000, amountMax: null, currency: "CNY" },
      purchaseTiming: "10 月",
      stage: "needs_confirmed",
      purchaseIntent: "high",
      decisionMakers: ["王总"],
      nextActions: ["演示", "技术评审"],
      owner: "销售甲",
      enterpriseSoftware: {
        deploymentMode: "私有云",
        userCount: 200,
        subscriptionTerm: null,
        integrations: ["ERP"],
        migration: "需要",
        pocRequirement: null,
      },
      equipmentProcurement: null,
      ...fieldOverrides,
    },
    fieldConfidence: {
      title: "high", customerCompany: "high", contactPerson: null, needSummary: "high",
      productsServices: "high", budget: "high", purchaseTiming: "high", stage: "high",
      purchaseIntent: "high", decisionMakers: "high", nextActions: "high", owner: "high",
      "enterpriseSoftware.deploymentMode": "high", "enterpriseSoftware.userCount": "high",
      "enterpriseSoftware.subscriptionTerm": null, "enterpriseSoftware.integrations": "high",
      "enterpriseSoftware.migration": "high", "enterpriseSoftware.pocRequirement": null,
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

function seededRuntime(
  fieldOverrides: Partial<Opportunity["fields"]> = {},
  segmentText = "预算是 50 万",
  ids: string[] = [],
) {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create({
    id: "session-export", sourceType: "replay", title: "黄金演示", domain: "enterprise_software",
    domainMode: "auto", status: "ended", speakerMap: { speaker_1: "customer" }, rollingSummary: "",
    reconciliationRequired: false, audioPath: null, createdAt: now, endedAt: now,
  });
  const segment: TranscriptSegment = {
    id: "segment-budget", sessionId: "session-export", speaker: "speaker_1", role: "unknown",
    startMs: 1000, endMs: 2000, text: segmentText, isFinal: true, confidence: "high",
  };
  repositories.segments.insert(segment);
  repositories.saveTransition("session-export", {
    opportunities: [opportunity(fieldOverrides)],
    events: [{
      id: "event-create", opportunityId: "opp-export", type: "opportunity_created",
      evidenceSegmentIds: ["segment-budget"], actor: "ai", confidence: "high", timestamp: now,
    }],
    rejected: [], suppressedEvidenceSegmentIds: [],
  });
  return createRuntime({
    repositories, analyzer: { analyze: vi.fn() }, now: () => now,
    idFactory: () => ids.shift() ?? crypto.randomUUID(),
  });
}

describe("opportunity export", () => {
  it("exports canonical nested amount, source evidence, history, confidence, locks and domain values as JSON", async () => {
    const response = await withRuntime(seededRuntime(), () =>
      GET(new Request("http://test/api/exports/opportunities?format=json")));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-disposition")).toContain("opportunities.json");
    const body = await response.json();
    expect(body[0]).toMatchObject({
      id: "opp-export",
      budget: { raw: "50 万", amountMin: 500_000, amountMax: null, currency: "CNY" },
      enterpriseSoftware: { userCount: 200 },
      source: { sessionId: "session-export", title: "黄金演示" },
      evidence: { all: [{ id: "segment-budget", role: "customer", text: "预算是 50 万" }] },
      history: [{ id: "event-create", type: "opportunity_created" }],
      fieldConfidence: expect.any(Object),
      fieldLocks: {},
    });
  });

  it("emits RFC4180 CSV with flattened common fields, semicolon arrays, and download headers", async () => {
    const response = await withRuntime(seededRuntime(), () =>
      GET(new Request("http://test/api/exports/opportunities?format=csv")));
    const csv = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toContain("opportunities.csv");
    expect(csv).toContain('"华东, ""CRM""\n升级"');
    expect(csv).toContain('"CRM, 企业版;数据迁移"');
    expect(csv).toContain("演示;技术评审");
    expect(csv).toContain("\r\n");
  });

  it("neutralizes spreadsheet formulas in canonical and transcript values before RFC4180 escaping", async () => {
    const runtime = seededRuntime({
      title: "=SUM(1,2)",
      customerCompany: "  +cmd",
      needSummary: "\t@payload",
      productsServices: ["-danger", "safe"],
      purchaseTiming: "\r=NOW()",
    }, " @evidence()");
    const response = await withRuntime(runtime, () =>
      GET(new Request("http://test/api/exports/opportunities?format=csv")));
    const csv = await response.text();

    expect(csv).toContain('"\'=SUM(1,2)"');
    expect(csv).toContain("'  +cmd");
    expect(csv).toContain("'\t@payload");
    expect(csv).toContain("'-danger;safe");
    expect(csv).toContain("'\r=NOW()");
    expect(csv).toContain("' @evidence()");
  });

  it("exports only current direct field evidence after a field and evidence split", async () => {
    const runtime = seededRuntime({}, "预算是 50 万", ["opp-export-split", "event-export-split"]);
    runtime.repositories.saveTransition("session-export", {
      opportunities: runtime.repositories.opportunities.listBySession("session-export"),
      events: [
        {
          id: "field-export-budget", opportunityId: "opp-export", type: "field_updated", field: "budget",
          evidenceSegmentIds: ["segment-budget"], actor: "ai", confidence: "high", timestamp: now,
        },
        {
          id: "field-export-need", opportunityId: "opp-export", type: "field_updated", field: "needSummary",
          evidenceSegmentIds: ["segment-budget"], actor: "ai", confidence: "high", timestamp: now,
        },
      ],
      rejected: [], suppressedEvidenceSegmentIds: [],
    });
    const splitResponse = await withRuntime(runtime, () => splitOpportunity(
      new Request("http://test/api/opportunities/opp-export/split", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "独立预算项目", fields: ["budget"], evidenceSegmentIds: ["segment-budget"],
        }),
      }),
      { params: Promise.resolve({ opportunityId: "opp-export" }) },
    ));
    expect(splitResponse.status).toBe(200);

    const response = await withRuntime(runtime, () =>
      GET(new Request("http://test/api/exports/opportunities?format=json")));
    const body = await response.json();
    const retained = body.find((item: { id: string }) => item.id === "opp-export");
    const created = body.find((item: { id: string }) => item.id === "opp-export-split");
    expect(created.evidence.byField.budget.map((segment: { id: string }) => segment.id)).toEqual([
      "segment-budget",
    ]);
    expect(created.evidence.byField.needSummary).toBeUndefined();
    expect(retained.evidence.byField.budget).toBeUndefined();
    expect(retained.evidence.byField.needSummary).toBeUndefined();
  });

  it("replaces stale stage evidence with current marked-lost evidence", async () => {
    const runtime = seededRuntime({}, "客户原先处于需求确认阶段");
    runtime.repositories.segments.insert({
      id: "segment-lost", sessionId: "session-export", speaker: "speaker_1", role: "unknown",
      startMs: 3000, endMs: 4000, text: "客户明确表示项目不再推进", isFinal: true, confidence: "high",
    });
    runtime.repositories.saveTransition("session-export", {
      opportunities: runtime.repositories.opportunities.listBySession("session-export"),
      events: [{
        id: "field-stage-old", opportunityId: "opp-export", type: "field_updated", field: "stage",
        evidenceSegmentIds: ["segment-budget"], actor: "ai", confidence: "high",
        timestamp: "2026-07-13T09:00:00.000Z",
      }],
      rejected: [], suppressedEvidenceSegmentIds: [],
    });
    const lost = applySuggestion({
      opportunities: runtime.repositories.opportunities.listBySession("session-export"),
      suggestion: {
        operation: "MARK_LOST", targetOpportunityId: "opp-export", fields: { stage: "lost" },
        evidence: { stage: ["segment-lost"] }, confidence: "high", reason: "客户取消项目",
      },
      actor: "ai", now, idFactory: () => "event-marked-lost",
    });
    runtime.repositories.saveTransition("session-export", lost);

    const response = await withRuntime(runtime, () =>
      GET(new Request("http://test/api/exports/opportunities?format=json")));
    const [item] = await response.json();
    expect(item.stage).toBe("lost");
    expect(item.evidence.byField.stage.map((segment: { id: string }) => segment.id)).toEqual([
      "segment-lost",
    ]);
  });

  it("returns an empty export and rejects unknown formats with the common error shape", async () => {
    const runtime = createRuntime({
      repositories: createRepositories(createTestDatabase()), analyzer: { analyze: vi.fn() },
      now: () => now, idFactory: crypto.randomUUID,
    });
    const empty = await withRuntime(runtime, () =>
      GET(new Request("http://test/api/exports/opportunities?format=json")));
    expect(await empty.json()).toEqual([]);

    const invalid = await withRuntime(runtime, () =>
      GET(new Request("http://test/api/exports/opportunities?format=xlsx")));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({
      error: { code: "validation_error", message: expect.any(String), retryable: false },
    });
  });
});
