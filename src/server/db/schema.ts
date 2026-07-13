import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    sourceType: text("source_type", {
      enum: ["upload", "realtime", "replay"],
    }).notNull(),
    title: text("title").notNull(),
    domain: text("domain").notNull(),
    domainMode: text("domain_mode", { enum: ["auto", "manual"] })
      .notNull()
      .default("auto"),
    status: text("status").notNull(),
    speakerMapJson: text("speaker_map_json").notNull().default("{}"),
    rollingSummary: text("rolling_summary").notNull().default(""),
    reconciliationRequired: integer("reconciliation_required", { mode: "boolean" })
      .notNull()
      .default(false),
    audioPath: text("audio_path"),
    createdAt: text("created_at").notNull(),
    endedAt: text("ended_at"),
  },
  (table) => [index("sessions_created_at_id_idx").on(table.createdAt, table.id)],
);

export const transcriptSegments = sqliteTable(
  "transcript_segments",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    startMs: integer("start_ms").notNull(),
    role: text("role", { enum: ["sales", "customer", "unknown"] }).notNull(),
    analysisStatus: text("analysis_status", {
      enum: ["pending", "completed", "failed"],
    })
      .notNull()
      .default("pending"),
    segmentJson: text("segment_json").notNull(),
  },
  (table) => [
    index("transcript_segments_session_time_id_idx").on(
      table.sessionId,
      table.startMs,
      table.id,
    ),
  ],
);

export const opportunities = sqliteTable(
  "opportunities",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    domain: text("domain").notNull(),
    possibleDuplicate: integer("possible_duplicate", { mode: "boolean" })
      .notNull()
      .default(false),
    snapshotJson: text("snapshot_json").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("opportunities_session_created_at_id_idx").on(
      table.sessionId,
      table.createdAt,
      table.id,
    ),
    index("opportunities_status_idx").on(table.status),
    index("opportunities_domain_idx").on(table.domain),
    index("opportunities_possible_duplicate_idx").on(table.possibleDuplicate),
  ],
);

export const opportunityEvents = sqliteTable(
  "opportunity_events",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    opportunityId: text("opportunity_id").notNull(),
    type: text("type").notNull(),
    timestamp: text("timestamp").notNull(),
    eventJson: text("event_json").notNull(),
  },
  (table) => [
    index("opportunity_events_opportunity_time_id_idx").on(
      table.opportunityId,
      table.timestamp,
      table.id,
    ),
    index("opportunity_events_session_time_id_idx").on(
      table.sessionId,
      table.timestamp,
      table.id,
    ),
  ],
);

export const suppressedEvidence = sqliteTable(
  "suppressed_evidence",
  {
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    segmentId: text("segment_id").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.segmentId] })],
);

export const syncRecords = sqliteTable(
  "sync_records",
  {
    id: text("id").primaryKey(),
    opportunityId: text("opportunity_id").notNull(),
    target: text("target").notNull(),
    status: text("status").notNull(),
    externalId: text("external_id"),
    error: text("error"),
    syncedAt: text("synced_at").notNull(),
  },
  (table) => [
    index("sync_records_opportunity_idx").on(table.opportunityId),
    index("sync_records_status_idx").on(table.status),
  ],
);
