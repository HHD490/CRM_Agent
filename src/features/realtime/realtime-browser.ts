export type RealtimeEventListener = (event: unknown) => void;

export interface RealtimeDataChannel {
  addEventListener(
    type: "message" | "close",
    listener: RealtimeEventListener,
  ): void;
  removeEventListener(
    type: "message" | "close",
    listener: RealtimeEventListener,
  ): void;
  close(): void;
}

export interface RealtimeMediaStream {
  getTracks(): Array<{ stop(): void }>;
}

export interface RealtimeMediaRecorder {
  readonly mimeType: string;
  readonly state: string;
  addEventListener(
    type: "dataavailable" | "stop",
    listener: RealtimeEventListener,
  ): void;
  removeEventListener(
    type: "dataavailable" | "stop",
    listener: RealtimeEventListener,
  ): void;
  start(): void;
  stop(): void;
}

export interface RealtimePeerConnection {
  readonly connectionState: string;
  addTrack(track: { stop(): void }, stream: RealtimeMediaStream): void;
  createDataChannel(label: string): RealtimeDataChannel;
  createOffer(): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(description: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  addEventListener(
    type: "connectionstatechange",
    listener: RealtimeEventListener,
  ): void;
  removeEventListener(
    type: "connectionstatechange",
    listener: RealtimeEventListener,
  ): void;
  close(): void;
}

export interface RealtimeEnvironment {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  now: () => number;
  getUserMedia?: (
    constraints: MediaStreamConstraints,
  ) => Promise<RealtimeMediaStream>;
  createPeerConnection?: () => RealtimePeerConnection;
  createMediaRecorder?: (
    stream: RealtimeMediaStream,
    mimeType?: string,
  ) => RealtimeMediaRecorder;
  isMediaRecorderTypeSupported?: (mimeType: string) => boolean;
}

const recorderMimeCandidates = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

export function browserEnvironment(): RealtimeEnvironment {
  const mediaDevices =
    typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  const Peer =
    typeof RTCPeerConnection === "undefined" ? undefined : RTCPeerConnection;
  const Recorder =
    typeof MediaRecorder === "undefined" ? undefined : MediaRecorder;
  return {
    fetch: (input, init) => globalThis.fetch(input, init),
    now: () => Date.now(),
    getUserMedia: mediaDevices?.getUserMedia
      ? (constraints) =>
          mediaDevices.getUserMedia(constraints) as Promise<unknown> as Promise<RealtimeMediaStream>
      : undefined,
    createPeerConnection: Peer
      ? () => new Peer() as unknown as RealtimePeerConnection
      : undefined,
    createMediaRecorder: Recorder
      ? (stream, mimeType) =>
          new Recorder(
            stream as unknown as MediaStream,
            mimeType ? { mimeType } : undefined,
          ) as unknown as RealtimeMediaRecorder
      : undefined,
    isMediaRecorderTypeSupported: Recorder
      ? (mimeType) => Recorder.isTypeSupported(mimeType)
      : undefined,
  };
}

export function selectedRecorderMime(
  environment: RealtimeEnvironment,
): string | undefined {
  return recorderMimeCandidates.find((mimeType) =>
    environment.isMediaRecorderTypeSupported?.(mimeType),
  );
}
