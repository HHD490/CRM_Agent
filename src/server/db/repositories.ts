import { and, asc, eq, notInArray } from "drizzle-orm";
import { z } from "zod";

import {
  opportunityEventSchema,
  opportunitySchema,
  transcriptSegmentSchema,
} from "@/lib/domain/schemas";
import type { TransitionResult } from "@/lib/domain/state-manager";
import type {
  DomainId,
  Opportunity,
  OpportunityEvent,
  TranscriptSegment,
} from "@/lib/domain/types";

import { createDatabase, type AppDatabase } from "./client";
import {
  opportunities,
  opportunityEvents,
  sessions,
  suppressedEvidence,
  syncRecords,
  transcriptSegments,
} from "./schema";

const speakerRoleSchema = z.enum(["sales", "customer", "unknown"]);
const speakerMapSchema = z.record(z.string(), speakerRoleSchema);
const domainSchema = z.enum([
  "general",
  "enterprise_software",
  "equipment_procurement",
]);
const sessionSchema = z
  .object({
    id: z.string().trim().min(1),
    sourceType: z.enum(["upload", "realtime", "replay"]),
    title: z.string(),
    domain: domainSchema,
    domainMode: z.enum(["auto", "manual"]),
    status: z.string().trim().min(1),
    speakerMap: speakerMapSchema,
    rollingSummary: z.string(),
    reconciliationRequired: z.boolean().default(false),
    audioPath: z.string().nullable(),
    createdAt: z.string().trim().min(1),
    endedAt: z.string().nullable(),
  })
  .strict();

const syncRecordSchema = z
  .object({
    id: z.string().trim().min(1),
    opportunityId: z.string().trim().min(1),
    target: z.string().trim().min(1),
    status: z.string().trim().min(1),
    externalId: z.string().nullable(),
    error: z.string().nullable(),
    syncedAt: z.string().trim().min(1),
  })
  .strict();

export type SessionRecord = z.infer<typeof sessionSchema>;
export type SessionCreateRecord = z.input<typeof sessionSchema>;
export type SyncRecord = z.infer<typeof syncRecordSchema>;
export type OpportunityProjection = Opportunity & { possibleDuplicate: boolean };
export type SegmentAnalysisStatus = "pending" | "completed" | "failed";
export type TranscriptSegmentRecord = TranscriptSegment & {
  analysisStatus: SegmentAnalysisStatus;
};
export type InsertOrGetSegmentResult = {
  kind: "inserted" | "existing" | "conflict";
  segment: TranscriptSegmentRecord;
};
export type AnalysisCompletion =
  | { kind: "segment"; segmentId: string }
  | { kind: "reconciliation" };
export interface AnalysisCommit {
  domain?: DomainId;
  rollingSummary: string;
  transition: TransitionResult;
  completion: AnalysisCompletion;
}
export interface SessionAnalysisInput {
  domain: DomainId;
  domainMode: "auto" | "manual";
  rollingSummary: string;
  segments: TranscriptSegment[];
  opportunities: OpportunityProjection[];
  suppressedEvidenceIds: string[];
}

type AppTransaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

function parseJson(value: string): unknown {
  return JSON.parse(value) as unknown;
}

function toSession(row: typeof sessions.$inferSelect): SessionRecord {
  const { speakerMapJson, ...session } = row;
  return sessionSchema.parse({
    ...session,
    speakerMap: speakerMapSchema.parse(parseJson(speakerMapJson)),
  });
}

function toOpportunity(row: typeof opportunities.$inferSelect): OpportunityProjection {
  return {
    ...opportunitySchema.parse(parseJson(row.snapshotJson)),
    possibleDuplicate: row.possibleDuplicate,
  };
}

function toEvent(row: typeof opportunityEvents.$inferSelect): OpportunityEvent {
  return opportunityEventSchema.parse(parseJson(row.eventJson));
}

function toSegment(row: typeof transcriptSegments.$inferSelect): TranscriptSegmentRecord {
  return {
    ...transcriptSegmentSchema.parse(parseJson(row.segmentJson)),
    analysisStatus: row.analysisStatus,
  };
}

