import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import BetterSqlite3 from "better-sqlite3";
import { expect, it } from "vitest";

import type { TransitionResult } from "@/lib/domain/state-manager";
import type { Opportunity, OpportunityEvent, TranscriptSegment } from "@/lib/domain/types";

import { createTestDatabase } from "@/test/support/test-database";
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

it("atomically inserts pending normalized segments and returns identical or conflicting rows", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  const segmentRepository = repositories.segments as unknown as {
    insertOrGet(input: TranscriptSegment): {
      kind: "inserted" | "existing" | "conflict";
      segment: TranscriptSegment & { analysisStatus: "pending" | "completed" | "failed" };
    };
    setAnalysisStatus(id: string, status: "pending" | "completed" | "failed"): void;
  };
  expect(typeof segmentRepository.insertOrGet).toBe("function");

  const normalized = { ...segment("segment-retry", 100), role: "unknown" as const };
  expect(segmentRepository.insertOrGet(normalized)).toMatchObject({
    kind: "inserted",
    segment: { id: "segment-retry", role: "unknown", analysisStatus: "pending" },
  });
  expect(segmentRepository.insertOrGet(normalized)).toMatchObject({ kind: "existing" });
  expect(segmentRepository.insertOrGet({ ...normalized, text: "changed" })).toMatchObject({ kind: "conflict" });

  segmentRepository.setAnalysisStatus("segment-retry", "completed");
  expect(repositories.segments.get("segment-retry")).toMatchObject({ analysisStatus: "completed" });
});

it("persists and clears the session reconciliation-required flag", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  const sessions = repositories.sessions as typeof repositories.sessions & {
    setReconciliationRequired(id: string, required: boolean): void;
  };
  expect(repositories.sessions.get("session-1")).toMatchObject({ reconciliationRequired: false });
  expect(typeof sessions.setReconciliationRequired).toBe("function");
  sessions.setReconciliationRequired("session-1", true);
  expect(repositories.sessions.get("session-1")).toMatchObject({ reconciliationRequired: true });
  sessions.setReconciliationRequired("session-1", false);
  expect(repositories.sessions.get("session-1")).toMatchObject({ reconciliationRequired: false });
});

it("uses the documented production database fallback", async () => {
  const client = await import("./client") as Record<string, unknown>;
  expect(client.DEFAULT_DATABASE_URL).toBe("./data/crm-agent.db");
});

it("backfills legacy segments as completed while new migrated rows default to pending", () => {
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.exec(`
    CREATE TABLE sessions (id text PRIMARY KEY);
    CREATE TABLE transcript_segments (
      id text PRIMARY KEY,
      session_id text NOT NULL,
      start_ms integer NOT NULL,
      role text NOT NULL,
      segment_json text NOT NULL
    );
    INSERT INTO sessions (id) VALUES ('session-legacy');
    INSERT INTO transcript_segments
      (id, session_id, start_ms, role, segment_json)
    VALUES
      ('segment-legacy', 'session-legacy', 0, 'unknown', '{}');
  `);
  const migration = readFileSync(
    path.join(process.cwd(), "drizzle", "0002_icy_toro.sql"),
    "utf8",
  );
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim()) sqlite.exec(statement);
  }

  expect(
    sqlite.prepare("SELECT analysis_status FROM transcript_segments WHERE id = ?")
      .get("segment-legacy"),
  ).toEqual({ analysis_status: "completed" });

  sqlite.prepare(`
    INSERT INTO transcript_segments
      (id, session_id, start_ms, role, segment_json)
    VALUES
      (?, ?, ?, ?, ?)
  `).run("segment-new", "session-legacy", 1, "unknown", "{}");
  expect(
    sqlite.prepare("SELECT analysis_status FROM transcript_segments WHERE id = ?")
      .get("segment-new"),
  ).toEqual({ analysis_status: "pending" });
  sqlite.close();
});

it("rolls back snapshot, deletion and suppression changes when an event ID is duplicated", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  const original = opportunity("opp-original");
  const removed = opportunity("opp-removed");
  repositories.saveTransition(
    "session-1",
    transition(
      [original, removed],
      [
        event("event-existing", "opp-original"),
        event("event-duplicate", "opp-original", "field_updated"),
      ],
    ),
  );

  const changed = {
    ...original,
    fields: { ...original.fields, title: "不应落库的标题" },
    updatedAt: "2026-07-13T02:00:00.000Z",
  };
  expect(() =>
    repositories.saveTransition(
      "session-1",
      transition(
        [changed],
        [
          event("event-unique-before-failure", "opp-original", "duplicate_flagged"),
          event("event-duplicate", "opp-original", "field_updated"),
        ],
        ["segment-must-rollback"],
      ),
    ),
  ).toThrow();

  expect(repositories.opportunities.listBySession("session-1")).toEqual([
    expect.objectContaining({
      id: "opp-original",
      fields: expect.objectContaining({ title: "CRM 升级" }),
      possibleDuplicate: false,
    }),
    expect.objectContaining({ id: "opp-removed" }),
  ]);
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).toEqual([
    "event-duplicate",
    "event-existing",
  ]);
  expect(repositories.events.listBySession("session-1")).toHaveLength(2);
  expect(repositories.events.listBySession("session-1").map(({ id }) => id)).not.toContain(
    "event-unique-before-failure",
  );
  expect(repositories.suppressedEvidence.listBySession("session-1")).toEqual([]);
});

