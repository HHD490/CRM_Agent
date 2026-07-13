import { StrictMode, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  useRealtimeTranscription,
  type RealtimeDataChannel,
  type RealtimeEnvironment,
  type RealtimeMediaRecorder,
  type RealtimeMediaStream,
  type RealtimePeerConnection,
} from "./useRealtimeTranscription";

type Listener = (event: unknown) => void;

class EventSource {
  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.listeners.get(type) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: unknown = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeChannel extends EventSource implements RealtimeDataChannel {
  closed = false;

  close(): void {
    this.closed = true;
  }

  message(event: unknown): void {
    this.emit("message", { data: JSON.stringify(event) });
  }

  remoteClose(): void {
    this.emit("close");
  }
}

class FakePeer extends EventSource implements RealtimePeerConnection {
  readonly channel = new FakeChannel();
  connectionState = "new";
  closed = false;
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;

  addTrack(): void {}

  createDataChannel(): RealtimeDataChannel {
    return this.channel;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: "v=0\r\no=fake-offer" };
  }

  async setLocalDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = description;
  }

  async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = description;
  }

  close(): void {
    this.closed = true;
    this.connectionState = "closed";
  }

  disconnect(state = "failed"): void {
    this.connectionState = state;
    this.emit("connectionstatechange");
  }
}

class FakeRecorder extends EventSource implements RealtimeMediaRecorder {
  state = "inactive";

  constructor(readonly mimeType: string) {
    super();
  }

  start(): void {
    this.state = "recording";
  }

  stop(): void {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.emit("dataavailable", {
      data: new Blob([new Uint8Array([1, 2, 3])], { type: this.mimeType }),
    });
    this.emit("stop");
  }
}

function response(body: unknown, status = 200, headers?: HeadersInit): Response {
  return typeof body === "string"
    ? new Response(body, { status, headers })
    : Response.json(body, { status, headers });
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function trackedStream() {
  const stop = vi.fn();
  const stream: RealtimeMediaStream = { getTracks: () => [{ stop }] };
  return { stream, stop };
}

function createHarness(options: {
  supportedMimes?: string[];
  fetch?: RealtimeEnvironment["fetch"];
  now?: () => number;
  missing?: "microphone" | "webrtc" | "recorder";
} = {}) {
  const peers: FakePeer[] = [];
  const recorders: Array<{ recorder: FakeRecorder; requestedMime?: string }> = [];
  const stoppedTracks: Array<ReturnType<typeof vi.fn>> = [];
  const fetch = options.fetch ?? vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/realtime/call")) {
      return response("v=0\r\no=fake-answer", 200, { "content-type": "application/sdp" });
    }
    return response({ sessionId: "session-1", transcript: [], opportunities: [] });
  });
  const supported = new Set(options.supportedMimes ?? ["audio/webm;codecs=opus"]);
  const environment: RealtimeEnvironment = {
    fetch,
    now: options.now ?? (() => Date.now()),
    getUserMedia:
      options.missing === "microphone"
        ? undefined
        : async () => {
            const stop = vi.fn();
            stoppedTracks.push(stop);
            return {
              getTracks: () => [{ stop }],
            } satisfies RealtimeMediaStream;
          },
    createPeerConnection:
      options.missing === "webrtc"
        ? undefined
        : () => {
            const peer = new FakePeer();
            peers.push(peer);
            return peer;
          },
    createMediaRecorder:
      options.missing === "recorder"
        ? undefined
        : (_stream, mimeType) => {
            const recorder = new FakeRecorder(mimeType ?? "audio/webm");
            recorders.push({ recorder, requestedMime: mimeType });
            return recorder;
          },
    isMediaRecorderTypeSupported: (mimeType) => supported.has(mimeType),
  };
  return { environment, fetch, peers, recorders, stoppedTracks };
}

function emitDelta(peer: FakePeer, itemId: string, delta: string): void {
  peer.channel.message({
    type: "conversation.item.input_audio_transcription.delta",
    item_id: itemId,
    delta,
  });
}

function emitCompleted(peer: FakePeer, itemId: string, transcript: string): void {
  peer.channel.message({
    type: "conversation.item.input_audio_transcription.completed",
    item_id: itemId,
    transcript,
  });
}

