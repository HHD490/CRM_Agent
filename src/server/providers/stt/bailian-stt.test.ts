import { describe, expect, it, vi } from "vitest";

import { BailianSttProvider } from "./bailian-stt";

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("BailianSttProvider", () => {
  it("polls an async Fun-ASR task and emits diarized final segments", async () => {
    const cleanup = vi.fn(async () => undefined);
    const upload = vi.fn(async () => ({
      objectKey: "crm-agent/audio/session-1/file.wav",
      signedUrl: "https://oss.example/signed.wav",
      cleanup,
    }));
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ output: { task_id: "task-1", task_status: "PENDING" } }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ output: { task_id: "task-1", task_status: "RUNNING" } }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          output: {
            task_id: "task-1",
            task_status: "SUCCEEDED",
            results: [
              { transcription_url: "https://results.example/transcript.json" },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          transcripts: [
            {
              sentences: [
                {
                  sentence_id: "sentence-1",
                  begin_time: 100,
                  end_time: 900,
                  text: "您好，我们想了解 CRM。",
                  speaker_id: 0,
                  confidence: 0.92,
                },
                {
                  sentence_id: "sentence-2",
                  begin_time: 900,
                  end_time: 1600,
                  text: "大概需要两百个账号。",
                  speaker_id: 1,
                  confidence: 0.8,
                },
              ],
            },
          ],
        }),
      );
    const provider = new BailianSttProvider({
      apiKey: "dashscope-test-key",
      apiHost: "https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
      model: "fun-asr",
      speakerCount: 2,
      audioTransport: { upload },
      fetchImpl,
      pollIntervalMs: 0,
    });

    const events = [];
    for await (const event of provider.transcribeFile({
      sessionId: "session-1",
      file: new File([new Uint8Array([1])], "meeting.wav", {
        type: "audio/wav",
      }),
    })) {
      events.push(event);
    }

    expect(events).toMatchObject([
      {
        type: "final",
        segment: {
          id: "session-1:stt:sentence-1",
          speaker: "speaker_0",
          startMs: 100,
          endMs: 900,
          confidence: "high",
        },
      },
      {
        type: "final",
        segment: {
          id: "session-1:stt:sentence-2",
          speaker: "speaker_1",
          confidence: "medium",
        },
      },
    ]);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/asr/transcription",
    );
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
