import type { SttProvider, TranscriptEvent } from "./types";

export type TimedTranscriptEvent =
  | TranscriptEvent
  | { event: TranscriptEvent; delayMs?: number };

function isTimedEvent(
  value: TimedTranscriptEvent,
): value is { event: TranscriptEvent; delayMs?: number } {
  return "event" in value;
}

export class ReplaySttProvider implements SttProvider {
  constructor(private readonly fixture: readonly TimedTranscriptEvent[]) {}

  async *transcribeFile(input: {
    sessionId: string;
    file: File;
  }): AsyncIterable<TranscriptEvent> {
    void input.file;
    for (const entry of this.fixture) {
      const event = isTimedEvent(entry) ? entry.event : entry;
      const delayMs = isTimedEvent(entry) ? (entry.delayMs ?? 0) : 0;
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      if (event.type === "final") {
        yield {
          type: "final",
          segment: structuredClone({
            ...event.segment,
            sessionId: input.sessionId,
          }),
        };
      } else {
        yield structuredClone(event);
      }
    }
  }
}