function segmentCalls(fetch: ReturnType<typeof vi.fn>) {
  return fetch.mock.calls.filter(([input]) => String(input).endsWith("/segments"));
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useRealtimeTranscription", () => {
  it.each(["ended", "disconnected", "failed"])(
    "does not start a reloaded terminal %s session",
    async (sessionStatus) => {
      const harness = createHarness();
      const { result } = renderHook(() =>
        useRealtimeTranscription({
          sessionId: "session-1",
          sessionStatus,
          environment: harness.environment,
        }),
      );

      await act(() => result.current.start());

      expect(result.current.status).toBe("idle");
      expect(harness.peers).toHaveLength(0);
      expect(harness.fetch).not.toHaveBeenCalled();
    },
  );

  it("cancels a connecting generation stopped during getUserMedia", async () => {
    const media = deferred<RealtimeMediaStream>();
    const track = trackedStream();
    const harness = createHarness();
    harness.environment.getUserMedia = () => media.promise;
    const { result } = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
    );

    let starting!: Promise<void>;
    act(() => { starting = result.current.start(); });
    await flushMicrotasks();
    expect(result.current.status).toBe("connecting");
    await act(() => result.current.stop());
    expect(result.current.status).toBe("stopped");

    await act(async () => {
      media.resolve(track.stream);
      await starting;
    });
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(harness.peers).toHaveLength(0);
    expect((harness.fetch as ReturnType<typeof vi.fn>).mock.calls.some(
      ([input]) => String(input).endsWith("/realtime/call"),
    )).toBe(false);
    expect(result.current.status).toBe("stopped");
  });

  it("cancels a connecting generation stopped during SDP exchange", async () => {
    const answer = deferred<Response>();
    const fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> =>
      String(input).endsWith("/realtime/call")
        ? answer.promise
        : response({ sessionId: "session-1" }),
    );
    const harness = createHarness({ fetch });
    const { result } = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
    );

    let starting!: Promise<void>;
    act(() => { starting = result.current.start(); });
    await flushMicrotasks();
    expect(harness.peers).toHaveLength(1);
    await act(() => result.current.stop());
    expect(harness.peers[0]?.closed).toBe(true);
    expect(result.current.status).toBe("stopped");

    await act(async () => {
      answer.resolve(response("answer"));
      await starting;
    });
    expect(harness.recorders[0]?.recorder.state).toBe("inactive");
    expect(result.current.status).toBe("stopped");
  });

  it("disposes unpublished media when unmounted during connect", async () => {
    const media = deferred<RealtimeMediaStream>();
    const track = trackedStream();
    const harness = createHarness();
    harness.environment.getUserMedia = () => media.promise;
    const hook = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
    );
    let starting!: Promise<void>;
    act(() => { starting = hook.result.current.start(); });
    await flushMicrotasks();
    hook.unmount();

    media.resolve(track.stream);
    await starting;
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(harness.peers).toHaveLength(0);
  });

  it("lets only the newest repeated start publish resources", async () => {
    const firstMedia = deferred<RealtimeMediaStream>();
    const secondMedia = deferred<RealtimeMediaStream>();
    const firstTrack = trackedStream();
    const secondTrack = trackedStream();
    let calls = 0;
    const harness = createHarness();
    harness.environment.getUserMedia = () => {
      calls += 1;
      return calls === 1 ? firstMedia.promise : secondMedia.promise;
    };
    const { result } = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
    );

    let firstStart!: Promise<void>;
    let secondStart!: Promise<void>;
    act(() => { firstStart = result.current.start(); });
    await flushMicrotasks();
    act(() => { secondStart = result.current.start(); });
    await flushMicrotasks();

    await act(async () => {
      secondMedia.resolve(secondTrack.stream);
      await secondStart;
    });
    expect(result.current.status).toBe("connected");
    expect(harness.peers).toHaveLength(1);

    await act(async () => {
      firstMedia.resolve(firstTrack.stream);
      await firstStart;
    });
    expect(firstTrack.stop).toHaveBeenCalledTimes(1);
    expect(secondTrack.stop).not.toHaveBeenCalled();
    expect(harness.peers).toHaveLength(1);
    expect(result.current.status).toBe("connected");
  });

  it("handles a genuine channel close after StrictMode setup cleanup", async () => {
    const harness = createHarness();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StrictMode>{children}</StrictMode>
    );
    const { result } = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
      { wrapper },
    );
    await act(() => result.current.start());
    act(() => harness.peers[0]!.channel.remoteClose());
    await flushMicrotasks();
    expect(result.current.status).toBe("disconnected");
    expect(harness.peers[0]?.closed).toBe(true);
  });

  it("handles a genuine channel close after a session change", async () => {
    const harness = createHarness();
    const hook = renderHook(
      ({ sessionId }) => useRealtimeTranscription({ sessionId, environment: harness.environment }),
      { initialProps: { sessionId: "session-1" } },
    );
    await act(() => hook.result.current.start());
    hook.rerender({ sessionId: "session-2" });
    await flushMicrotasks();
    await act(() => hook.result.current.start());
    act(() => harness.peers.at(-1)!.channel.remoteClose());
    await flushMicrotasks();
    expect(hook.result.current.status).toBe("disconnected");
    expect(harness.peers.at(-1)?.closed).toBe(true);
  });

  it("does not apply an old in-flight segment to a newly rendered session", async () => {
    vi.useFakeTimers();
    const oldSegment = deferred<Response>();
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/segments")) {
        const body = JSON.parse(String(init?.body)) as { sessionId: string };
        return body.sessionId === "session-old"
          ? oldSegment.promise
          : response({ marker: "new-segment" });
      }
      return response({ marker: "other" });
    });
    const harness = createHarness({ fetch });
    const oldApplied: Array<{ sequence: number; projection: unknown }> = [];
    const newApplied: Array<{ sequence: number; projection: unknown }> = [];
    const initialProps: { sessionId: string; target: "old" | "new" } = {
      sessionId: "session-old",
      target: "old",
    };
    const hook = renderHook(
      ({ sessionId, target }: { sessionId: string; target: "old" | "new" }) =>
        useRealtimeTranscription({
          sessionId,
          environment: harness.environment,
          onProjection: ({ sequence, projection }) => {
            (target === "old" ? oldApplied : newApplied).push({ sequence, projection });
          },
        }),
      { initialProps },
    );
    await act(() => hook.result.current.start());
    act(() => emitCompleted(harness.peers[0]!, "old-item", "旧会话完成文本"));
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(segmentCalls(fetch)).toHaveLength(1);

    hook.rerender({ sessionId: "session-new", target: "new" });
    await flushMicrotasks();
    await act(() => hook.result.current.start());
    oldSegment.resolve(response({ marker: "old-segment" }));
    await flushMicrotasks();
    expect(oldApplied).toEqual([]);
    expect(newApplied).toEqual([]);
    expect(hook.result.current.status).toBe("connected");
    expect(hook.result.current.error).toBeNull();

    act(() => emitCompleted(harness.peers.at(-1)!, "new-item", "新会话完成文本"));
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(newApplied).toEqual([
      { sequence: 1, projection: { marker: "new-segment" } },
    ]);
  });

  it("does not apply an old mapping projection after the session changes", async () => {
    const oldPatch = deferred<Response>();
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (init?.method === "PATCH") return oldPatch.promise;
      return response({ marker: "other" });
    });
    const harness = createHarness({ fetch });
    const newApplied: unknown[] = [];
    const initialProps: { sessionId: string; capture: boolean } = {
      sessionId: "session-old",
      capture: false,
    };
    const hook = renderHook(
      ({ sessionId, capture }) => useRealtimeTranscription({
        sessionId,
        environment: harness.environment,
        onProjection: capture ? (update) => newApplied.push(update) : undefined,
      }),
      { initialProps },
    );
    await act(() => hook.result.current.start());
    let mapping!: Promise<void>;
    act(() => {
      mapping = hook.result.current.updateSpeakerMap({ manual_customer: "customer" });
    });
    await flushMicrotasks();
    hook.rerender({ sessionId: "session-new", capture: true });
    await flushMicrotasks();
    await act(() => hook.result.current.start());

    oldPatch.resolve(response({ marker: "old-mapping" }));
    await act(async () => mapping);
    expect(newApplied).toEqual([]);
    expect(hook.result.current.status).toBe("connected");
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/reconcile"))).toBe(false);
  });

  it("does not apply an old final reconcile error after the session changes", async () => {
    const oldReconcile = deferred<Response>();
    const fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/reconcile")) return oldReconcile.promise;
      return response({ marker: "other" });
    });
    const harness = createHarness({ fetch });
    const newApplied: unknown[] = [];
    const initialProps: { sessionId: string; capture: boolean } = {
      sessionId: "session-old",
      capture: false,
    };
    const hook = renderHook(
      ({ sessionId, capture }) => useRealtimeTranscription({
        sessionId,
        environment: harness.environment,
        onProjection: capture ? (update) => newApplied.push(update) : undefined,
      }),
      { initialProps },
    );
    await act(() => hook.result.current.start());
    let stopping!: Promise<void>;
    act(() => { stopping = hook.result.current.stop(); });
    await flushMicrotasks();
    hook.rerender({ sessionId: "session-new", capture: true });
    await flushMicrotasks();
    await act(() => hook.result.current.start());

    oldReconcile.resolve(response({ error: {} }, 500));
    await act(async () => stopping);
    expect(newApplied).toEqual([]);
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.status).toBe("connected");
  });

  it("shows current partial events but posts only completed items after 1.5 seconds", async () => {
    vi.useFakeTimers();
    let now = 10_000;
    const harness = createHarness({ now: () => now });
    const projections: unknown[] = [];
    const { result } = renderHook(() =>
      useRealtimeTranscription({
        sessionId: "session-1",
        environment: harness.environment,
        onProjection: (projection) => projections.push(projection),
      }),
    );

    await act(() => result.current.start());
    now = 10_250;
    act(() => emitDelta(harness.peers[0]!, "item-1", "我们需要"));
    expect(result.current.partialText).toBe("我们需要");
    expect(segmentCalls(harness.fetch as ReturnType<typeof vi.fn>)).toHaveLength(0);

    // Old, non-current event names are deliberately ignored.
    act(() => harness.peers[0]!.channel.message({ type: "transcript.text.delta", delta: "旧协议" }));
    expect(result.current.partialText).toBe("我们需要");

    now = 11_000;
    act(() => emitCompleted(harness.peers[0]!, "item-1", "我们需要 CRM"));
    await act(() => vi.advanceTimersByTimeAsync(1_499));
    expect(segmentCalls(harness.fetch as ReturnType<typeof vi.fn>)).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1));

    await flushMicrotasks();
    expect(segmentCalls(harness.fetch as ReturnType<typeof vi.fn>)).toHaveLength(1);
    const [, init] = segmentCalls(harness.fetch as ReturnType<typeof vi.fn>)[0]!;
    expect(JSON.parse(String(init?.body))).toMatchObject({
      id: "realtime:session-1:item-1",
      sessionId: "session-1",
      speaker: "manual_customer",
      role: "unknown",
      startMs: 250,
      endMs: 1_000,
      text: "我们需要 CRM",
      isFinal: true,
      confidence: null,
    });
    expect(projections).toEqual([
      expect.objectContaining({
        sequence: 1,
        itemId: "item-1",
        timing: "estimated",
        finalizedAt: new Date(11_000).toISOString(),
        projectionReceivedAt: expect.any(String),
      }),
    ]);
    expect(result.current.timingNote).toMatch(/估算/);
  });

  it("deduplicates completed item ids and posts observed completions sequentially", async () => {
    vi.useFakeTimers();
    let releaseFirst!: (value: Response) => void;
    const firstSegment = new Promise<Response>((resolve) => { releaseFirst = resolve; });
    const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      void _init;
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/segments") && segmentCalls(fetch).length === 1) return firstSegment;
      return response({ sessionId: "session-1", marker: segmentCalls(fetch).length });
    });
    const harness = createHarness({ fetch });
    const applied: number[] = [];
    const { result } = renderHook(() =>
      useRealtimeTranscription({
        sessionId: "session-1",
        environment: harness.environment,
        onProjection: ({ sequence }) => applied.push(sequence),
      }),
    );
    await act(() => result.current.start());

    act(() => {
      emitCompleted(harness.peers[0]!, "item-new", "先完成");
      emitCompleted(harness.peers[0]!, "item-old", "后完成");
      emitCompleted(harness.peers[0]!, "item-new", "重复完成");
    });
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(segmentCalls(fetch)).toHaveLength(1);

    await act(async () => releaseFirst(response({ sessionId: "session-1", marker: "first" })));
    await flushMicrotasks();
    expect(segmentCalls(fetch)).toHaveLength(2);
    await flushMicrotasks();
    expect(applied).toEqual([1, 2]);
    const postedIds = segmentCalls(fetch).map(([, init]) => JSON.parse(String(init?.body)).id);
    expect(postedIds).toEqual([
      "realtime:session-1:item-new",
      "realtime:session-1:item-old",
    ]);
  });

  it("waits for an in-flight segment projection before applying the newer PATCH projection", async () => {
    vi.useFakeTimers();
    let releaseSegment!: (value: Response) => void;
    const pendingSegment = new Promise<Response>((resolve) => { releaseSegment = resolve; });
    const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      void _init;
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/segments")) return pendingSegment;
      if (_init?.method === "PATCH") return response({ marker: "newer-mapping" });
      return response({ marker: "other" });
    });
    const harness = createHarness({ fetch });
    const applied: Array<{ sequence: number; projection: unknown }> = [];
    const { result } = renderHook(() =>
      useRealtimeTranscription({
        sessionId: "session-1",
        environment: harness.environment,
        onProjection: ({ sequence, projection }) => applied.push({ sequence, projection }),
      }),
    );
    await act(() => result.current.start());
    act(() => emitCompleted(harness.peers[0]!, "item-1", "先完成但响应较慢"));
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(segmentCalls(fetch)).toHaveLength(1);

    let mapping!: Promise<void>;
    act(() => {
      mapping = result.current.updateSpeakerMap({
        manual_sales: "sales",
        manual_customer: "customer",
      });
    });
    await flushMicrotasks();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);

    releaseSegment(response({ marker: "segment" }));
    await act(async () => mapping);
    expect(applied).toEqual([
      { sequence: 1, projection: { marker: "segment" } },
      { sequence: 2, projection: { marker: "newer-mapping" } },
    ]);
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/reconcile"))).toBe(false);
  });

  it("serializes pending and in-flight completions around a speaker-map mutation", async () => {
    vi.useFakeTimers();
    const firstSegment = deferred<Response>();
    let segmentNumber = 0;
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/segments")) {
        segmentNumber += 1;
        return segmentNumber === 1
          ? firstSegment.promise
          : response({ marker: "segment-2" });
      }
      if (init?.method === "PATCH") return response({ marker: "mapping-patch" });
      return response({});
    });
    const harness = createHarness({ fetch });
    const applied: Array<{ sequence: number; projection: unknown }> = [];
    const { result } = renderHook(() =>
      useRealtimeTranscription({
        sessionId: "session-1",
        environment: harness.environment,
        onProjection: ({ sequence, projection }) => applied.push({ sequence, projection }),
      }),
    );
    await act(() => result.current.start());
    act(() => emitCompleted(harness.peers[0]!, "item-1", "映射前完成"));
    let mapping!: Promise<void>;
    act(() => {
      mapping = result.current.updateSpeakerMap({
        manual_sales: "sales",
        manual_customer: "customer",
      });
      emitCompleted(harness.peers[0]!, "item-2", "映射后完成");
    });
    await flushMicrotasks();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);

    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(segmentCalls(fetch)).toHaveLength(1);
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);

    firstSegment.resolve(response({ marker: "segment-1" }));
    await act(async () => mapping);
    await flushMicrotasks();
    const mutationOrder = fetch.mock.calls
      .filter(([input]) => !String(input).endsWith("/realtime/call"))
      .map(([input, init]) => init?.method === "PATCH" ? "PATCH" : String(input).split("/").at(-1));
    expect(mutationOrder).toEqual(["segments", "PATCH", "segments"]);
    expect(applied).toEqual([
      { sequence: 1, projection: { marker: "segment-1" } },
      { sequence: 2, projection: { marker: "mapping-patch" } },
      { sequence: 3, projection: { marker: "segment-2" } },
    ]);
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/reconcile"))).toBe(false);
  });

  it("locks the active speaker on the first delta for each turn", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const { result } = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
    );
    await act(() => result.current.start());

    act(() => {
      emitDelta(harness.peers[0]!, "item-1", "客户开始");
      result.current.setActiveSpeaker("sales");
      emitCompleted(harness.peers[0]!, "item-1", "客户完成");
      emitCompleted(harness.peers[0]!, "item-2", "销售完成");
    });
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(segmentCalls(harness.fetch as ReturnType<typeof vi.fn>)).toHaveLength(2);
    const speakers = segmentCalls(harness.fetch as ReturnType<typeof vi.fn>).map(([, init]) =>
      JSON.parse(String(init?.body)).speaker,
    );
    expect(speakers).toEqual(["manual_customer", "manual_sales"]);
  });

  it("persists a transport disconnect, cleans resources, and cannot restart the terminal session", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      void _init;
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/disconnect")) {
        return response({ sessionId: "session-1", status: "disconnected" });
      }
      return response({ sessionId: "session-1" });
    });
    const harness = createHarness({ fetch });
    const projections: unknown[] = [];
    const { result } = renderHook(() =>
      useRealtimeTranscription({
        sessionId: "session-1",
        sessionStatus: "active",
        environment: harness.environment,
        onProjection: ({ projection }) => projections.push(projection),
      }),
    );
    await act(() => result.current.start());
    expect(harness.peers[0]!.channel.listenerCount("message")).toBe(1);

    await act(async () => harness.peers[0]!.disconnect());
    await flushMicrotasks();
    expect(result.current.status).toBe("disconnected");
    expect(harness.peers[0]!.channel.listenerCount("message")).toBe(0);
    expect(harness.peers[0]!.closed).toBe(true);
    expect(harness.stoppedTracks[0]).toHaveBeenCalledTimes(1);
    const disconnectCall = fetch.mock.calls.find(([input]) =>
      String(input).endsWith("/disconnect"));
    expect(disconnectCall).toBeDefined();
    expect(JSON.parse(String(disconnectCall?.[1]?.body))).toEqual({
      status: "disconnected",
    });
    expect(projections).toEqual([
      { sessionId: "session-1", status: "disconnected" },
    ]);

    await act(() => result.current.start());
    expect(result.current.status).toBe("disconnected");
    expect(harness.peers).toHaveLength(1);
  });

  it("marks a data-channel close disconnected without dropping queued final text", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const { result } = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
    );
    await act(() => result.current.start());
    act(() => {
      emitCompleted(harness.peers[0]!, "item-before-close", "断线前已完成");
      harness.peers[0]!.channel.remoteClose();
    });
    await flushMicrotasks();
    expect(result.current.status).toBe("disconnected");
    expect(harness.peers[0]!.channel.listenerCount("message")).toBe(0);

    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(segmentCalls(harness.fetch as ReturnType<typeof vi.fn>)).toHaveLength(1);
    expect(JSON.parse(String(
      segmentCalls(harness.fetch as ReturnType<typeof vi.fn>)[0]?.[1]?.body,
    ))).toMatchObject({ text: "断线前已完成" });
    expect((harness.fetch as ReturnType<typeof vi.fn>).mock.calls.map(([input]) => String(input)))
      .toEqual(expect.arrayContaining([
        "/api/sessions/session-1/segments",
        "/api/sessions/session-1/disconnect",
      ]));
  });

  it("waits for queued and in-flight segments before uploading audio and finishing on stop", async () => {
    vi.useFakeTimers();
    let releaseSegment!: (value: Response) => void;
    const pendingSegment = new Promise<Response>((resolve) => { releaseSegment = resolve; });
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/segments") && segmentCalls(fetch).length === 1) return pendingSegment;
      return response({ sessionId: "session-1" });
    });
    const harness = createHarness({ fetch });
    const { result } = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
    );
    await act(() => result.current.start());
    act(() => {
      emitCompleted(harness.peers[0]!, "item-1", "第一句");
      emitCompleted(harness.peers[0]!, "item-2", "第二句");
    });
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(segmentCalls(fetch)).toHaveLength(1);

    let stopped = false;
    const stopping = act(async () => {
      await result.current.stop();
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/audio"))).toBe(false);

    releaseSegment(response({ sessionId: "session-1" }));
    await stopping;
    expect(segmentCalls(fetch)).toHaveLength(2);
    const urls = fetch.mock.calls.map(([input]) => String(input));
    expect(urls.slice(-2)).toEqual([
      "/api/sessions/session-1/audio",
      "/api/sessions/session-1/finish",
    ]);
    expect(result.current.status).toBe("stopped");
  });

  it("selects a supported MediaRecorder MIME and falls back to browser default", async () => {
    const mp4 = createHarness({ supportedMimes: ["audio/mp4"] });
    const first = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: mp4.environment }),
    );
    await act(() => first.result.current.start());
    expect(mp4.recorders[0]?.requestedMime).toBe("audio/mp4");
    await act(() => first.result.current.stop());
    first.unmount();

    const none = createHarness({ supportedMimes: [] });
    const second = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-2", environment: none.environment }),
    );
    await act(() => second.result.current.start());
    expect(none.recorders[0]?.requestedMime).toBeUndefined();
    await act(() => second.result.current.stop());
  });

  it("keeps final projections when audio upload fails and still finishes", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/audio")) return response({ error: { message: "disk full" } }, 500);
      return response({ sessionId: "session-1", opportunities: [{ id: "opp-1" }] });
    });
    const harness = createHarness({ fetch });
    const projections: unknown[] = [];
    const { result } = renderHook(() =>
      useRealtimeTranscription({
        sessionId: "session-1",
        environment: harness.environment,
        onProjection: (value) => projections.push(value),
      }),
    );
    await act(() => result.current.start());
    act(() => emitCompleted(harness.peers[0]!, "item-1", "完成文本"));
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    await flushMicrotasks();
    expect(segmentCalls(fetch)).toHaveLength(1);
    await act(() => result.current.stop());

    expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/finish"))).toBe(true);
    expect(result.current.error).toMatch(/音频.*不可用/);
    expect(projections).toHaveLength(2);
    expect(result.current.status).toBe("stopped");
  });

  it("applies the terminal projection when finish reconciliation remains pending", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/realtime/call")) return response("answer");
      if (url.endsWith("/finish")) {
        return response({
          error: {
            code: "reconciliation_pending",
            message: "会话已结束，商机收口待重试",
            retryable: true,
          },
          session: {
            sessionId: "session-1",
            status: "ended",
            reconciliationRequired: true,
          },
        }, 503);
      }
      return response({ sessionId: "session-1" });
    });
    const harness = createHarness({ fetch });
    const projections: unknown[] = [];
    const { result } = renderHook(() =>
      useRealtimeTranscription({
        sessionId: "session-1",
        environment: harness.environment,
        onProjection: ({ projection }) => projections.push(projection),
      }),
    );
    await act(() => result.current.start());
    await act(() => result.current.stop());
    expect(result.current.error).toMatch(/会话已结束.*收口待重试/);
    expect(projections).toEqual([
      expect.objectContaining({
        status: "ended",
        reconciliationRequired: true,
      }),
    ]);
    expect(result.current.status).toBe("stopped");
  });

  it.each([
    ["microphone", "麦克风"],
    ["webrtc", "WebRTC"],
    ["recorder", "录音"],
  ] as const)("fails clearly when %s support is missing", async (missing, message) => {
    const harness = createHarness({ missing });
    const { result } = renderHook(() =>
      useRealtimeTranscription({ sessionId: "session-1", environment: harness.environment }),
    );
    await act(() => result.current.start());
    expect(result.current.status).toBe("disconnected");
    expect(result.current.error).toContain(message);
    expect(harness.fetch).toHaveBeenCalledWith(
      "/api/sessions/session-1/disconnect",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "failed" }),
      },
    );
  });
});
