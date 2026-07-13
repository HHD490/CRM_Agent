import type { AnalysisResult } from "@/lib/domain/types";

import type { AnalysisContext, OpportunityAnalyzer } from "./types";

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
    const segmentId = input.recentSegments.at(-1)?.id;
    const variants = segmentId ? this.catalog[segmentId] : undefined;
    if (!variants) {
      throw new Error(`Replay analysis fixture missing for segment: ${segmentId ?? "none"}`);
    }
    const result =
      input.mode === "incremental"
        ? variants.incremental
        : input.currentOpportunities.length === 0
          ? variants.reconcile.empty
          : variants.reconcile.populated;
    return structuredClone(result);
  }
}
