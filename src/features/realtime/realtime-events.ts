export type RealtimeTranscriptionEvent =
  | {
      type: "delta";
      itemId: string;
      delta: string;
    }
  | {
      type: "completed";
      itemId: string;
      transcript: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseRealtimeTranscriptionEvent(
  value: unknown,
): RealtimeTranscriptionEvent | null {
  if (!isRecord(value) || typeof value.item_id !== "string" || value.item_id.length === 0) {
    return null;
  }
  if (
    value.type === "conversation.item.input_audio_transcription.delta" &&
    typeof value.delta === "string"
  ) {
    return { type: "delta", itemId: value.item_id, delta: value.delta };
  }
  if (
    value.type === "conversation.item.input_audio_transcription.completed" &&
    typeof value.transcript === "string"
  ) {
    return {
      type: "completed",
      itemId: value.item_id,
      transcript: value.transcript,
    };
  }
  return null;
}

export function realtimeSegmentId(sessionId: string, itemId: string): string {
  return `realtime:${sessionId}:${itemId}`;
}
