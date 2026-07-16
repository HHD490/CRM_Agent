import { z } from "zod";

import type { TranscriptSegment } from "@/lib/domain/types";

import type {
  SpeakerRoleClassifier,
  SpeakerRoleInference,
} from "./types";

export interface SpeakerRoleChatRequest {
  model: string;
  messages: Array<{ role: "system" | "user"; content: string }>;
  response_format: { type: "json_object" };
  temperature: number;
  max_tokens: number;
  thinking: { type: "enabled" | "disabled" };
}

interface SpeakerRoleChatResponse {
  choices?: Array<{
    finish_reason?: unknown;
    message?: { content?: unknown };
  }>;
}

export interface SpeakerRoleChatClient {
  chat: {
    completions: {
      create(
        input: SpeakerRoleChatRequest,
      ): PromiseLike<SpeakerRoleChatResponse>;
    };
  };
}

export interface SpeakerRoleClassifierOptions {
  maxTokens?: number;
  maxSegmentsPerSpeaker?: number;
  thinking?: "enabled" | "disabled";
}

const responseSchema = z
  .object({
    mappings: z.array(
      z
        .object({
          speaker: z.string().trim().min(1),
          role: z.enum(["sales", "customer", "unknown"]),
          confidence: z.enum(["high", "medium", "low"]),
          evidenceSegmentIds: z.array(z.string().trim().min(1)),
          reason: z.string().trim().min(1),
        })
        .strict(),
    ),
  })
  .strict();

const systemPrompt = `You classify diarized speakers in a CRM sales conversation.

Return exactly one mapping for every supplied speaker and no extra speakers.
- sales: the vendor-side person who discovers needs, presents a product, confirms details, proposes demos or follows up.
- customer: the buyer-side person who states business needs, budget, procurement intent, timing, constraints, approvals or acceptance of next steps.
- unknown: evidence is insufficient or the speaker is neither role.

Use only supplied transcript segments. Evidence IDs must belong to the mapped speaker. Use high confidence only when multiple explicit utterances make the role clear. Never infer a role from speaker numbering or speaking order.

Return only JSON with this shape:
{"mappings":[{"speaker":"speaker_0","role":"sales","confidence":"high","evidenceSegmentIds":["segment-id"],"reason":"brief factual reason"}]}`;

function representativeSegments(
  segments: readonly TranscriptSegment[],
  maxSegmentsPerSpeaker: number | undefined,
): TranscriptSegment[] {
  if (!maxSegmentsPerSpeaker || maxSegmentsPerSpeaker < 1) return [...segments];

  const bySpeaker = new Map<string, TranscriptSegment[]>();
  for (const segment of segments) {
    const speakerSegments = bySpeaker.get(segment.speaker) ?? [];
    speakerSegments.push(segment);
    bySpeaker.set(segment.speaker, speakerSegments);
  }

  const selectedIds = new Set<string>();
  for (const speakerSegments of bySpeaker.values()) {
    if (speakerSegments.length <= maxSegmentsPerSpeaker) {
      for (const segment of speakerSegments) selectedIds.add(segment.id);
      continue;
    }
    const headCount = Math.ceil(maxSegmentsPerSpeaker / 2);
    const tailCount = maxSegmentsPerSpeaker - headCount;
    for (const segment of speakerSegments.slice(0, headCount)) {
      selectedIds.add(segment.id);
    }
    if (tailCount > 0) {
      for (const segment of speakerSegments.slice(-tailCount)) {
        selectedIds.add(segment.id);
      }
    }
  }
  return segments.filter(({ id }) => selectedIds.has(id));
}

function parseResponse(
  content: unknown,
  segments: readonly TranscriptSegment[],
): SpeakerRoleInference[] {
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Speaker role classifier returned empty output");
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error("Speaker role classifier returned malformed JSON", {
      cause: error,
    });
  }
  const parsed = responseSchema.parse(json);
  const expectedSpeakers = [...new Set(segments.map(({ speaker }) => speaker))].sort();
  const actualSpeakers = parsed.mappings.map(({ speaker }) => speaker).sort();
  if (JSON.stringify(actualSpeakers) !== JSON.stringify(expectedSpeakers)) {
    throw new Error("Speaker role classifier returned an incomplete speaker set");
  }

  const segmentOwners = new Map(segments.map(({ id, speaker }) => [id, speaker]));
  for (const mapping of parsed.mappings) {
    if (
      mapping.evidenceSegmentIds.some(
        (segmentId) => segmentOwners.get(segmentId) !== mapping.speaker,
      )
    ) {
      throw new Error("Speaker role evidence belongs to another speaker");
    }
  }
  return parsed.mappings;
}

export class LlmSpeakerRoleClassifier implements SpeakerRoleClassifier {
  constructor(
    private readonly client: SpeakerRoleChatClient,
    private readonly model: string,
    private readonly options: SpeakerRoleClassifierOptions = {},
  ) {}

  async classify(
    segments: readonly TranscriptSegment[],
  ): Promise<SpeakerRoleInference[]> {
    const speakers = new Set(segments.map(({ speaker }) => speaker));
    if (speakers.size < 2) return [];

    const sampledSegments = representativeSegments(
      segments,
      this.options.maxSegmentsPerSpeaker,
    );
    const input = sampledSegments.map((segment) => ({
      id: segment.id,
      speaker: segment.speaker,
      startMs: segment.startMs,
      endMs: segment.endMs,
      text: segment.text,
    }));
    let originalFailure: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.client.chat.completions.create({
          model: this.model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: JSON.stringify({ segments: input }) },
          ],
          response_format: { type: "json_object" },
          temperature: 0,
          max_tokens: this.options.maxTokens ?? 2_048,
          thinking: { type: this.options.thinking ?? "enabled" },
        });
        if (response.choices?.[0]?.finish_reason === "length") {
          throw new Error("Speaker role classifier output exceeded max_tokens");
        }
        return parseResponse(response.choices?.[0]?.message?.content, segments);
      } catch (error) {
        originalFailure ??= error;
      }
    }
    throw new Error("Speaker role classification failed after 2 attempts", {
      cause: originalFailure,
    });
  }
}
