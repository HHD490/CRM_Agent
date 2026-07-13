"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  browserEnvironment,
  selectedRecorderMime,
  type RealtimeDataChannel,
  type RealtimeEnvironment,
  type RealtimeEventListener,
  type RealtimeMediaRecorder,
  type RealtimeMediaStream,
  type RealtimePeerConnection,
} from "./realtime-browser";
import { parseRealtimeTranscriptionEvent, realtimeSegmentId } from "./realtime-events";

export type {
  RealtimeDataChannel,
  RealtimeEnvironment,
  RealtimeMediaRecorder,
  RealtimeMediaStream,
  RealtimePeerConnection,
} from "./realtime-browser";

export type ActiveSpeaker = "sales" | "customer";
export type RealtimeStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "disconnected"
  | "stopping"
  | "stopped";

export interface RealtimeProjectionUpdate {
  projection: unknown;
  sequence: number;
  itemId: string | null;
  timing: "estimated";
  finalizedAt: string;
  projectionReceivedAt: string;
}

export interface UseRealtimeTranscriptionOptions {
  sessionId: string;
  sessionStatus?: string;
  speakerMap?: Record<string, "sales" | "customer" | "unknown">;
  onProjection?: (update: RealtimeProjectionUpdate) => void;
  environment?: RealtimeEnvironment;
}

interface TurnState {
  speaker: ActiveSpeaker;
  startMs: number;
  partial: string;
}

interface QueuedCompletion {
  itemId: string;
  speaker: ActiveSpeaker;
  startMs: number;
  endMs: number;
  transcript: string;
  finalizedAtMs: number;
}

interface ActiveResources {
  generation: number;
  stream: RealtimeMediaStream;
  peer: RealtimePeerConnection;
  channel: RealtimeDataChannel;
  recorder: RealtimeMediaRecorder;
  onMessage: RealtimeEventListener;
  onChannelClose: RealtimeEventListener;
  onConnectionStateChange: RealtimeEventListener;
  onDataAvailable: RealtimeEventListener;
  intentionalClose: boolean;
  disposePromise?: Promise<void>;
}

interface PendingCompletion {
  entry: QueuedCompletion;
  timer: ReturnType<typeof setTimeout>;
  ready: Promise<void>;
  release: () => void;
  cancelled: boolean;
}

interface MutationOwner {
  sessionId: string;
  epoch: number;
}

function errorMessage(prefix: string): string {
  return `${prefix}；已保留转写和商机结果`;
}

function useLatest<Value>(value: Value) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

