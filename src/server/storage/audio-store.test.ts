import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  AudioRangeError,
  LocalAudioStore,
  validateAudioFile,
} from "./audio-store";

const roots: string[] = [];

async function store() {
  const root = await mkdtemp(path.join(tmpdir(), "crm-audio-"));
  roots.push(root);
  return { root, store: new LocalAudioStore(root) };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("audio validation and storage", () => {
  it.each([
    ["call.mp3", "audio/mpeg", "mp3"],
    ["call.wav", "audio/wav", "wav"],
    ["call.m4a", "audio/mp4", "m4a"],
  ])("accepts %s with a consistent MIME", (name, type, extension) => {
    expect(validateAudioFile(new File([new Uint8Array([1])], name, { type }))).toMatchObject({
      extension,
      mimeType: type,
    });
  });

  it("rejects MIME-extension mismatches, oversize files, and known duration over ten minutes", () => {
    expect(() =>
      validateAudioFile(new File([new Uint8Array([1])], "call.mp3", { type: "audio/wav" })),
    ).toThrow(/extension/i);

    const oversized = new File([new Uint8Array(25 * 1024 * 1024 + 1)], "call.mp3", {
      type: "audio/mpeg",
    });
    expect(() => validateAudioFile(oversized)).toThrow(/25 MB/);

    expect(() =>
      validateAudioFile(
        new File([new Uint8Array([1])], "call.m4a", { type: "audio/mp4" }),
        601,
      ),
    ).toThrow(/10 minutes/);
  });

  it("never derives a path from request-controlled names or traversal session ids", async () => {
    const target = await store();
    expect(
      validateAudioFile(
        new File([new Uint8Array([1])], "../../outside.mp3", {
          type: "audio/mpeg",
        }),
      ).extension,
    ).toBe("mp3");
    await expect(
      target.store.save("../escape", "audio/mpeg", new Uint8Array([1])),
    ).rejects.toThrow(/session/i);

    const saved = await target.store.save("session-1", "audio/mpeg", new Uint8Array([1, 2]));
    expect(saved.path).toBe("data/audio/session-1.mp3");
    expect(Array.from(await readFile(path.join(target.root, "session-1.mp3")))).toEqual([1, 2]);
  });

  it("serves full audio and strict single byte ranges with exact headers", async () => {
    const target = await store();
    await target.store.save("session-1", "audio/wav", new Uint8Array([0, 1, 2, 3, 4, 5]));

    const full = await target.store.open("session-1", null);
    expect(full.status).toBe(200);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("content-length")).toBe("6");
    expect(full.headers.get("content-type")).toBe("audio/wav");
    expect(Array.from(new Uint8Array(await new Response(full.stream).arrayBuffer()))).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);

    const partial = await target.store.open("session-1", "bytes=2-4");
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe("bytes 2-4/6");
    expect(partial.headers.get("content-length")).toBe("3");
    expect(Array.from(new Uint8Array(await new Response(partial.stream).arrayBuffer()))).toEqual([
      2, 3, 4,
    ]);
  });

  it("serializes concurrent different-format saves so the last save remains readable", async () => {
    const target = await store();
    await Promise.all([
      target.store.save("session-1", "audio/mpeg", new Uint8Array([1, 2])),
      target.store.save("session-1", "audio/wav", new Uint8Array([3, 4, 5])),
    ]);

    const opened = await target.store.open("session-1", null);
    expect(opened.headers.get("content-type")).toBe("audio/wav");
    expect(
      Array.from(new Uint8Array(await new Response(opened.stream).arrayBuffer())),
    ).toEqual([3, 4, 5]);
  });

  it.each(["bytes=10-20", "bytes=0-1,3-4", "items=0-1", "bytes=bad"])(
    "rejects malformed or unsatisfiable range %s",
    async (range) => {
      const target = await store();
      await target.store.save("session-1", "audio/mpeg", new Uint8Array([0, 1, 2]));
      await expect(target.store.open("session-1", range)).rejects.toMatchObject({
        name: AudioRangeError.name,
        size: 3,
      });
    },
  );
});
