import { describe, expect, it, vi } from "vitest";

import type { Opportunity } from "@/lib/domain/types";
import { createRepositories } from "@/server/db/repositories";
import { createRuntime, withRuntime } from "@/server/services/runtime";
import { createTestDatabase } from "@/test/support/test-database";

import { POST } from "./route";

const now = "2026-07-13T10:00:00.000Z";

function seededRuntime(ids: string[] = []) {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create({
    id: "session-sync", sourceType: "replay", title: "演示", domain: "general",
    domainMode: "auto", status: "ended", speakerMap: {}, rollingSummary: "",
    reconciliationRequired: false, audioPath: null, createdAt: now, endedAt: now,
  });
  const opportunity: Opportunity = {
    id: "opp-sync", domain: "general",
    fields: {
      title: "CRM 项目", customerCompany: "示例科技", contactPerson: null,
      needSummary: "升级", productsServices: ["CRM"], budget: null, purchaseTiming: null,
      stage: "needs_confirmed", purchaseIntent: "high", decisionMakers: null,
      nextActions: null, owner: null, enterpriseSoftware: null, equipmentProcurement: null,
    },
    fieldConfidence: {
      title: "high", customerCompany: "high", contactPerson: null, needSummary: "high",
      productsServices: "high", budget: null, purchaseTiming: null, stage: "high",
      purchaseIntent: "high", decisionMakers: null, nextActions: null, owner: null,
      "enterpriseSoftware.deploymentMode": null, "enterpriseSoftware.userCount": null,
      "enterpriseSoftware.subscriptionTerm": null, "enterpriseSoftware.integrations": null,
      "enterpriseSoftware.migration": null, "enterpriseSoftware.pocRequirement": null,
      "equipmentProcurement.model": null, "equipmentProcurement.specification": null,
      "equipmentProcurement.quantity": null, "equipmentProcurement.delivery": null,
      "equipmentProcurement.installation": null, "equipmentProcurement.warranty": null,
    },
    fieldLocks: {}, needsReviewFields: [], createdAt: now, updatedAt: now,
  };
  repositories.saveTransition("session-sync", {
    opportunities: [opportunity],
    events: [{ id: "create-sync", opportunityId: "opp-sync", type: "opportunity_created", evidenceSegmentIds: [], actor: "ai", confidence: "high", timestamp: now }],
    rejected: [], suppressedEvidenceSegmentIds: [],
  });
  return createRuntime({
    repositories, analyzer: { analyze: vi.fn() }, now: () => now,
    idFactory: () => ids.shift() ?? crypto.randomUUID(),
  });
}

