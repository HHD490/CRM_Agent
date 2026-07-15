import { SttOutputError } from "./openai-stt";
import type { Confidence } from "@/lib/domain/types";
import {
  namespacedTranscriptSegmentId,
  type TranscriptEvent,
  type SttProvider,
} from "./types";
import type { RemoteAudioTransport } from "@/server/storage/oss-audio-transport";

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

interface RecordValue {
  [key: string]: unknown;
}

interface BailianSentence {
  id: string;
  speaker: string;
  text: string;
  startMs: number;
  endMs: number;
  confidence: Confidence | null;
}

export interface BailianSttOptions {
  apiKey: string;
  apiHost: string;
  model: string;
  speakerCount: number;
  audioTransport: RemoteAudioTransport;
  fetchImpl?: FetchLike;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

function isRecord(value: unknown): value is RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function confidenceValue(value: unknown): Confidence | null {
  const score = finiteNumber(value);
  if (score === null) return null;
  if (score >= 0.85) return "high";
  if (score >= 0.6) return "medium";
  return "low";
}

function apiOrigin(apiHost: string): string {
  try {
    const value = apiHost.trim();
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    if (url.protocol !== "https:") {
      throw new Error("Bailian API host must use HTTPS");
    }
    return url.origin;
  } catch (error) {
    throw new Error("BAILIAN_API_HOST must be an absolute HTTPS URL", {
      cause: error,
    });
  }
}

function taskOutput(value: unknown): RecordValue {
  if (!isRecord(value) || !isRecord(value.output)) {
    throw new SttOutputError("Bailian returned a malformed task response", value);
  }
  return value.output;
}

function transcriptionUrl(output: RecordValue): string | null {
  if (Array.isArray(output.results)) {
    for (const result of output.results) {
      if (isRecord(result)) {
        const url = stringValue(result.transcription_url);
        if (url) return url;
      }
    }
  }
  if (isRecord(output.result)) {
    return stringValue(output.result.transcription_url);
  }
  return null;
}

function parseSentences(value: unknown): BailianSentence[] {
  if (!isRecord(value) || !Array.isArray(value.transcripts)) {
    throw new SttOutputError(
      "Bailian returned a malformed transcription result",
      value,
    );
  }

  const sentences: BailianSentence[] = [];
  for (const [transcriptIndex, transcript] of value.transcripts.entries()) {
    if (!isRecord(transcript) || !Array.isArray(transcript.sentences)) continue;
    for (const [sentenceIndex, sentence] of transcript.sentences.entries()) {
      if (!isRecord(sentence)) continue;
      const text = stringValue(sentence.text);
      const startMs = finiteNumber(sentence.begin_time);
      const endMs = finiteNumber(sentence.end_time);
      if (!text || startMs === null || endMs === null || startMs < 0 || endMs < startMs) {
        throw new SttOutputError(
          "Bailian returned a malformed transcription sentence",
          sentence,
        );
      }
      const speakerId = sentence.speaker_id;
      const speaker =
        typeof speakerId === "string" || typeof speakerId === "number"
          ? `speaker_${speakerId}`
          : "speaker_0";
      sentences.push({
        id: stringValue(sentence.sentence_id) ?? `${transcriptIndex}-${sentenceIndex}`,
        speaker,
        text,
        startMs: Math.round(startMs),
        endMs: Math.round(endMs),
        confidence: confidenceValue(sentence.confidence),
      });
    }
  }
  sentences.sort((left, right) => left.startMs - right.startMs);
  if (sentences.length === 0) {
    throw new SttOutputError("Bailian transcription contained no sentences", value);
  }
  return sentences;
}

function wait(milliseconds: number): Promise<void> {
  if (milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class BailianSttProvider implements SttProvider {
  private readonly apiHost: string;
  private readonly fetchImpl: FetchLike;
  private readonly pollIntervalMs: number;
  private readonly maxPollAttempts: number;

  constructor(private readonly options: BailianSttOptions) {
    this.apiHost = apiOrigin(options.apiHost);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.maxPollAttempts = options.maxPollAttempts ?? 300;
  }

  private async requestJson(
    url: string,
    init: RequestInit,
    operation: string,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      throw new SttOutputError(`${operation} network request failed`, error);
    }
    if (!response.ok) {
      throw new SttOutputError(
        `${operation} failed with HTTP ${response.status}`,
      );
    }
    try {
      return await response.json();
    } catch (error) {
      throw new SttOutputError(`${operation} returned invalid JSON`, error);
    }
  }

  private async submit(signedUrl: string): Promise<string> {
    const response = await this.requestJson(
      `${this.apiHost}/api/v1/services/audio/asr/transcription`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "Content-Type": "application/json",
          "X-DashScope-Async": "enable",
        },
        body: JSON.stringify({
          model: this.options.model,
          input: { file_urls: [signedUrl] },
          parameters: {
            language_hints: ["zh", "en"],
            diarization_enabled: true,
            speaker_count: this.options.speakerCount,
          },
        }),
      },
      "Bailian task submission",
    );
    const taskId = stringValue(taskOutput(response).task_id);
    if (!taskId) {
      throw new SttOutputError("Bailian task response did not include task_id", response);
    }
    return taskId;
  }

  private async waitForResult(taskId: string): Promise<string> {
    for (let attempt = 0; attempt < this.maxPollAttempts; attempt += 1) {
      if (attempt > 0) await wait(this.pollIntervalMs);
      const response = await this.requestJson(
        `${this.apiHost}/api/v1/tasks/${encodeURIComponent(taskId)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${this.options.apiKey}`,
            "Content-Type": "application/json",
          },
        },
        "Bailian task query",
      );
      const output = taskOutput(response);
      const status = stringValue(output.task_status)?.toUpperCase();
      if (status === "SUCCEEDED") {
        const url = transcriptionUrl(output);
        if (!url) {
          throw new SttOutputError(
            "Bailian completed without a transcription URL",
            response,
          );
        }
        return url;
      }
      if (status === "FAILED" || status === "CANCELED" || status === "CANCELLED") {
        throw new SttOutputError(`Bailian transcription task ${status.toLowerCase()}`);
      }
      if (!status || !["PENDING", "RUNNING", "UNKNOWN"].includes(status)) {
        throw new SttOutputError(`Unsupported Bailian task status: ${status ?? "missing"}`);
      }
    }
    throw new SttOutputError("Bailian transcription task timed out");
  }

  async *transcribeFile(input: {
    sessionId: string;
    file: File;
  }): AsyncIterable<TranscriptEvent> {
    const uploaded = await this.options.audioTransport.upload(input);
    try {
      const taskId = await this.submit(uploaded.signedUrl);
      const resultUrl = await this.waitForResult(taskId);
      const result = await this.requestJson(
        resultUrl,
        { method: "GET" },
        "Bailian transcription download",
      );
      for (const sentence of parseSentences(result)) {
        yield {
          type: "final",
          segment: {
            id: namespacedTranscriptSegmentId(input.sessionId, sentence.id),
            sessionId: input.sessionId,
            speaker: sentence.speaker,
            role: "unknown",
            startMs: sentence.startMs,
            endMs: sentence.endMs,
            text: sentence.text,
            isFinal: true,
            confidence: sentence.confidence,
          },
        };
      }
    } finally {
      await uploaded.cleanup().catch(() => undefined);
    }
  }
}
