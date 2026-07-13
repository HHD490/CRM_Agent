import type {
  AnalysisResult,
  Opportunity,
  OpportunitySuggestionFields,
} from "@/lib/domain/types";

import type { AnalysisContext, OpportunityAnalyzer } from "./types";
import {
  namespacedTranscriptSegmentId,
  providerTranscriptSegmentId,
} from "@/server/providers/stt/types";

export interface ReplayAnalysisVariants {
  incremental: AnalysisResult;
  reconcile: {
    empty: AnalysisResult;
    populated: AnalysisResult;
  };
}

export type ReplayAnalysisCatalog = Readonly<
  Record<string, ReplayAnalysisVariants>
>;

export type ReplayOpportunityAliasCatalog = Readonly<
  Record<string, OpportunitySuggestionFields>
>;

function partialMatch(actual: unknown, expected: unknown): boolean {
  if (
    expected !== null &&
    typeof expected === "object" &&
    !Array.isArray(expected)
  ) {
    if (actual === null || typeof actual !== "object" || Array.isArray(actual)) {
      return false;
    }
    return Object.entries(expected).every(([field, value]) =>
      partialMatch((actual as Record<string, unknown>)[field], value),
    );
  }
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function matchesAlias(
  opportunity: Opportunity,
  alias: OpportunitySuggestionFields,
): boolean {
  return Object.keys(alias).length > 0 && partialMatch(opportunity.fields, alias);
}

export class ReplayOpportunityAnalyzer implements OpportunityAnalyzer {
  constructor(
    private readonly catalog: ReplayAnalysisCatalog,
    private readonly opportunityAliases: ReplayOpportunityAliasCatalog = {},
  ) {}

  async analyze(input: AnalysisContext): Promise<AnalysisResult> {
    const latestSegment = input.recentSegments.at(-1);
    const segmentId = latestSegment?.id;
    const providerSegmentId = latestSegment
      ? providerTranscriptSegmentId(latestSegment.sessionId, latestSegment.id)
      : undefined;
    const variants = providerSegmentId ? this.catalog[providerSegmentId] : undefined;
    if (!variants) {
      throw new Error(`Replay analysis fixture missing for segment: ${segmentId ?? "none"}`);
    }
    const result =
      input.mode === "incremental"
        ? variants.incremental
        : input.currentOpportunities.length === 0
          ? variants.reconcile.empty
          : variants.reconcile.populated;
    const cloned = structuredClone(result);
    for (const suggestion of cloned.suggestions) {
      const logicalTarget = suggestion.targetOpportunityId;
      if (
        logicalTarget === null ||
        input.currentOpportunities.some(({ id }) => id === logicalTarget)
      ) {
        continue;
      }
      const alias = this.opportunityAliases[logicalTarget];
      if (!alias) continue;
      const matches = input.currentOpportunities.filter((opportunity) =>
        matchesAlias(opportunity, alias),
      );
      if (matches.length === 0) {
        const hasTrustedCustomer = input.recentSegments.some(
          ({ role }) => role === "customer",
        );
        if (input.currentOpportunities.length === 0 && !hasTrustedCustomer) {
          continue;
        }
        throw new Error(`Replay target ${logicalTarget} not found`);
      }
      if (matches.length > 1) {
        throw new Error(`Replay target ${logicalTarget} is ambiguous`);
      }
      suggestion.targetOpportunityId = matches[0]!.id;
    }
    if (latestSegment && providerSegmentId !== segmentId) {
      for (const suggestion of cloned.suggestions) {
        for (const [field, ids] of Object.entries(suggestion.evidence)) {
          if (!ids) continue;
          suggestion.evidence[field as keyof typeof suggestion.evidence] = ids.map(
            (id) => namespacedTranscriptSegmentId(latestSegment.sessionId, id),
          );
        }
      }
    }
    return cloned;
  }
}
