import { expect, it } from "vitest";

import type { TransitionResult } from "@/lib/domain/state-manager";
import type { Opportunity, OpportunityEvent, TranscriptSegment } from "@/lib/domain/types";

import { createTestDatabase } from "./client";
import { createRepositories } from "./repositories";
import { opportunities as opportunitiesTable } from "./schema";

function session(id: string, createdAt: string) {
  return {
    id,
    sourceType: "replay" as const,
    title: `Session ${id}`,
    domain: "general" as const,
    domainMode: "auto" as const,
    status: "active",
    speakerMap: { speaker_0: "customer" as const },
    rollingSummary: "客户需要 CRM",
    audioPath: `/audio/${id}.webm`,
    createdAt,
    endedAt: null,
  };
}

function opportunity(id: string, createdAt = "2026-07-13T01:00:00.000Z"): Opportunity {
  return {
    id,
    domain: "general",
    fields: {
      title: "CRM 升级",
      customerCompany: null,
      contactPerson: null,
      needSummary: "升级 CRM",
      productsServices: ["CRM"],
      budget: null,
      purchaseTiming: null,
      stage: "needs_confirmed",
      purchaseIntent: "high",
      decisionMakers: null,
      nextActions: null,
      owner: null,
      enterpriseSoftware: null,
      equipmentProcurement: null,
    },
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
    createdAt,
    updatedAt: createdAt,
  };
}

function event(
  id: string,
  opportunityId: string,
  type: OpportunityEvent["type"] = "opportunity_created",
  timestamp = "2026-07-13T01:00:00.000Z",
): OpportunityEvent {
  const value = {
    id,
    opportunityId,
    type,
    evidenceSegmentIds: ["segment-1"],
    actor: "ai",
    confidence: "high",
    timestamp,
  } as OpportunityEvent;
  if (type === "field_updated") {
    return { ...value, field: "title" } as OpportunityEvent;
  }
  return value;
}

function transition(
  opportunities: Opportunity[],
  events: OpportunityEvent[],
  suppressedEvidenceSegmentIds: string[] = [],
): TransitionResult {
  return { opportunities, events, rejected: [], suppressedEvidenceSegmentIds };
}

function segment(id: string, startMs: number, sessionId = "session-1"): TranscriptSegment {
  return {
    id,
    sessionId,
    speaker: "speaker_0",
    role: "customer",
    startMs,
    endMs: startMs + 100,
    text: `segment ${id}`,
    isFinal: true,
    confidence: "high",
  };
}

it("persists active snapshots, events, suppression and duplicate projection atomically", () => {
  const db = createTestDatabase();
  const repositories = createRepositories(db);
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));

  repositories.saveTransition(
    "session-1",
    transition(
      [opportunity("opp-1")],
      [event("event-1", "opp-1"), event("event-2", "opp-1", "duplicate_flagged")],
      ["segment-undone"],
    ),
  );

  expect(repositories.opportunities.listBySession("session-1")).toEqual([
    expect.objectContaining({ id: "opp-1", possibleDuplicate: true }),
  ]);
  expect(repositories.events.listByOpportunity("opp-1")).toHaveLength(2);
  expect(repositories.suppressedEvidence.listBySession("session-1")).toEqual([
    "segment-undone",
  ]);
});

it("deletes snapshots removed by a transition", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.saveTransition(
    "session-1",
    transition(
      [opportunity("opp-old"), opportunity("opp-kept")],
      [event("event-create", "opp-old")],
    ),
  );

  repositories.saveTransition(
    "session-1",
    transition([opportunity("opp-kept")], [event("event-merge", "opp-kept", "opportunities_merged")]),
  );

  expect(repositories.opportunities.listBySession("session-1").map(({ id }) => id)).toEqual([
    "opp-kept",
  ]);
});

it("rolls back snapshot, deletion and suppression changes when an event ID is duplicated", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.saveTransition(
    "session-1",
    transition([opportunity("opp-original")], [event("event-duplicate", "opp-original")]),
  );

  expect(() =>
    repositories.saveTransition(
      "session-1",
      transition(
        [opportunity("opp-replacement")],
        [event("event-duplicate", "opp-replacement")],
        ["segment-must-rollback"],
      ),
    ),
  ).toThrow();

  expect(repositories.opportunities.listBySession("session-1")).toEqual([
    expect.objectContaining({ id: "opp-original", possibleDuplicate: false }),
  ]);
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-duplicate",
  ]);
  expect(repositories.suppressedEvidence.listBySession("session-1")).toEqual([]);
});

