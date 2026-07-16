import { describe, expect, it, vi } from "vitest";

import type { TranscriptSegment } from "@/lib/domain/types";

import {
  LlmSpeakerRoleClassifier,
  type SpeakerRoleChatClient,
  type SpeakerRoleChatRequest,
} from "./llm-speaker-role-classifier";

const segments: TranscriptSegment[] = [
  {
    id: "sales-1",
    sessionId: "session-1",
    speaker: "speaker_0",
    role: "unknown",
    startMs: 0,
    endMs: 1_000,
    text: "我先了解一下贵司的需求。",
    isFinal: true,
    confidence: "high",
  },
  {
    id: "customer-1",
    sessionId: "session-1",
    speaker: "speaker_1",
    role: "unknown",
    startMs: 1_100,
    endMs: 2_000,
    text: "我们计划采购 CRM，预算三十万。",
    isFinal: true,
    confidence: "high",
  },
];

function client(content: unknown): SpeakerRoleChatClient {
  return {
    chat: {
      completions: {
        create: vi.fn(async () => ({
          choices: [{ message: { content } }],
        })),
      },
    },
  };
}

function segment(
  id: string,
  speaker: string,
  startMs: number,
): TranscriptSegment {
  return {
    id,
    sessionId: "session-1",
    speaker,
    role: "unknown",
    startMs,
    endMs: startMs + 500,
    text: `${speaker} 的第 ${id} 条话`,
    isFinal: true,
    confidence: "high",
  };
}

describe("LlmSpeakerRoleClassifier", () => {
  it("returns validated role mappings with same-speaker evidence", async () => {
    const classifier = new LlmSpeakerRoleClassifier(
      client(JSON.stringify({
        mappings: [
          {
            speaker: "speaker_0",
            role: "sales",
            confidence: "high",
            evidenceSegmentIds: ["sales-1"],
            reason: "主动了解客户需求",
          },
          {
            speaker: "speaker_1",
            role: "customer",
            confidence: "high",
            evidenceSegmentIds: ["customer-1"],
            reason: "表达采购计划和预算",
          },
        ],
      })),
      "model-1",
    );

    await expect(classifier.classify(segments)).resolves.toEqual([
      expect.objectContaining({ speaker: "speaker_0", role: "sales" }),
      expect.objectContaining({ speaker: "speaker_1", role: "customer" }),
    ]);
  });

  it("rejects mappings whose evidence belongs to another speaker", async () => {
    const classifier = new LlmSpeakerRoleClassifier(
      client(JSON.stringify({
        mappings: [
          {
            speaker: "speaker_0",
            role: "sales",
            confidence: "high",
            evidenceSegmentIds: ["customer-1"],
            reason: "错误证据",
          },
          {
            speaker: "speaker_1",
            role: "customer",
            confidence: "high",
            evidenceSegmentIds: ["customer-1"],
            reason: "表达采购计划",
          },
        ],
      })),
      "model-1",
    );

    await expect(classifier.classify(segments)).rejects.toThrow(
      /classification failed after 2 attempts/,
    );
  });

  it("uses representative speaker samples and disables thinking in low-cost mode", async () => {
    const manySegments = Array.from({ length: 12 }, (_, index) => [
      segment(`sales-${index}`, "speaker_0", index * 1_000),
      segment(`customer-${index}`, "speaker_1", index * 1_000 + 500),
    ]).flat();
    const create = vi.fn(async (request: SpeakerRoleChatRequest) => {
      void request;
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              mappings: [
                {
                  speaker: "speaker_0",
                  role: "sales",
                  confidence: "medium",
                  evidenceSegmentIds: ["sales-0"],
                  reason: "主动提问",
                },
                {
                  speaker: "speaker_1",
                  role: "customer",
                  confidence: "medium",
                  evidenceSegmentIds: ["customer-0"],
                  reason: "回答需求",
                },
              ],
            }),
          },
        }],
      };
    });
    const classifier = new LlmSpeakerRoleClassifier(
      { chat: { completions: { create } } },
      "deepseek-v4-flash",
      {
        maxTokens: 768,
        maxSegmentsPerSpeaker: 8,
        thinking: "disabled",
      },
    );

    await classifier.classify(manySegments);

    const request = create.mock.calls[0]?.[0];
    const userMessage = request?.messages.find(({ role }) => role === "user");
    const payload = JSON.parse(userMessage?.content ?? "{}") as {
      segments?: TranscriptSegment[];
    };
    expect(payload.segments).toHaveLength(16);
    expect(payload.segments?.map(({ id }) => id)).toEqual([
      "sales-0", "customer-0",
      "sales-1", "customer-1",
      "sales-2", "customer-2",
      "sales-3", "customer-3",
      "sales-8", "customer-8",
      "sales-9", "customer-9",
      "sales-10", "customer-10",
      "sales-11", "customer-11",
    ]);
    expect(request).toEqual(expect.objectContaining({
      model: "deepseek-v4-flash",
      max_tokens: 768,
      thinking: { type: "disabled" },
    }));
  });
});
