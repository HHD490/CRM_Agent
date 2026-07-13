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
  sequence: number;
  speaker: ActiveSpeaker;
  startMs: number;
  endMs: number;
  transcript: string;
  finalizedAtMs: number;
}

interface ActiveResources {
  stream: RealtimeMediaStream;
  peer: RealtimePeerConnection;
  channel: RealtimeDataChannel;
  recorder: RealtimeMediaRecorder;
  onMessage: RealtimeEventListener;
  onChannelClose: RealtimeEventListener;
  onConnectionStateChange: RealtimeEventListener;
  onDataAvailable: RealtimeEventListener;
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
  const mountedRef = useRef(true);
  const statusRef = useRef<RealtimeStatus>("idle");
  const activeSpeakerRef = useRef<ActiveSpeaker>("customer");
  const resourcesRef = useRef<ActiveResources | null>(null);
  const manualCleanupRef = useRef(false);
  const recordingStartedAtRef = useRef<number | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordedMimeRef = useRef("audio/webm");
  const turnsRef = useRef(new Map<string, TurnState>());
  const completedItemsRef = useRef(new Set<string>());
  const pendingRef = useRef(new Map<string, { entry: QueuedCompletion; timer: ReturnType<typeof setTimeout> }>());
  const readyRef = useRef<QueuedCompletion[]>([]);
  const processingRef = useRef<Promise<void> | null>(null);
  const sequenceRef = useRef(0);
  const lastAppliedSequenceRef = useRef(0);
  const currentPartialItemRef = useRef<string | null>(null);

  const updateStatus = useCallback((next: RealtimeStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const appendError = useCallback((message: string) => {
    if (!mountedRef.current) return;
    setError((current) => current ? `${current}；${message}` : message);
  }, []);

  const applyProjection = useCallback((
    projection: unknown,
    sequence: number,
    itemId: string | null,
    finalizedAtMs: number,
  ) => {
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
  }, [environmentRef, onProjectionRef]);

  const drainQueue = useCallback((): Promise<void> => {
    if (processingRef.current) return processingRef.current;
    const processing = (async () => {
      while (readyRef.current.length > 0) {
        const entry = readyRef.current.shift()!;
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
          const response = await environmentRef.current.fetch(
            `/api/sessions/${encodeURIComponent(sessionId)}/segments`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(segment),
            },
          );
          if (!response.ok) throw new Error("segment persistence failed");
          const projection: unknown = await response.json();
          applyProjection(projection, entry.sequence, entry.itemId, entry.finalizedAtMs);
        } catch {
          appendError(errorMessage("稳定转写保存失败"));
        }
      }
    })();
    processingRef.current = processing;
    void processing.finally(() => {
      if (processingRef.current === processing) processingRef.current = null;
    });
    return processing;
  }, [appendError, applyProjection, environmentRef, sessionId]);

  const queueCompletion = useCallback((entry: QueuedCompletion) => {
    const timer = setTimeout(() => {
      const pending = pendingRef.current.get(entry.itemId);
      if (!pending || pending.entry !== entry) return;
      pendingRef.current.delete(entry.itemId);
      readyRef.current.push(entry);
      void drainQueue();
    }, 1_500);
    pendingRef.current.set(entry.itemId, { entry, timer });
  }, [drainQueue]);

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

  const cleanupConnection = useCallback(async () => {
    const resources = resourcesRef.current;
    if (!resources) return;
    resourcesRef.current = null;
    manualCleanupRef.current = true;
    resources.channel.removeEventListener("message", resources.onMessage);
    resources.channel.removeEventListener("close", resources.onChannelClose);
    resources.peer.removeEventListener(
      "connectionstatechange",
      resources.onConnectionStateChange,
    );
    await stopRecorder(resources.recorder);
    resources.recorder.removeEventListener("dataavailable", resources.onDataAvailable);
    for (const track of resources.stream.getTracks()) track.stop();
    resources.channel.close();
    resources.peer.close();
    manualCleanupRef.current = false;
  }, [stopRecorder]);

  const setActiveSpeaker = useCallback((speaker: ActiveSpeaker) => {
    activeSpeakerRef.current = speaker;
    setActiveSpeakerState(speaker);
  }, []);

