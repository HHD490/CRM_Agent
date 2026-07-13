import type { TranscriptSegment } from "@/lib/domain/types";

export type TranscriptEvent =
  | { type: "partial"; text: string; segmentId: string | null }
  | { type: "final"; segment: TranscriptSegment };

export interface SttProvider {
  transcribeFile(input: {
    sessionId: string;
    file: File;
  }): AsyncIterable<TranscriptEvent>;
}
