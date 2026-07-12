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
  name: string | null;
  customerName: string | null;
  contactName: string | null;
  contactRole: string | null;
  need: string | null;
  budget: Budget | null;
  stage: OpportunityStage | null;
  expectedCloseDate: string | null;
  nextStep: string | null;
  competitor: string | null;
  lossReason: string | null;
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
  createdAt: string;
  updatedAt: string;
}

export interface OpportunitySuggestion {
  operation: OpportunityOperation;
  targetOpportunityId: string | null;
  fields: Partial<OpportunityFields>;
  evidence: Partial<Record<OpportunityFieldKey, string[]>>;
  confidence: Confidence;
  reason: string;
}

export interface AnalysisResult {
  detectedDomain: DomainId;
  rollingSummary: string;
  suggestions: OpportunitySuggestion[];
}

export interface OpportunityEvent {
  id: string;
  sessionId: string;
  opportunityId: string | null;
  suggestion: OpportunitySuggestion;
  createdAt: string;
}

export interface DomainPack {
  id: DomainId;
  label: string;
  vocabulary: readonly string[];
  fields: readonly string[];
}