function request(body: unknown): Request {
  return new Request("http://test/api/sync", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

describe.sequential("simulated CRM sync route", () => {
  it("persists one stable local result, never calls an external endpoint, and always labels the simulation", async () => {
    const runtime = seededRuntime(["sync-event"]);
    const externalFetch = vi.spyOn(globalThis, "fetch");
    const first = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    const firstBody = await first.json();
    expect(first.status).toBe(200);
    expect(firstBody).toMatchObject({
      label: "模拟 CRM 同步",
      status: "synced",
      externalId: expect.stringMatching(/^CRM-OPP-\d{5}$/),
      syncedAt: now,
    });
    const repeated = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(await repeated.json()).toEqual(firstBody);
    expect(runtime.repositories.sync.listByOpportunity("opp-sync")).toHaveLength(1);
    expect(externalFetch).not.toHaveBeenCalled();
  });

  it("persists a local failure and allows a deterministic retry", async () => {
    const runtime = seededRuntime(["failure-event", "retry-event"]);
    const failed = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync", simulateFailure: true })));
    expect(await failed.json()).toMatchObject({
      label: "模拟 CRM 同步", status: "failed", externalId: null,
      error: "模拟 CRM 同步失败，可安全重试",
    });
    const retried = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(await retried.json()).toMatchObject({
      label: "模拟 CRM 同步", status: "synced", externalId: expect.stringMatching(/^CRM-OPP-\d{5}$/),
    });
    expect(runtime.repositories.sync.listByOpportunity("opp-sync")).toHaveLength(1);
  });

  it("rolls back the sync record when its audit event conflicts, then retries atomically", async () => {
    const runtime = seededRuntime(["create-sync"]);
    const failed = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(failed.status).toBe(500);
    expect(runtime.repositories.sync.listByOpportunity("opp-sync")).toEqual([]);
    expect(runtime.repositories.events.listByOpportunity("opp-sync").map(({ type }) => type)).toEqual([
      "opportunity_created",
    ]);

    const retried = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(retried.status).toBe(200);
    expect(runtime.repositories.sync.listByOpportunity("opp-sync")).toHaveLength(1);
    const persistedTypes = runtime.repositories.events.listByOpportunity("opp-sync").map(({ type }) => type);
    expect(persistedTypes).toHaveLength(2);
    expect(persistedTypes).toEqual(expect.arrayContaining([
      "opportunity_created", "sync_status_changed",
    ]));
  });

  it("repairs a pre-existing synced record that has no audit history instead of returning early", async () => {
    const runtime = seededRuntime(["repair-event"]);
    runtime.repositories.sync.upsert({
      id: "mock-crm:opp-sync", opportunityId: "opp-sync", target: "模拟 CRM 同步",
      status: "synced", externalId: "CRM-OPP-10021", error: null, syncedAt: now,
    });

    const response = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(response.status).toBe(200);
    expect(runtime.repositories.events.listByOpportunity("opp-sync")).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "sync_status_changed", id: "repair-event" }),
    ]));
  });

  it("repairs the current record when only an older success audit has the same external ID", async () => {
    const runtime = seededRuntime(["old-success-event", "repair-current-event"]);
    const first = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(first.status).toBe(200);
    const prior = runtime.repositories.sync.get("mock-crm:opp-sync")!;
    const currentSyncedAt = "2026-07-13T11:00:00.000Z";
    runtime.repositories.sync.upsert({ ...prior, syncedAt: currentSyncedAt });

    const repaired = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(repaired.status).toBe(200);
    const syncEvents = runtime.repositories.events.listByOpportunity("opp-sync")
      .filter(({ type }) => type === "sync_status_changed");
    expect(syncEvents).toHaveLength(2);
    expect(syncEvents.at(-1)).toMatchObject({
      id: "repair-current-event",
      newValue: {
        recordId: "mock-crm:opp-sync",
        opportunityId: "opp-sync",
        target: "模拟 CRM 同步",
        status: "synced",
        externalId: prior.externalId,
        error: null,
        syncedAt: currentSyncedAt,
      },
    });
  });

  it("does not append a repair when an exact audit sorts before a stale same-timestamp audit", async () => {
    const runtime = seededRuntime(["a-exact-current", "must-not-repair"]);
    const first = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(first.status).toBe(200);
    const exact = runtime.repositories.events.listByOpportunity("opp-sync")
      .find(({ id }) => id === "a-exact-current")!;
    runtime.repositories.saveTransition("session-sync", {
      opportunities: runtime.repositories.opportunities.listBySession("session-sync"),
      events: [{
        ...exact,
        id: "z-stale-same-timestamp",
        newValue: {
          ...(exact.newValue as Record<string, unknown>),
          syncedAt: "2026-07-13T09:00:00.000Z",
        },
      }],
      rejected: [], suppressedEvidenceSegmentIds: [],
    });

    const repeated = await withRuntime(runtime, () => POST(request({ opportunityId: "opp-sync" })));
    expect(repeated.status).toBe(200);
    expect(runtime.repositories.events.listByOpportunity("opp-sync")
      .filter(({ type }) => type === "sync_status_changed")
      .map(({ id }) => id)).toEqual(["a-exact-current", "z-stale-same-timestamp"]);
  });

  it("rejects missing or stale opportunity IDs with the common API shape", async () => {
    const runtime = seededRuntime();
    for (const [body, status, code] of [
      [{}, 400, "validation_error"],
      [{ opportunityId: "missing" }, 404, "not_found"],
    ] as const) {
      const response = await withRuntime(runtime, () => POST(request(body)));
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ error: { code, retryable: false } });
    }
  });
});
