import { DOMAIN_PACKS } from "./domain-packs";
import type {
  DomainId,
  DomainPack,
  Opportunity,
  TranscriptSegment,
} from "./types";

export interface AnalysisContext {
  mode: "incremental" | "reconcile";
  domainPack: DomainPack;
  domainMode: "auto" | "manual";
  recentSegments: TranscriptSegment[];
  rollingSummary: string;
  currentOpportunities: Opportunity[];
  suppressedEvidenceIds: string[];
}

export interface BuildContextInput {
  mode: AnalysisContext["mode"];
  domain: DomainId;
  domainMode: "auto" | "manual";
  rollingSummary: string;
  segments: TranscriptSegment[];
  opportunities: Opportunity[];
  suppressedEvidenceIds: string[];
  includeAllSegments?: boolean;
}

function rollingSegments(segments: TranscriptSegment[]): TranscriptSegment[] {
  const recent = segments.slice(-20);
  const newest = recent.at(-1);
  if (!newest) return [];
  return recent.filter(({ endMs }) => newest.endMs - endMs <= 120_000);
}

function toAnalyzerSnapshot(opportunity: Opportunity): Opportunity {
  return structuredClone({
    id: opportunity.id,
    domain: opportunity.domain,
    fields: opportunity.fields,
    fieldConfidence: opportunity.fieldConfidence,
    fieldLocks: opportunity.fieldLocks,
    needsReviewFields: opportunity.needsReviewFields,
    createdAt: opportunity.createdAt,
    updatedAt: opportunity.updatedAt,
  });
}

function deepFreeze<Value>(value: Value): Value {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export function buildAnalysisContext(input: BuildContextInput): AnalysisContext {
  return {
    mode: input.mode,
    domainPack: deepFreeze(structuredClone(DOMAIN_PACKS[input.domain])) as DomainPack,
    domainMode: input.domainMode,
    recentSegments: structuredClone(
      input.includeAllSegments ? input.segments : rollingSegments(input.segments),
    ),
    rollingSummary: input.rollingSummary,
    currentOpportunities: input.opportunities.map(toAnalyzerSnapshot),
    suppressedEvidenceIds: [...input.suppressedEvidenceIds],
  };
}