function toDomainSegment(record: TranscriptSegmentRecord): TranscriptSegment {
  return {
    id: record.id,
    sessionId: record.sessionId,
    speaker: record.speaker,
    role: record.role,
    startMs: record.startMs,
    endMs: record.endMs,
    text: record.text,
    isFinal: record.isFinal,
    confidence: record.confidence,
  };
}

function statusOf(opportunity: Opportunity): string {
  return opportunity.fields.stage ?? "unknown";
}

function parseOpportunityInput(value: Opportunity): Opportunity {
  return opportunitySchema.parse({
    id: value.id,
    domain: value.domain,
    fields: value.fields,
    fieldConfidence: value.fieldConfidence,
    fieldLocks: value.fieldLocks,
    needsReviewFields: value.needsReviewFields,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  });
}

export function createRepositories(database: AppDatabase) {
  const sessionsRepository = {
    create(input: SessionCreateRecord): SessionRecord {
      const value = sessionSchema.parse(input);
      database
        .insert(sessions)
        .values({
          id: value.id,
          sourceType: value.sourceType,
          title: value.title,
          domain: value.domain,
          domainMode: value.domainMode,
          status: value.status,
          speakerMapJson: JSON.stringify(value.speakerMap),
          rollingSummary: value.rollingSummary,
          reconciliationRequired: value.reconciliationRequired,
          audioPath: value.audioPath,
          createdAt: value.createdAt,
          endedAt: value.endedAt,
        })
        .run();
      return value;
    },

    get(id: string): SessionRecord | null {
      const row = database.select().from(sessions).where(eq(sessions.id, id)).get();
      return row ? toSession(row) : null;
    },

    list(): SessionRecord[] {
      return database
        .select()
        .from(sessions)
        .orderBy(asc(sessions.createdAt), asc(sessions.id))
        .all()
        .map(toSession);
    },

    setDomain(id: string, domain: DomainId, domainMode?: "auto" | "manual"): void {
      database
        .update(sessions)
        .set(domainMode === undefined ? { domain } : { domain, domainMode })
        .where(eq(sessions.id, id))
        .run();
    },

    setSpeakerMap(id: string, speakerMap: Record<string, "sales" | "customer" | "unknown">): void {
      database
        .update(sessions)
        .set({ speakerMapJson: JSON.stringify(speakerMapSchema.parse(speakerMap)) })
        .where(eq(sessions.id, id))
        .run();
    },

    setRollingSummary(id: string, rollingSummary: string): void {
      database
        .update(sessions)
        .set({ rollingSummary })
        .where(eq(sessions.id, id))
        .run();
    },

    setReconciliationRequired(id: string, reconciliationRequired: boolean): void {
      database
        .update(sessions)
        .set({ reconciliationRequired })
        .where(eq(sessions.id, id))
        .run();
    },

    setAudioPath(id: string, audioPath: string | null): void {
      database.update(sessions).set({ audioPath }).where(eq(sessions.id, id)).run();
    },

    setStatus(id: string, status: string, endedAt?: string | null): void {
      database
        .update(sessions)
        .set(endedAt === undefined ? { status } : { status, endedAt })
        .where(eq(sessions.id, id))
        .run();
    },

    analysisInput(sessionId: string): SessionAnalysisInput | null {
      const session = sessionsRepository.get(sessionId);
      if (!session) return null;
      return {
        domain: session.domain,
        domainMode: session.domainMode,
        rollingSummary: session.rollingSummary,
        segments: segmentsRepository.listBySession(sessionId).map((record) => ({
          ...toDomainSegment(record),
          role: session.speakerMap[record.speaker] ?? "unknown",
        })),
        opportunities: opportunitiesRepository.listBySession(sessionId),
        suppressedEvidenceIds: suppressedEvidenceRepository.listBySession(sessionId),
      };
    },
  };

  const segmentsRepository = {
    insert(input: TranscriptSegment): TranscriptSegmentRecord {
      const segment = transcriptSegmentSchema.parse(input);
      database
        .insert(transcriptSegments)
        .values({
          id: segment.id,
          sessionId: segment.sessionId,
          startMs: segment.startMs,
          role: segment.role,
          analysisStatus: "pending",
          segmentJson: JSON.stringify(segment),
        })
        .run();
      return { ...segment, analysisStatus: "pending" };
    },

    insertOrGet(input: TranscriptSegment): InsertOrGetSegmentResult {
      const segment = transcriptSegmentSchema.parse(input);
      const result = database
        .insert(transcriptSegments)
        .values({
          id: segment.id,
          sessionId: segment.sessionId,
          startMs: segment.startMs,
          role: segment.role,
          analysisStatus: "pending",
          segmentJson: JSON.stringify(segment),
        })
        .onConflictDoNothing()
        .run();
      const stored = segmentsRepository.get(segment.id);
      if (!stored) throw new Error(`Segment insert failed: ${segment.id}`);
      const storedSegment = toDomainSegment(stored);
      if (JSON.stringify(storedSegment) !== JSON.stringify(segment)) {
        return { kind: "conflict", segment: stored };
      }
      return { kind: result.changes > 0 ? "inserted" : "existing", segment: stored };
    },

    get(id: string): TranscriptSegmentRecord | null {
      const row = database
        .select()
        .from(transcriptSegments)
        .where(eq(transcriptSegments.id, id))
        .get();
      return row ? toSegment(row) : null;
    },

    listBySession(sessionId: string): TranscriptSegmentRecord[] {
      return database
        .select()
        .from(transcriptSegments)
        .where(eq(transcriptSegments.sessionId, sessionId))
        .orderBy(asc(transcriptSegments.startMs), asc(transcriptSegments.id))
        .all()
        .map(toSegment);
    },

    setAnalysisStatus(id: string, analysisStatus: SegmentAnalysisStatus): void {
      database
        .update(transcriptSegments)
        .set({ analysisStatus })
        .where(eq(transcriptSegments.id, id))
        .run();
    },
  };

  const opportunitiesRepository = {
    get(id: string): OpportunityProjection | null {
      const row = database
        .select()
        .from(opportunities)
        .where(eq(opportunities.id, id))
        .get();
      return row ? toOpportunity(row) : null;
    },

    listBySession(sessionId: string): OpportunityProjection[] {
      return database
        .select()
        .from(opportunities)
        .where(eq(opportunities.sessionId, sessionId))
        .orderBy(asc(opportunities.createdAt), asc(opportunities.id))
        .all()
        .map(toOpportunity);
    },
  };

  const eventsRepository = {
    listByOpportunity(opportunityId: string): OpportunityEvent[] {
      return database
        .select()
        .from(opportunityEvents)
        .where(eq(opportunityEvents.opportunityId, opportunityId))
        .orderBy(asc(opportunityEvents.timestamp), asc(opportunityEvents.id))
        .all()
        .map(toEvent);
    },

    listBySession(sessionId: string): OpportunityEvent[] {
      return database
        .select()
        .from(opportunityEvents)
        .where(eq(opportunityEvents.sessionId, sessionId))
        .orderBy(asc(opportunityEvents.timestamp), asc(opportunityEvents.id))
        .all()
        .map(toEvent);
    },

    idsBySession(sessionId: string): string[] {
      return eventsRepository.listBySession(sessionId).map(({ id }) => id);
    },
  };

  const suppressedEvidenceRepository = {
    listBySession(sessionId: string): string[] {
      return database
        .select()
        .from(suppressedEvidence)
        .where(eq(suppressedEvidence.sessionId, sessionId))
        .orderBy(asc(suppressedEvidence.createdAt), asc(suppressedEvidence.segmentId))
        .all()
        .map(({ segmentId }) => segmentId);
    },
  };

  const syncRepository = {
    upsert(input: SyncRecord): SyncRecord {
      const record = syncRecordSchema.parse(input);
      database
        .insert(syncRecords)
        .values(record)
        .onConflictDoUpdate({
          target: syncRecords.id,
          set: {
            opportunityId: record.opportunityId,
            target: record.target,
            status: record.status,
            externalId: record.externalId,
            error: record.error,
            syncedAt: record.syncedAt,
          },
        })
        .run();
      return record;
    },

    get(id: string): SyncRecord | null {
      const row = database
        .select()
        .from(syncRecords)
        .where(eq(syncRecords.id, id))
        .get();
      return row ? syncRecordSchema.parse(row) : null;
    },

    listByOpportunity(opportunityId: string): SyncRecord[] {
      return database
        .select()
        .from(syncRecords)
        .where(eq(syncRecords.opportunityId, opportunityId))
        .orderBy(asc(syncRecords.syncedAt), asc(syncRecords.id))
        .all()
        .map((row) => syncRecordSchema.parse(row));
    },

    listByStatus(status: string): SyncRecord[] {
      return database
        .select()
        .from(syncRecords)
        .where(eq(syncRecords.status, status))
        .orderBy(asc(syncRecords.syncedAt), asc(syncRecords.id))
        .all()
        .map((row) => syncRecordSchema.parse(row));
    },
  };

  function persistTransition(
    tx: AppTransaction,
    sessionId: string,
    transition: TransitionResult,
  ): void {
    const activeOpportunities = transition.opportunities.map(parseOpportunityInput);
    const newEvents = transition.events.map((value) => opportunityEventSchema.parse(value));

    const preTransitionIds = new Set(
      tx
        .select({ id: opportunities.id })
        .from(opportunities)
        .where(eq(opportunities.sessionId, sessionId))
        .all()
        .map(({ id }) => id),
    );
    const priorEventIds = new Set(
      tx
        .select({ opportunityId: opportunityEvents.opportunityId })
        .from(opportunityEvents)
        .where(eq(opportunityEvents.sessionId, sessionId))
        .all()
        .map(({ opportunityId }) => opportunityId),
    );
    const activeIds = new Set(activeOpportunities.map(({ id }) => id));

    for (const opportunity of activeOpportunities) {
      const currentOwner = tx
        .select({ sessionId: opportunities.sessionId })
        .from(opportunities)
        .where(eq(opportunities.id, opportunity.id))
        .get();
      const historicalOwners = tx
        .select({ sessionId: opportunityEvents.sessionId })
        .from(opportunityEvents)
        .where(eq(opportunityEvents.opportunityId, opportunity.id))
        .all();
      if (
        (currentOwner && currentOwner.sessionId !== sessionId) ||
        historicalOwners.some((owner) => owner.sessionId !== sessionId)
      ) {
        throw new Error(`opportunity ownership conflict: ${opportunity.id}`);
      }
    }

    for (const event of newEvents) {
      const currentOwner = tx
        .select({ sessionId: opportunities.sessionId })
        .from(opportunities)
        .where(eq(opportunities.id, event.opportunityId))
        .get();
      const historicalOwners = tx
        .select({ sessionId: opportunityEvents.sessionId })
        .from(opportunityEvents)
        .where(eq(opportunityEvents.opportunityId, event.opportunityId))
        .all();
      const associatedWithTarget =
        activeIds.has(event.opportunityId) ||
        preTransitionIds.has(event.opportunityId) ||
        priorEventIds.has(event.opportunityId);
      if (
        !associatedWithTarget ||
        (currentOwner && currentOwner.sessionId !== sessionId) ||
        historicalOwners.some((owner) => owner.sessionId !== sessionId)
      ) {
        throw new Error(`event opportunity ownership conflict: ${event.opportunityId}`);
      }
    }

    const duplicateIds = new Set(
      newEvents
        .filter(({ type }) => type === "duplicate_flagged")
        .map(({ opportunityId }) => opportunityId),
    );

    for (const opportunity of activeOpportunities) {
      const existing = tx
        .select({ possibleDuplicate: opportunities.possibleDuplicate })
        .from(opportunities)
        .where(eq(opportunities.id, opportunity.id))
        .get();
      const possibleDuplicate =
        duplicateIds.has(opportunity.id) || existing?.possibleDuplicate === true;
      tx.insert(opportunities)
        .values({
          id: opportunity.id,
          sessionId,
          status: statusOf(opportunity),
          domain: opportunity.domain,
          possibleDuplicate,
          snapshotJson: JSON.stringify(opportunity),
          createdAt: opportunity.createdAt,
          updatedAt: opportunity.updatedAt,
        })
        .onConflictDoUpdate({
          target: opportunities.id,
          set: {
            sessionId,
            status: statusOf(opportunity),
            domain: opportunity.domain,
            possibleDuplicate,
            snapshotJson: JSON.stringify(opportunity),
            createdAt: opportunity.createdAt,
            updatedAt: opportunity.updatedAt,
          },
        })
        .run();
    }

    const activeIdList = [...activeIds];
    tx.delete(opportunities)
      .where(
        activeIdList.length === 0
          ? eq(opportunities.sessionId, sessionId)
          : and(
              eq(opportunities.sessionId, sessionId),
              notInArray(opportunities.id, activeIdList),
            ),
      )
      .run();

    for (const segmentId of new Set(transition.suppressedEvidenceSegmentIds)) {
      tx.insert(suppressedEvidence)
        .values({ sessionId, segmentId })
        .onConflictDoNothing()
        .run();
    }

    for (const event of newEvents) {
      tx.insert(opportunityEvents)
        .values({
          id: event.id,
          sessionId,
          opportunityId: event.opportunityId,
          type: event.type,
          timestamp: event.timestamp,
          eventJson: JSON.stringify(event),
        })
        .run();
    }
  }

  function saveTransition(sessionId: string, transition: TransitionResult): void {
    database.transaction((tx) => {
      persistTransition(tx, sessionId, transition);
    });
  }

  function saveSyncTransition(
    sessionId: string,
    input: SyncRecord,
    transition: TransitionResult,
  ): SyncRecord {
    const record = syncRecordSchema.parse(input);
    database.transaction((tx) => {
      tx.insert(syncRecords)
        .values(record)
        .onConflictDoUpdate({
          target: syncRecords.id,
          set: {
            opportunityId: record.opportunityId,
            target: record.target,
            status: record.status,
            externalId: record.externalId,
            error: record.error,
            syncedAt: record.syncedAt,
          },
        })
        .run();
      persistTransition(tx, sessionId, transition);
    });
    return record;
  }

  function commitAnalysis(sessionId: string, commit: AnalysisCommit): void {
    const rollingSummary = z.string().parse(commit.rollingSummary);
    const domain = commit.domain === undefined ? undefined : domainSchema.parse(commit.domain);
    database.transaction((tx) => {
      tx.update(sessions)
        .set(domain === undefined ? { rollingSummary } : { domain, rollingSummary })
        .where(eq(sessions.id, sessionId))
        .run();
      persistTransition(tx, sessionId, commit.transition);
      if (commit.completion.kind === "segment") {
        const result = tx
          .update(transcriptSegments)
          .set({ analysisStatus: "completed" })
          .where(
            and(
              eq(transcriptSegments.id, commit.completion.segmentId),
              eq(transcriptSegments.sessionId, sessionId),
            ),
          )
          .run();
        if (result.changes !== 1) {
          throw new Error(`Segment not found: ${commit.completion.segmentId}`);
        }
      } else {
        tx.update(sessions)
          .set({ reconciliationRequired: false })
          .where(eq(sessions.id, sessionId))
          .run();
      }
    });
  }

  return {
    sessions: sessionsRepository,
    segments: segmentsRepository,
    opportunities: opportunitiesRepository,
    events: eventsRepository,
    suppressedEvidence: suppressedEvidenceRepository,
    sync: syncRepository,
    saveTransition,
    saveSyncTransition,
    commitAnalysis,
  };
}

