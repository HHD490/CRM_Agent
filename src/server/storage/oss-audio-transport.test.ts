import { describe, expect, it, vi } from "vitest";

import { OssAudioTransport, type OssObjectClient } from "./oss-audio-transport";

describe("OssAudioTransport", () => {
  it("uploads only below the configured prefix and deletes the same object", async () => {
    const put = vi.fn(async () => ({}));
    const remove = vi.fn(async () => ({}));
    const signatureUrlV4 = vi.fn(async () => "https://signed.example/audio.wav");
    const transport = new OssAudioTransport(
      {
        put,
        delete: remove,
        signatureUrlV4,
      } as OssObjectClient,
      "/crm-agent/audio/",
    );

    const uploaded = await transport.upload({
      sessionId: "session-1",
      file: new File([new Uint8Array([1, 2, 3])], "meeting.wav", {
        type: "audio/wav",
      }),
    });

    expect(uploaded.objectKey).toMatch(
      /^crm-agent\/audio\/session-1\/[a-f0-9-]+\.wav$/,
    );
    expect(put).toHaveBeenCalledWith(
      uploaded.objectKey,
      expect.any(Buffer),
      { headers: { "Content-Type": "audio/wav" } },
    );
    expect(signatureUrlV4).toHaveBeenCalledWith(
      "GET",
      7_200,
      undefined,
      uploaded.objectKey,
    );

    await uploaded.cleanup();
    expect(remove).toHaveBeenCalledWith(uploaded.objectKey);
  });
});
