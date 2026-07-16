import type { TranscriptSegment } from "@/lib/domain/types";

export type InferredSpeakerRole = "sales" | "customer" | "unknown";
export type SpeakerRoleConfidence = "high" | "medium" | "low";

export interface SpeakerRoleInference {
  speaker: string;
  role: InferredSpeakerRole;
  confidence: SpeakerRoleConfidence;
  evidenceSegmentIds: string[];
  reason: string;
}

export interface SpeakerRoleClassifier {
  classify(
    segments: readonly TranscriptSegment[],
  ): Promise<SpeakerRoleInference[]>;
}
