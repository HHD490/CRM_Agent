import type { AnalysisContext } from "@/lib/domain/context";
import type { AnalysisResult } from "@/lib/domain/types";

export type { AnalysisContext } from "@/lib/domain/context";

export interface OpportunityAnalyzer {
  analyze(input: AnalysisContext): Promise<AnalysisResult>;
}