  const start = useCallback(async () => {
    const env = environmentRef.current;
    if (!env.getUserMedia) {
      appendError("当前浏览器无法访问麦克风");
      updateStatus("disconnected");
      return;
    }
    if (!env.createPeerConnection) {
      appendError("当前浏览器不支持 WebRTC");
      updateStatus("disconnected");
      return;
    }
    if (!env.createMediaRecorder) {
      appendError("当前浏览器不支持本地录音");
      updateStatus("disconnected");
      return;
    }

    const reconnecting = statusRef.current === "disconnected";
    if (!reconnecting) {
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
    try {
      await cleanupConnection();
      const stream = await env.getUserMedia({ audio: true });
      const peer = env.createPeerConnection();
      for (const track of stream.getTracks()) peer.addTrack(track, stream);
      const channel = peer.createDataChannel("oai-events");
      const requestedMime = selectedRecorderMime(env);
      const recorder = env.createMediaRecorder(stream, requestedMime);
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
          sequence: ++sequenceRef.current,
          speaker: turn.speaker,
          startMs: turn.startMs,
          endMs: Math.max(turn.startMs, elapsed),
          transcript,
          finalizedAtMs,
        });
      };
      const onConnectionStateChange: RealtimeEventListener = () => {
        if (
          manualCleanupRef.current ||
          !["failed", "disconnected"].includes(peer.connectionState)
        ) return;
        void cleanupConnection().finally(() => updateStatus("disconnected"));
      };
      const onChannelClose: RealtimeEventListener = () => {
        if (manualCleanupRef.current) return;
        void cleanupConnection().finally(() => updateStatus("disconnected"));
      };
      recorder.addEventListener("dataavailable", onDataAvailable);
      channel.addEventListener("message", onMessage);
      channel.addEventListener("close", onChannelClose);
      peer.addEventListener("connectionstatechange", onConnectionStateChange);
      resourcesRef.current = {
        stream,
        peer,
        channel,
        recorder,
        onMessage,
        onChannelClose,
        onConnectionStateChange,
        onDataAvailable,
      };

      const offer = await peer.createOffer();
      if (!offer.sdp) throw new Error("WebRTC offer did not include SDP");
      await peer.setLocalDescription(offer);
      const response = await env.fetch("/api/realtime/call", {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: offer.sdp,
      });
      if (!response.ok) throw new Error("Realtime call creation failed");
      const answer = await response.text();
      await peer.setRemoteDescription({ type: "answer", sdp: answer });
      recorder.start();
      updateStatus("connected");
    } catch {
      await cleanupConnection();
      appendError("实时转写连接失败，请重试");
      updateStatus("disconnected");
    }
  }, [appendError, cleanupConnection, environmentRef, queueCompletion, updateStatus]);

  const stop = useCallback(async () => {
    updateStatus("stopping");
    await cleanupConnection();
    for (const { entry, timer } of pendingRef.current.values()) {
      clearTimeout(timer);
      readyRef.current.push(entry);
    }
    pendingRef.current.clear();
    await drainQueue();

    const env = environmentRef.current;
    if (recordedChunksRef.current.length > 0) {
      const audio = new Blob(recordedChunksRef.current, { type: recordedMimeRef.current });
      try {
        const response = await env.fetch(`/api/sessions/${encodeURIComponent(sessionId)}/audio`, {
          method: "PUT",
          headers: { "Content-Type": audio.type || "audio/webm" },
          body: audio,
        });
        if (!response.ok) throw new Error("audio upload failed");
      } catch {
        appendError(errorMessage("音频证据不可用"));
      }
    }

    try {
      const finalizedAtMs = env.now();
      const response = await env.fetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/reconcile`,
        { method: "POST" },
      );
      if (!response.ok) throw new Error("reconciliation failed");
      const projection: unknown = await response.json();
      applyProjection(projection, ++sequenceRef.current, null, finalizedAtMs);
    } catch {
      appendError(errorMessage("会话收口失败"));
    }
    updateStatus("stopped");
  }, [appendError, applyProjection, cleanupConnection, drainQueue, environmentRef, sessionId, updateStatus]);

  const updateSpeakerMap = useCallback(async (
    next: Record<string, "sales" | "customer" | "unknown">,
  ) => {
    const env = environmentRef.current;
    const patch = await env.fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speakerMap: next }),
    });
    if (!patch.ok) throw new Error("speaker mapping update failed");
    const response = await env.fetch(`/api/sessions/${encodeURIComponent(sessionId)}/reconcile`, {
      method: "POST",
    });
    if (!response.ok) throw new Error("speaker mapping reconciliation failed");
    const projection: unknown = await response.json();
    const timestamp = env.now();
    applyProjection(projection, ++sequenceRef.current, null, timestamp);
  }, [applyProjection, environmentRef, sessionId]);

  useEffect(() => {
    mountedRef.current = true;
    const pending = pendingRef.current;
    return () => {
      mountedRef.current = false;
      manualCleanupRef.current = true;
      for (const { timer } of pending.values()) clearTimeout(timer);
      pending.clear();
      readyRef.current = [];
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
