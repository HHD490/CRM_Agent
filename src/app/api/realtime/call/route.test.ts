import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

const originalKey = process.env.OPENAI_API_KEY;
const originalModel = process.env.REALTIME_TRANSCRIPTION_MODEL;

afterEach(() => {
  process.env.OPENAI_API_KEY = originalKey;
  process.env.REALTIME_TRANSCRIPTION_MODEL = originalModel;
  vi.restoreAllMocks();
});

describe("POST /api/realtime/call", () => {
  it("proxies raw SDP into a transcription session without returning the API key", async () => {
    process.env.OPENAI_API_KEY = "sk-super-secret";
    delete process.env.REALTIME_TRANSCRIPTION_MODEL;
    const provider = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("v=0\r\no=provider-answer", {
        status: 201,
        headers: { "content-type": "application/sdp" },
      }),
    );

    const response = await POST(new Request("http://test/api/realtime/call", {
      method: "POST",
      headers: { "content-type": "application/sdp" },
      body: "v=0\r\no=browser-offer",
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/sdp");
    const responseText = await response.text();
    expect(responseText).toBe("v=0\r\no=provider-answer");
    expect(provider).toHaveBeenCalledTimes(1);
    const [url, init] = provider.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/realtime/calls");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer sk-super-secret");
    const form = init?.body as FormData;
    expect(typeof form.get("sdp")).toBe("string");
    expect(form.get("sdp")).toBe("v=0\r\no=browser-offer");
    expect(typeof form.get("session")).toBe("string");
    const session = JSON.parse(form.get("session") as string);
    expect(session).toMatchObject({
      type: "transcription",
      audio: {
        input: {
          noise_reduction: { type: expect.any(String) },
          transcription: { model: "gpt-4o-transcribe", language: "zh" },
          turn_detection: { type: "server_vad" },
        },
      },
    });
    expect(JSON.stringify(session)).not.toContain("gpt-4o-transcribe-diarize");
    expect(responseText.includes("sk-super-secret")).toBe(false);
  });

  it("accepts the compatibility JSON SDP wrapper", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    const provider = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("answer"));
    const response = await POST(new Request("http://test/api/realtime/call", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sdp: "v=0\r\no=json-offer" }),
    }));
    expect(response.status).toBe(200);
    const form = provider.mock.calls[0]?.[1]?.body as FormData;
    expect(typeof form.get("sdp")).toBe("string");
    expect(form.get("sdp")).toContain("json-offer");
  });

  it("returns a sanitized common error for provider failures", async () => {
    process.env.OPENAI_API_KEY = "sk-must-not-leak";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ error: { message: "provider account secret detail" } }, { status: 401 }),
    );
    const response = await POST(new Request("http://test/api/realtime/call", {
      method: "POST",
      headers: { "content-type": "application/sdp" },
      body: "v=0\r\no=offer",
    }));
    expect(response.status).toBe(502);
    const serialized = await response.text();
    expect(JSON.parse(serialized)).toEqual({
      error: {
        code: "realtime_provider_error",
        message: "实时转写连接暂时不可用",
        retryable: true,
      },
    });
    expect(serialized).not.toContain("provider account secret detail");
    expect(serialized).not.toContain("sk-must-not-leak");
  });

  it("rejects malformed input before calling the provider", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    const provider = vi.spyOn(globalThis, "fetch");
    const response = await POST(new Request("http://test/api/realtime/call", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ offer: "wrong key" }),
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: expect.objectContaining({ code: "validation_error", retryable: false }),
    });
    expect(provider).not.toHaveBeenCalled();
  });
});