export function useRealtimeTranscription({
  sessionId,
  sessionStatus = "active",
  speakerMap,
  onProjection,
  environment,
}: UseRealtimeTranscriptionOptions) {
  const [status, setStatus] = useState<RealtimeStatus>("idle");
  const [partialText, setPartialText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [activeSpeaker, setActiveSpeakerState] = useState<ActiveSpeaker>("customer");

  const [defaultEnvironment] = useState(browserEnvironment);
  const environmentRef = useLatest(environment ?? defaultEnvironment);
  const onProjectionRef = useLatest(onProjection);
  const sessionIdRef = useLatest(sessionId);
  const sessionStatusRef = useLatest(sessionStatus);
  const mountedRef = useRef(true);
  const sessionEpochRef = useRef(0);
  const statusRef = useRef<RealtimeStatus>("idle");
  const activeSpeakerRef = useRef<ActiveSpeaker>("customer");
  const resourcesRef = useRef<ActiveResources | null>(null);
  const connectionGenerationRef = useRef(0);
  const lastStartedSessionIdRef = useRef<string | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordedMimeRef = useRef("audio/webm");
  const turnsRef = useRef(new Map<string, TurnState>());
  const completedItemsRef = useRef(new Set<string>());
  const pendingRef = useRef(new Map<string, PendingCompletion>());
  const mutationChainRef = useRef<Promise<void>>(Promise.resolve());
  const sequenceRef = useRef(0);
  const lastAppliedSequenceRef = useRef(0);
  const currentPartialItemRef = useRef<string | null>(null);
  const terminalRef = useRef(
    sessionStatus === "ended" || sessionStatus === "disconnected" || sessionStatus === "failed",
  );

  const updateStatus = useCallback((next: RealtimeStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const appendError = useCallback((message: string) => {
    if (!mountedRef.current) return;
    setError((current) => current ? `${current}；${message}` : message);
  }, []);

  const isCurrentMutationOwner = useCallback((owner: MutationOwner) =>
    mountedRef.current &&
    sessionEpochRef.current === owner.epoch &&
    sessionIdRef.current === owner.sessionId,
  [sessionIdRef]);

  const appendOwnedError = useCallback((owner: MutationOwner, message: string) => {
    if (isCurrentMutationOwner(owner)) appendError(message);
  }, [appendError, isCurrentMutationOwner]);

  const applyProjection = useCallback((
    owner: MutationOwner,
    projection: unknown,
    itemId: string | null,
    finalizedAtMs: number,
  ) => {
    if (!isCurrentMutationOwner(owner)) return;
    const sequence = ++sequenceRef.current;
    if (sequence < lastAppliedSequenceRef.current) return;
    lastAppliedSequenceRef.current = sequence;
    onProjectionRef.current?.({
      projection,
      sequence,
      itemId,
      timing: "estimated",
      finalizedAt: new Date(finalizedAtMs).toISOString(),
      projectionReceivedAt: new Date(environmentRef.current.now()).toISOString(),
    });
  }, [environmentRef, isCurrentMutationOwner, onProjectionRef]);

  const enqueueMutation = useCallback(<Value,>(
    mutation: () => Promise<Value>,
  ): Promise<Value> => {
    const operation = mutationChainRef.current.then(mutation, mutation);
    mutationChainRef.current = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }, []);

  const queueCompletion = useCallback((entry: QueuedCompletion) => {
    const owner: MutationOwner = {
      sessionId,
      epoch: sessionEpochRef.current,
    };
    const mutationEnvironment = environmentRef.current;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const pending: PendingCompletion = {
      entry,
      ready,
      release,
      cancelled: false,
      timer: setTimeout(release, 1_500),
    };
    pendingRef.current.set(entry.itemId, pending);
    void enqueueMutation(async () => {
      await pending.ready;
      if (pendingRef.current.get(entry.itemId) === pending) {
        pendingRef.current.delete(entry.itemId);
      }
      if (pending.cancelled) return;
      const segment = {
        id: realtimeSegmentId(sessionId, entry.itemId),
        sessionId,
        speaker: entry.speaker === "sales" ? "manual_sales" : "manual_customer",
        role: "unknown" as const,
        startMs: entry.startMs,
        endMs: entry.endMs,
        text: entry.transcript,
        isFinal: true as const,
        confidence: null,
      };
      try {
        const response = await mutationEnvironment.fetch(
          `/api/sessions/${encodeURIComponent(sessionId)}/segments`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(segment),
          },
        );
        if (!response.ok) throw new Error("segment persistence failed");
        const projection: unknown = await response.json();
        applyProjection(
          owner,
          projection,
          entry.itemId,
          entry.finalizedAtMs,
        );
      } catch {
        appendOwnedError(owner, errorMessage("稳定转写保存失败"));
      }
    });
  }, [appendOwnedError, applyProjection, enqueueMutation, environmentRef, sessionId]);

  const stopRecorder = useCallback(async (recorder: RealtimeMediaRecorder) => {
    if (recorder.state === "inactive") return;
    await new Promise<void>((resolve) => {
      const onStop: RealtimeEventListener = () => {
        recorder.removeEventListener("stop", onStop);
        resolve();
      };
      recorder.addEventListener("stop", onStop);
      recorder.stop();
    });
  }, []);

  const disposeResources = useCallback((resources: ActiveResources): Promise<void> => {
    if (resources.disposePromise) return resources.disposePromise;
    resources.intentionalClose = true;
    if (resourcesRef.current === resources) resourcesRef.current = null;
    resources.channel.removeEventListener("message", resources.onMessage);
    resources.channel.removeEventListener("close", resources.onChannelClose);
    resources.peer.removeEventListener(
      "connectionstatechange",
      resources.onConnectionStateChange,
    );
    resources.disposePromise = (async () => {
      try {
        await stopRecorder(resources.recorder);
      } catch {
        // Resource teardown still continues when a browser recorder is already broken.
      } finally {
        resources.recorder.removeEventListener("dataavailable", resources.onDataAvailable);
        for (const track of resources.stream.getTracks()) track.stop();
        resources.channel.close();
        resources.peer.close();
      }
    })();
    return resources.disposePromise;
  }, [stopRecorder]);

  const cleanupConnection = useCallback(async () => {
    const resources = resourcesRef.current;
    if (resources) await disposeResources(resources);
  }, [disposeResources]);

  const disposeUnpublished = useCallback(async (input: {
    stream?: RealtimeMediaStream;
    peer?: RealtimePeerConnection;
    channel?: RealtimeDataChannel;
    recorder?: RealtimeMediaRecorder;
  }) => {
    try {
      if (input.recorder) await stopRecorder(input.recorder);
    } catch {
      // Unpublished tracks and peer resources still need deterministic disposal.
    } finally {
      for (const track of input.stream?.getTracks() ?? []) track.stop();
      input.channel?.close();
      input.peer?.close();
    }
  }, [stopRecorder]);

  const setActiveSpeaker = useCallback((speaker: ActiveSpeaker) => {
    activeSpeakerRef.current = speaker;
    setActiveSpeakerState(speaker);
  }, []);

  const persistTransportTerminal = useCallback((
    nextStatus: "disconnected" | "failed",
  ): Promise<void> => {
    terminalRef.current = true;
    const owner: MutationOwner = {
      sessionId,
      epoch: sessionEpochRef.current,
    };
    const mutationEnvironment = environmentRef.current;
    return enqueueMutation(async () => {
      try {
        const response = await mutationEnvironment.fetch(
          `/api/sessions/${encodeURIComponent(sessionId)}/disconnect`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: nextStatus }),
          },
        );
        if (!response.ok) throw new Error("terminal persistence failed");
        const projection: unknown = await response.json();
        applyProjection(owner, projection, null, mutationEnvironment.now());
      } catch {
        appendOwnedError(owner, errorMessage("连接终态保存失败"));
      }
    });
  }, [
    appendOwnedError,
    applyProjection,
    enqueueMutation,
    environmentRef,
    sessionId,
  ]);

  const start = useCallback(async () => {
    if (
      terminalRef.current ||
      ["ended", "disconnected", "failed"].includes(sessionStatusRef.current)
    ) return;
    const generation = ++connectionGenerationRef.current;
    const env = environmentRef.current;
    const isCurrent = () =>
      mountedRef.current && connectionGenerationRef.current === generation;
    if (!env.getUserMedia) {
      if (isCurrent()) {
        appendError("当前浏览器无法访问麦克风");
        updateStatus("disconnected");
        await persistTransportTerminal("failed");
      }
      return;
    }
    if (!env.createPeerConnection) {
      if (isCurrent()) {
        appendError("当前浏览器不支持 WebRTC");
        updateStatus("disconnected");
        await persistTransportTerminal("failed");
      }
      return;
    }
    if (!env.createMediaRecorder) {
      if (isCurrent()) {
        appendError("当前浏览器不支持本地录音");
        updateStatus("disconnected");
        await persistTransportTerminal("failed");
      }
      return;
    }

    const startsFreshSession =
      lastStartedSessionIdRef.current !== sessionId ||
      statusRef.current === "idle" ||
      statusRef.current === "stopped";
    lastStartedSessionIdRef.current = sessionId;
    if (startsFreshSession) {
      recordedChunksRef.current = [];
      completedItemsRef.current.clear();
      turnsRef.current.clear();
      sequenceRef.current = 0;
      lastAppliedSequenceRef.current = 0;
      recordingStartedAtRef.current = null;
    }
    setError(null);
    setPartialText("");
    updateStatus("connecting");
    let unpublished: {
      stream?: RealtimeMediaStream;
      peer?: RealtimePeerConnection;
      channel?: RealtimeDataChannel;
      recorder?: RealtimeMediaRecorder;
    } = {};
    let resources: ActiveResources | null = null;
    try {
      await cleanupConnection();
      if (!isCurrent()) return;
      const stream = await env.getUserMedia({ audio: true });
      unpublished.stream = stream;
      if (!isCurrent()) {
        await disposeUnpublished(unpublished);
        return;
      }
      const peer = env.createPeerConnection();
      unpublished.peer = peer;
      for (const track of stream.getTracks()) peer.addTrack(track, stream);
      const channel = peer.createDataChannel("oai-events");
      unpublished.channel = channel;
      const requestedMime = selectedRecorderMime(env);
      const recorder = env.createMediaRecorder(stream, requestedMime);
      unpublished.recorder = recorder;
      recordedMimeRef.current = recorder.mimeType || requestedMime || "audio/webm";
      if (recordingStartedAtRef.current === null) recordingStartedAtRef.current = env.now();

      const onDataAvailable: RealtimeEventListener = (raw) => {
        const event = raw as { data?: Blob };
        if (event.data && event.data.size > 0) recordedChunksRef.current.push(event.data);
      };
      const onMessage: RealtimeEventListener = (raw) => {
        const data = (raw as { data?: unknown }).data;
        if (typeof data !== "string") return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(data) as unknown;
        } catch {
          return;
        }
        const event = parseRealtimeTranscriptionEvent(parsed);
        if (!event || completedItemsRef.current.has(event.itemId)) return;
        const elapsed = Math.max(0, env.now() - (recordingStartedAtRef.current ?? env.now()));
        const current = turnsRef.current.get(event.itemId);
        const turn = current ?? {
          speaker: activeSpeakerRef.current,
          startMs: elapsed,
          partial: "",
        };
        if (!current) turnsRef.current.set(event.itemId, turn);
        if (event.type === "delta") {
          turn.partial += event.delta;
          currentPartialItemRef.current = event.itemId;
          setPartialText(turn.partial);
          return;
        }

        completedItemsRef.current.add(event.itemId);
        turnsRef.current.delete(event.itemId);
        if (currentPartialItemRef.current === event.itemId) {
          currentPartialItemRef.current = null;
          setPartialText("");
        }
        const finalizedAtMs = env.now();
        const transcript = event.transcript || turn.partial;
        if (!transcript) return;
        queueCompletion({
          itemId: event.itemId,
          speaker: turn.speaker,
          startMs: turn.startMs,
          endMs: Math.max(turn.startMs, elapsed),
          transcript,
          finalizedAtMs,
        });
      };
      const disconnectCurrentResources = () => {
        if (
          !resources ||
          resources.intentionalClose ||
          resourcesRef.current !== resources ||
          connectionGenerationRef.current !== resources.generation
        ) return;
        terminalRef.current = true;
        resourcesRef.current = null;
        void disposeResources(resources).finally(async () => {
          if (
            mountedRef.current &&
            connectionGenerationRef.current === generation
          ) {
            updateStatus("disconnected");
            await persistTransportTerminal("disconnected");
          }
        });
      };
      const onConnectionStateChange: RealtimeEventListener = () => {
        if (["failed", "disconnected"].includes(peer.connectionState)) {
          disconnectCurrentResources();
        }
      };
      const onChannelClose: RealtimeEventListener = () => {
        disconnectCurrentResources();
      };
      recorder.addEventListener("dataavailable", onDataAvailable);
      channel.addEventListener("message", onMessage);
      channel.addEventListener("close", onChannelClose);
      peer.addEventListener("connectionstatechange", onConnectionStateChange);
      resources = {
        generation,
        stream,
        peer,
        channel,
        recorder,
        onMessage,
        onChannelClose,
        onConnectionStateChange,
        onDataAvailable,
        intentionalClose: false,
      };
      resourcesRef.current = resources;
      unpublished = {};

      const offer = await peer.createOffer();
      if (!isCurrent() || resourcesRef.current !== resources) {
        await disposeResources(resources);
        return;
      }
      if (!offer.sdp) throw new Error("WebRTC offer did not include SDP");
      await peer.setLocalDescription(offer);
      if (!isCurrent() || resourcesRef.current !== resources) {
        await disposeResources(resources);
        return;
      }
      const response = await env.fetch("/api/realtime/call", {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: offer.sdp,
      });
      if (!isCurrent() || resourcesRef.current !== resources) {
        await disposeResources(resources);
        return;
      }
      if (!response.ok) throw new Error("Realtime call creation failed");
      const answer = await response.text();
      if (!isCurrent() || resourcesRef.current !== resources) {
        await disposeResources(resources);
        return;
      }
      await peer.setRemoteDescription({ type: "answer", sdp: answer });
      if (!isCurrent() || resourcesRef.current !== resources) {
        await disposeResources(resources);
        return;
      }
      recorder.start();
      updateStatus("connected");
    } catch {
      if (resources) await disposeResources(resources);
      else await disposeUnpublished(unpublished);
      if (isCurrent()) {
        appendError("实时转写连接失败，请重试");
        updateStatus("disconnected");
        await persistTransportTerminal("failed");
      }
    }
  }, [
    appendError,
    cleanupConnection,
    disposeResources,
    disposeUnpublished,
    environmentRef,
    queueCompletion,
    persistTransportTerminal,
    sessionId,
    sessionStatusRef,
    updateStatus,
  ]);

  const stop = useCallback(async () => {
    const owner: MutationOwner = {
      sessionId,
      epoch: sessionEpochRef.current,
    };
    const generation = ++connectionGenerationRef.current;
    terminalRef.current = true;
    updateStatus("stopping");
    await cleanupConnection();
    if (connectionGenerationRef.current !== generation) return;
    for (const pending of pendingRef.current.values()) {
      const { timer } = pending;
      clearTimeout(timer);
      pending.release();
    }
    const mutationEnvironment = environmentRef.current;
    const recordedAudio = recordedChunksRef.current.length > 0
      ? new Blob(recordedChunksRef.current, { type: recordedMimeRef.current })
      : null;
    await enqueueMutation(async () => {
      if (recordedAudio) {
        try {
          const response = await mutationEnvironment.fetch(`/api/sessions/${encodeURIComponent(sessionId)}/audio`, {
            method: "PUT",
            headers: { "Content-Type": recordedAudio.type || "audio/webm" },
            body: recordedAudio,
          });
          if (!response.ok) throw new Error("audio upload failed");
        } catch {
          appendOwnedError(owner, errorMessage("音频证据不可用"));
        }
      }

      const finalizedAtMs = mutationEnvironment.now();
      try {
        const response = await mutationEnvironment.fetch(
          `/api/sessions/${encodeURIComponent(sessionId)}/finish`,
          { method: "POST" },
        );
        const body: unknown = await response.json();
        if (response.ok) {
          applyProjection(owner, body, null, finalizedAtMs);
          return;
        }
        if (
          body &&
          typeof body === "object" &&
          "session" in body
        ) {
          applyProjection(
            owner,
            (body as { session: unknown }).session,
            null,
            finalizedAtMs,
          );
        }
        const message =
          body &&
          typeof body === "object" &&
          "error" in body &&
          (body as { error?: { message?: unknown } }).error?.message;
        appendOwnedError(
          owner,
          typeof message === "string"
            ? errorMessage(message)
            : errorMessage("会话收口失败"),
        );
      } catch {
        appendOwnedError(owner, errorMessage("会话收口失败"));
      }
    });
    if (
      mountedRef.current &&
      isCurrentMutationOwner(owner) &&
      connectionGenerationRef.current === generation
    ) updateStatus("stopped");
  }, [
    appendOwnedError,
    applyProjection,
    cleanupConnection,
    enqueueMutation,
    environmentRef,
    isCurrentMutationOwner,
    sessionId,
    updateStatus,
  ]);

  const updateSpeakerMap = useCallback(async (
    next: Record<string, "sales" | "customer" | "unknown">,
  ) => {
    const owner: MutationOwner = {
      sessionId,
      epoch: sessionEpochRef.current,
    };
    const mutationEnvironment = environmentRef.current;
    return enqueueMutation(async () => {
      const patch = await mutationEnvironment.fetch(
        `/api/sessions/${encodeURIComponent(sessionId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ speakerMap: next }),
        },
      );
      if (!patch.ok) throw new Error("speaker mapping update failed");
      const projection: unknown = await patch.json();
      const timestamp = mutationEnvironment.now();
      applyProjection(owner, projection, null, timestamp);
    });
  }, [applyProjection, enqueueMutation, environmentRef, sessionId]);

  useEffect(() => {
    terminalRef.current = ["ended", "disconnected", "failed"].includes(sessionStatus);
  }, [sessionId, sessionStatus]);

  useEffect(() => {
    mountedRef.current = true;
    const pending = pendingRef.current;
    return () => {
      mountedRef.current = false;
      sessionEpochRef.current += 1;
      connectionGenerationRef.current += 1;
      for (const completion of pending.values()) {
        completion.cancelled = true;
        clearTimeout(completion.timer);
        completion.release();
      }
      pending.clear();
      void cleanupConnection();
    };
  }, [cleanupConnection, sessionId]);

  return {
    start,
    stop,
    status,
    partialText,
    error,
    activeSpeaker,
    setActiveSpeaker,
    updateSpeakerMap,
    speakerMap,
    timingNote: "实时时间戳为浏览器侧估算值",
  };
}
