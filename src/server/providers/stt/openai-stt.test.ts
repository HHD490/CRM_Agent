import { describe, expect, it, vi } from "vitest";

import {
  OpenAISttProvider,
  SttOutputError,
  type OpenAISttClient,
} from "./openai-stt";
import type { TranscriptEvent } from "./types";

async function* stream(events: readonly unknown[]): AsyncIterable<unknown> {
  for (const event of events) yield event;
}

async function collect(events: AsyncIterable<TranscriptEvent>) {
  const result: TranscriptEvent[] = [];
  for await (const event of events) result.push(event);
  return result;
}

function fakeClient(events: readonly unknown[]) {
  const create = vi.fn(async () => stream(events));
  return {
    client: {
      audio: { transcriptions: { create } },
    } as unknown as OpenAISttClient,
    create,
  };
}

function fakeWav(): File {
  return new File([new Uint8Array([82, 73, 70, 70])], "demo.wav", {
    type: "audio/wav",
  });
}

describe("OpenAISttProvider", () => {
  it("uses the diarized streaming contract and normalizes only delta and segment events", async () => {
    const fake = fakeClient([
      {
        type: "transcript.text.delta",
        delta: "我们需要",
        segment_id: "seg_1",
      },
      {
        type: "transcript.text.segment",
        id: "seg_1",
        start: 1.2,
        end: 3.4,
        speaker: "A",
        text: "我们需要一套 CRM",
      },
      { type: "transcript.text.done", text: "我们需要一套 CRM" },
    ]);
    const provider = new OpenAISttProvider(fake.client, "configured-stt");

    const events = await collect(
      provider.transcribeFile({ sessionId: "session-1", file: fakeWav() }),
    );

    expect(fake.create).toHaveBeenCalledWith({
      file: expect.any(File),
      model: "configured-stt",
      response_format: "diarized_json",
      chunking_strategy: "auto",
      language: "zh",
      stream: true,
    });
    expect(events).toEqual([
      { type: "partial", text: "我们需要", segmentId: "seg_1" },
      {
        type: "final",
        segment: {
          id: expect.stringContaining("session-1"),
          sessionId: "session-1",
          speaker: "A",
          role: "unknown",
          startMs: 1200,
          endMs: 3400,
          text: "我们需要一套 CRM",
          isFinal: true,
          confidence: null,
        },
      },
    ]);
  });

  it("namespaces provider segment ids deterministically per session", async () => {
    const providerEvent = {
      type: "transcript.text.segment",
      id: "seg_1",
      start: 0,
      end: 1,
      speaker: "B",
      text: "测试",
    };
    const first = new OpenAISttProvider(fakeClient([providerEvent]).client, "m");
    const second = new OpenAISttProvider(fakeClient([providerEvent]).client, "m");

    const [firstEvent] = await collect(
      first.transcribeFile({ sessionId: "session-1", file: fakeWav() }),
    );
    const [sameEvent] = await collect(
      second.transcribeFile({ sessionId: "session-1", file: fakeWav() }),
    );
    const [otherEvent] = await collect(
      new OpenAISttProvider(fakeClient([providerEvent]).client, "m").transcribeFile({
        sessionId: "session-2",
        file: fakeWav(),
      }),
    );

    expect(firstEvent?.type).toBe("final");
    expect(sameEvent?.type).toBe("final");
    expect(otherEvent?.type).toBe("final");
    if (
      firstEvent?.type === "final" &&
      sameEvent?.type === "final" &&
      otherEvent?.type === "final"
    ) {
      expect(sameEvent.segment.id).toBe(firstEvent.segment.id);
      expect(otherEvent.segment.id).not.toBe(firstEvent.segment.id);
    }
  });

  it("rejects malformed provider events instead of persisting ambiguous output", async () => {
    const provider = new OpenAISttProvider(
      fakeClient([
        {
          type: "transcript.text.segment",
          id: "seg_bad",
          start: 3,
          end: 2,
          speaker: "A",
          text: "bad",
        },
      ]).client,
      "m",
    );

    await expect(
      collect(provider.transcribeFile({ sessionId: "session-1", file: fakeWav() })),
    ).rejects.toBeInstanceOf(SttOutputError);
  });

  it("propagates provider failures", async () => {
    const failure = new Error("provider unavailable");
    const create = vi.fn(async () => {
      throw failure;
    });
    const provider = new OpenAISttProvider(
      { audio: { transcriptions: { create } } } as unknown as OpenAISttClient,
      "m",
    );

    await expect(
      collect(provider.transcribeFile({ sessionId: "session-1", file: fakeWav() })),
    ).rejects.toBe(failure);
  });
});