type RepositoryBundle = ReturnType<typeof createRepositories>;
let defaultRepositories: RepositoryBundle | undefined;

function getDefaultRepositories(): RepositoryBundle {
  defaultRepositories ??= createRepositories(createDatabase());
  return defaultRepositories;
}

function lazyRepository<Key extends keyof RepositoryBundle>(key: Key): RepositoryBundle[Key] {
  return new Proxy({} as RepositoryBundle[Key] & object, {
    get(_target, property) {
      const repository = getDefaultRepositories()[key] as object;
      const value = Reflect.get(repository, property);
      return typeof value === "function" ? value.bind(repository) : value;
    },
  });
}

export const repositories = new Proxy({} as RepositoryBundle, {
  get(_target, property) {
    const bundle = getDefaultRepositories();
    const value = Reflect.get(bundle, property);
    return typeof value === "function" ? value.bind(bundle) : value;
  },
});
export const sessionRepository = lazyRepository("sessions");
export const segmentRepository = lazyRepository("segments");
export const opportunityRepository = lazyRepository("opportunities");
export const eventRepository = lazyRepository("events");
export const syncRepository = lazyRepository("sync");
export const saveTransition: RepositoryBundle["saveTransition"] = (...args) =>
  getDefaultRepositories().saveTransition(...args);
