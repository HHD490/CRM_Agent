import type {
  Confidence,
  Opportunity,
  OpportunityEvent,
  OpportunityFieldKey,
} from "@/lib/domain/types";

export interface OpportunityEvidenceSnippet {
  id: string;
  speaker: string;
  role: "sales" | "customer" | "unknown";
  startMs: number;
  endMs: number;
  text: string;
  confidence: Confidence | null;
}

export interface OpportunityEvidenceProjection {
  all: OpportunityEvidenceSnippet[];
  direct: OpportunityEvidenceSnippet[];
  inherited: OpportunityEvidenceSnippet[];
  byField: Partial<Record<OpportunityFieldKey, OpportunityEvidenceSnippet[]>>;
}

export interface OpportunityLibraryItem extends Opportunity {
  sessionId: string;
  possibleDuplicate: boolean;
  source: {
    sessionId: string;
    title: string;
    sourceType: "upload" | "realtime" | "replay";
    createdAt: string;
  };
  evidence: OpportunityEvidenceProjection;
  history: OpportunityEvent[];
}
