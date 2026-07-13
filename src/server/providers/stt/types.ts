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

export function namespacedTranscriptSegmentId(
  sessionId: string,
  providerSegmentId: string,
): string {
  const prefix = `${sessionId}:stt:`;
  return providerSegmentId.startsWith(prefix)
    ? providerSegmentId
    : `${prefix}${encodeURIComponent(providerSegmentId)}`;
}

export function providerTranscriptSegmentId(
  sessionId: string,
  segmentId: string,
): string {
  const prefix = `${sessionId}:stt:`;
  if (!segmentId.startsWith(prefix)) return segmentId;
  try {
    return decodeURIComponent(segmentId.slice(prefix.length));
  } catch {
    return segmentId;
  }
}
