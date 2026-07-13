import type {
  DomainId,
  OpportunityEvent,
  Opportunity,
  TranscriptSegment,
} from "@/lib/domain/types";

export type WorkbenchTranscriptSegment = TranscriptSegment & {
  analysisStatus: "pending" | "completed" | "failed";
};

export type WorkbenchOpportunity = Opportunity & {
  possibleDuplicate: boolean;
};

export interface WorkbenchProjection {
  id: string;
  sessionId: string;
  sourceType: "upload" | "realtime" | "replay";
  title: string;
  domain: DomainId;
  domainMode: "auto" | "manual";
  status: string;
  speakerMap: Record<string, "sales" | "customer" | "unknown">;
  rollingSummary: string;
  reconciliationRequired: boolean;
  audioPath: string | null;
  createdAt: string;
  endedAt: string | null;
  transcript: WorkbenchTranscriptSegment[];
  opportunities: WorkbenchOpportunity[];
  events: OpportunityEvent[];
  suppressedEvidenceSegmentIds: string[];
}

export function isWorkbenchProjection(value: unknown): value is WorkbenchProjection {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<WorkbenchProjection>;
  return (
    typeof candidate.sessionId === "string" &&
    typeof candidate.status === "string" &&
    Array.isArray(candidate.transcript) &&
    Array.isArray(candidate.opportunities) &&
    Array.isArray(candidate.events)
  );
}
