import {
  namespacedTranscriptSegmentId,
  type TranscriptEvent,
  type SttProvider,
} from "./types";

export interface OpenAISttRequest {
  file: File;
  model: string;
  response_format: "diarized_json";
  chunking_strategy: "auto";
  language: "zh";
  stream: true;
}

export interface OpenAISttClient {
  audio: {
    transcriptions: {
      create(input: OpenAISttRequest): PromiseLike<AsyncIterable<unknown>>;
    };
  };
}

export class SttOutputError extends Error {
  override readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "SttOutputError";
    this.cause = cause;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function outputError(message: string, value: unknown): SttOutputError {
  return new SttOutputError(message, value);
}

export class OpenAISttProvider implements SttProvider {
  constructor(
    private readonly client: OpenAISttClient,
    private readonly model: string,
  ) {}

  async *transcribeFile(input: {
    sessionId: string;
    file: File;
  }): AsyncIterable<TranscriptEvent> {
    const providerEvents = await this.client.audio.transcriptions.create({
      file: input.file,
      model: this.model,
      response_format: "diarized_json",
      chunking_strategy: "auto",
      language: "zh",
      stream: true,
    });

    if (!providerEvents || typeof providerEvents[Symbol.asyncIterator] !== "function") {
      throw outputError("OpenAI transcription did not return an event stream", providerEvents);
    }

    for await (const value of providerEvents) {
      if (!isRecord(value) || typeof value.type !== "string") {
        throw outputError("OpenAI transcription returned a malformed event", value);
      }

      if (value.type === "transcript.text.delta") {
        if (
          typeof value.delta !== "string" ||
          (value.segment_id !== undefined && typeof value.segment_id !== "string")
        ) {
          throw outputError("OpenAI transcription returned a malformed delta", value);
        }
        yield {
          type: "partial",
          text: value.delta,
          segmentId: value.segment_id ?? null,
        };
        continue;
      }

      if (value.type === "transcript.text.done") {
        if (typeof value.text !== "string") {
          throw outputError("OpenAI transcription returned a malformed done event", value);
        }
        continue;
      }

      if (value.type === "transcript.text.segment") {
        if (
          !nonEmptyString(value.id) ||
          !nonEmptyString(value.speaker) ||
          !nonEmptyString(value.text) ||
          !finiteNumber(value.start) ||
          !finiteNumber(value.end) ||
          value.start < 0 ||
          value.end < value.start
        ) {
          throw outputError("OpenAI transcription returned a malformed segment", value);
        }
        yield {
          type: "final",
          segment: {
            id: namespacedTranscriptSegmentId(input.sessionId, value.id),
            sessionId: input.sessionId,
            speaker: value.speaker,
            role: "unknown",
            startMs: Math.round(value.start * 1_000),
            endMs: Math.round(value.end * 1_000),
            text: value.text,
            isFinal: true,
            confidence: null,
          },
        };
        continue;
      }

      throw outputError(`Unsupported OpenAI transcription event: ${value.type}`, value);
    }
  }
}
