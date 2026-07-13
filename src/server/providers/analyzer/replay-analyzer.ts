import type { AnalysisResult } from "@/lib/domain/types";

import type { AnalysisContext, OpportunityAnalyzer } from "./types";

export class ReplayOpportunityAnalyzer implements OpportunityAnalyzer {
  constructor(
    private readonly analysisBySegmentId: Readonly<Record<string, AnalysisResult>>,
  ) {}

  async analyze(input: AnalysisContext): Promise<AnalysisResult> {
    const segmentId = input.recentSegments.at(-1)?.id;
    const result = segmentId ? this.analysisBySegmentId[segmentId] : undefined;
    if (!result) {
      throw new Error(`Replay analysis fixture missing for segment: ${segmentId ?? "none"}`);
    }
    return structuredClone(result);
  }
}