it("rejects moving an opportunity ID between sessions atomically", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-a", "2026-07-13T00:00:00.000Z"));
  repositories.sessions.create(session("session-b", "2026-07-13T00:00:01.000Z"));
  repositories.saveTransition(
    "session-a",
    transition([opportunity("opp-owned")], [event("event-owned", "opp-owned")]),
  );

  expect(() =>
    repositories.saveTransition(
      "session-b",
      transition([opportunity("opp-owned")], [], ["segment-must-not-save"]),
    ),
  ).toThrow(/opportunity ownership/i);

  expect(repositories.opportunities.listBySession("session-a").map(({ id }) => id)).toEqual([
    "opp-owned",
  ]);
  expect(repositories.opportunities.listBySession("session-b")).toEqual([]);
  expect(repositories.suppressedEvidence.listBySession("session-b")).toEqual([]);
});

it.each([
  { name: "owned by another session", opportunityId: "opp-other" },
  { name: "never associated with a session", opportunityId: "opp-never-seen" },
])("rejects an event for an opportunity $name", ({ opportunityId }) => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-a", "2026-07-13T00:00:00.000Z"));
  repositories.sessions.create(session("session-b", "2026-07-13T00:00:01.000Z"));
  repositories.saveTransition(
    "session-a",
    transition([opportunity("opp-other")], [event("event-other", "opp-other")]),
  );

  expect(() =>
    repositories.saveTransition(
      "session-b",
      transition([], [event(`event-invalid-${opportunityId}`, opportunityId)]),
    ),
  ).toThrow(/event opportunity ownership/i);
  expect(repositories.events.listBySession("session-b")).toEqual([]);
});

it("allows an event for a target-session snapshot removed by the same transition", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.saveTransition(
    "session-1",
    transition([opportunity("opp-source")], [event("event-create", "opp-source")]),
  );

  repositories.saveTransition(
    "session-1",
    transition([], [event("event-removed-source", "opp-source", "ai_create_undone")]),
  );

  expect(repositories.opportunities.listBySession("session-1")).toEqual([]);
  expect(repositories.events.listByOpportunity("opp-source").map(({ id }) => id)).toEqual([
    "event-create",
    "event-removed-source",
  ]);
});

it("allows later events for target-session prior history after its snapshot was removed", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.saveTransition(
    "session-1",
    transition([opportunity("opp-history")], [event("event-create", "opp-history")]),
  );
  repositories.saveTransition("session-1", transition([], []));

  repositories.saveTransition(
    "session-1",
    transition([], [event("event-history", "opp-history", "sync_status_changed")]),
  );

  expect(repositories.events.listByOpportunity("opp-history").map(({ id }) => id)).toEqual([
    "event-create",
    "event-history",
  ]);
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
  expect(repositories.events.idsBySession("session-b")).toEqual([
    "event-a",
    "event-b",
  ]);
});

it("builds analysis input with transcript roles from the current speaker map", () => {
  const repositories = createRepositories(createTestDatabase());
  repositories.sessions.create(session("session-1", "2026-07-13T00:00:00.000Z"));
  repositories.segments.insert({
    ...segment("segment-1", 100),
    speaker: "buyer",
    role: "unknown",
  });

  repositories.sessions.setSpeakerMap("session-1", { buyer: "customer" });

  expect(repositories.sessions.analysisInput("session-1")).toMatchObject({
    domain: "general",
    domainMode: "auto",
    rollingSummary: "客户需要 CRM",
    segments: [{ id: "segment-1", role: "customer" }],
    opportunities: [],
    suppressedEvidenceIds: [],
  });
  expect(repositories.sessions.analysisInput("missing")).toBeNull();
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
    syncedAt: "2026-07-13T03:00:00.000Z",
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

it("lists sync records by status in syncedAt and ID order", () => {
  const repositories = createRepositories(createTestDatabase());
  for (const record of [
    { id: "sync-b", status: "synced", syncedAt: "2026-07-13T03:00:00.000Z" },
    { id: "sync-a", status: "synced", syncedAt: "2026-07-13T03:00:00.000Z" },
    { id: "sync-c", status: "synced", syncedAt: "2026-07-13T02:00:00.000Z" },
    { id: "sync-pending", status: "pending", syncedAt: "2026-07-13T01:00:00.000Z" },
  ]) {
    repositories.sync.upsert({
      ...record,
      opportunityId: "opp-1",
      target: "salesforce",
      externalId: null,
      error: null,
    });
  }

  expect(repositories.sync.listByStatus("synced").map(({ id }) => id)).toEqual([
    "sync-c",
    "sync-a",
    "sync-b",
  ]);
});

it("discovers generated migrations independently of the current working directory", () => {
  const originalCwd = process.cwd();
  const temporaryCwd = mkdtempSync(path.join(tmpdir(), "crm-agent-db-cwd-"));
  try {
    process.chdir(temporaryCwd);
    const repositories = createRepositories(createTestDatabase());
    repositories.sessions.create(session("session-cwd", "2026-07-13T00:00:00.000Z"));
    expect(repositories.sessions.get("session-cwd")?.id).toBe("session-cwd");
  } finally {
    process.chdir(originalCwd);
    rmSync(temporaryCwd, { recursive: true, force: true });
  }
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
