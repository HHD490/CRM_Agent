export type Confidence = "high" | "medium" | "low";
export type DomainId =
  | "general"
  | "enterprise_software"
  | "equipment_procurement";
export type OpportunityOperation =
  | "CREATE"
  | "UPDATE"
  | "FLAG_DUPLICATE"
  | "MARK_LOST"
  | "NOOP";
export type OpportunityStage =
  | "initial_interest"
  | "needs_confirmed"
  | "solution_evaluation"
  | "poc"
  | "commercial_negotiation"
  | "won"
  | "lost"
  | "cancelled";

export interface TranscriptSegment {
  id: string;
  sessionId: string;
  speaker: string;
  role: "sales" | "customer" | "unknown";
  startMs: number;
  endMs: number;
  text: string;
  isFinal: true;
  confidence: Confidence | null;
}

export interface Budget {
  raw: string;
  amountMin: number | null;
  amountMax: number | null;
  currency: string | null;
}

export interface EnterpriseSoftwareFields {
  deploymentMode: string | null;
  userCount: number | null;
  subscriptionTerm: string | null;
  integrations: string[] | null;
  migration: string | null;
  pocRequirement: string | null;
}

export interface EquipmentProcurementFields {
  model: string | null;
  specification: string | null;
  quantity: number | null;
  delivery: string | null;
  installation: string | null;
  warranty: string | null;
}

export interface OpportunityFields {
  title: string | null;
  customerCompany: string | null;
  contactPerson: string | null;
  needSummary: string | null;
  productsServices: string[] | null;
  budget: Budget | null;
  purchaseTiming: string | null;
  stage: OpportunityStage | null;
  purchaseIntent: Confidence | null;
  decisionMakers: string[] | null;
  nextActions: string[] | null;
  owner: string | null;
  enterpriseSoftware: EnterpriseSoftwareFields | null;
  equipmentProcurement: EquipmentProcurementFields | null;
}

type CommonOpportunityFieldKey = Exclude<
  keyof OpportunityFields,
  "enterpriseSoftware" | "equipmentProcurement"
>;
type EnterpriseSoftwareFieldKey =
  `enterpriseSoftware.${keyof EnterpriseSoftwareFields & string}`;
type EquipmentProcurementFieldKey =
  `equipmentProcurement.${keyof EquipmentProcurementFields & string}`;

export type OpportunityFieldKey =
  | CommonOpportunityFieldKey
  | EnterpriseSoftwareFieldKey
  | EquipmentProcurementFieldKey;

export type OpportunityFieldConfidence = {
  [Field in OpportunityFieldKey]: Confidence | null;
};

export interface Opportunity {
  id: string;
  domain: DomainId;
  fields: OpportunityFields;
  fieldConfidence: OpportunityFieldConfidence;
  fieldLocks: Partial<Record<OpportunityFieldKey, boolean>>;
  needsReviewFields: OpportunityFieldKey[];
  createdAt: string;
  updatedAt: string;
}

export type OpportunitySuggestionFields = Omit<
  Partial<OpportunityFields>,
  "enterpriseSoftware" | "equipmentProcurement"
> & {
  enterpriseSoftware?: Partial<EnterpriseSoftwareFields>;
  equipmentProcurement?: Partial<EquipmentProcurementFields>;
};

export interface OpportunitySuggestion {
  operation: OpportunityOperation;
  targetOpportunityId: string | null;
  fields: OpportunitySuggestionFields;
  evidence: Partial<Record<OpportunityFieldKey, string[]>>;
  confidence: Confidence;
  reason: string;
}

export interface AnalysisResult {
  detectedDomain: DomainId;
  rollingSummary: string;
  suggestions: OpportunitySuggestion[];
}

export type FieldLevelOpportunityEventType =
  | "field_updated"
  | "manual_edit"
  | "field_locked"
  | "field_unlocked"
  | "review_required"
  | "review_cleared";

export type OpportunityLevelEventType =
  | "opportunity_created"
  | "duplicate_flagged"
  | "marked_lost"
  | "opportunities_merged"
  | "opportunity_split"
  | "ai_create_undone"
  | "ai_evidence_retracted"
  | "domain_reclassified"
  | "sync_status_changed";

interface OpportunityEventAudit {
  id: string;
  opportunityId: string;
  evidenceSegmentIds: string[];
  actor: "ai" | "user" | "system";
  confidence: Confidence | null;
  timestamp: string;
  fieldEvidence?: Partial<Record<OpportunityFieldKey, string[]>>;
  oldValue?: unknown;
  newValue?: unknown;
}

export type OpportunityEvent = OpportunityEventAudit &
  (
    | {
        type: FieldLevelOpportunityEventType;
        field: OpportunityFieldKey;
      }
    | {
        type: OpportunityLevelEventType;
        field?: never;
      }
  );

export type DomainPackField<Id extends DomainId> =
  Id extends "enterprise_software"
    ? keyof EnterpriseSoftwareFields
    : Id extends "equipment_procurement"
      ? keyof EquipmentProcurementFields
      : never;

export interface DomainPack<Id extends DomainId = DomainId> {
  id: Id;
  label: string;
  vocabulary: readonly string[];
  fields: readonly DomainPackField<Id>[];
}
