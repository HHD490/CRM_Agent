import type { AnalysisResult } from "@/lib/domain/types";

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

export class ReplayOpportunityAnalyzer implements OpportunityAnalyzer {
  constructor(
    private readonly catalog: ReplayAnalysisCatalog,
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