it("enforces globally unique segment IDs", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.sessions.create(session("session-2", "2026-07-13T00:00:01.000Z"));
  repositories.segments.insert(segment("segment-1", 100));

  expect(() =>
    repositories.segments.insert({ ...segment("segment-1", 200), sessionId: "session-2" }),
  ).toThrow();
});

it("returns every list in deterministic timestamp and ID order", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-b", "2026-07-13T00:00:00.000Z"));
  repositories.sessions.create(session("session-a", "2026-07-13T00:00:00.000Z"));
  expect(repositories.sessions.list().map(({ id }) => id)).toEqual(["session-a", "session-b"]);

  repositories.segments.insert(segment("segment-b", 100, "session-b"));
  repositories.segments.insert(segment("segment-a", 100, "session-b"));
  expect(repositories.segments.listBySession("session-1")).toEqual([]);
  expect(repositories.segments.listBySession("session-b").map(({ id }) => id)).toEqual([
    "segment-a",
    "segment-b",
  ]);

  const second = opportunity("opp-b", "2026-07-13T01:00:00.000Z");
  const first = opportunity("opp-a", "2026-07-13T01:00:00.000Z");
  repositories.saveTransition(
    "session-b",
    transition(
      [second, first],
      [
        event("event-b", "opp-a", "opportunity_created", "2026-07-13T02:00:00.000Z"),
        event("event-a", "opp-a", "field_updated", "2026-07-13T02:00:00.000Z"),
      ],
    ),
  );
  expect(repositories.opportunities.listBySession("session-b").map(({ id }) => id)).toEqual([
    "opp-a",
    "opp-b",
  ]);
  expect(repositories.events.listByOpportunity("opp-a").map(({ id }) => id)).toEqual([
    "event-a",
    "event-b",
  ]);
});

it("exposes session analysis/audio/speaker fields and sync record persistence", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.sessions.setDomain("session-1", "enterprise_software", "manual");
  repositories.sessions.setSpeakerMap("session-1", { agent: "sales", buyer: "customer" });
  repositories.sessions.setRollingSummary("session-1", "客户确认 200 用户");
  repositories.sessions.setAudioPath("session-1", "/audio/evidence.webm");
  repositories.sync.upsert({
    id: "sync-1",
    opportunityId: "opp-external",
    target: "salesforce",
    status: "pending",
    externalId: null,
    error: null,
    updatedAt: "2026-07-13T03:00:00.000Z",
  });

  expect(repositories.sessions.get("session-1")).toMatchObject({
    domain: "enterprise_software",
    domainMode: "manual",
    speakerMap: { agent: "sales", buyer: "customer" },
    rollingSummary: "客户确认 200 用户",
    audioPath: "/audio/evidence.webm",
  });
  expect(repositories.sessions.analysisInput("session-1")).toMatchObject({
    rollingSummary: "客户确认 200 用户",
    segments: [],
    opportunities: [],
    suppressedEvidenceIds: [],
  });
  expect(repositories.sync.get("sync-1")).toMatchObject({ status: "pending" });
});

it("validates stored JSON through shared schemas when reading", () => {
  const database = createTestDatabase();
  const repositories = createRepositories(database);
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.saveTransition(
    "session-1",
    transition([opportunity("opp-1")], [event("event-1", "opp-1")]),
  );
  database.update(opportunitiesTable).set({ snapshotJson: "{}" }).run();

  expect(() => repositories.opportunities.listBySession("session-1")).toThrow();
});

it("accepts repository projections as the active snapshots of a later transition", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.saveTransition(
    "session-1",
    transition([opportunity("opp-1")], [event("event-1", "opp-1")]),
  );

  const current = repositories.opportunities.listBySession("session-1");
  expect(() => repositories.saveTransition("session-1", transition(current, []))).not.toThrow();
});
