import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_DURATION_SECONDS = 10 * 60;

export type SupportedAudioMime =
  | "audio/mpeg"
  | "audio/wav"
  | "audio/x-wav"
  | "audio/mp4"
  | "audio/x-m4a";

export type EvidenceAudioMime =
  | SupportedAudioMime
  | "audio/webm"
  | "audio/ogg";

type AudioExtension = "mp3" | "wav" | "m4a" | "webm" | "ogg";

export interface ValidatedAudio<Mime extends EvidenceAudioMime = SupportedAudioMime> {
  extension: AudioExtension;
  mimeType: Mime;
  size: number;
}

export interface AudioStore {
  save(
    sessionId: string,
    mimeType: EvidenceAudioMime,
    bytes: Uint8Array,
  ): Promise<{ path: string; mimeType: string }>;
  open(
    sessionId: string,
    rangeHeader: string | null,
  ): Promise<{
    stream: ReadableStream<Uint8Array>;
    status: 200 | 206;
    headers: Headers;
  }>;
}

export class AudioValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AudioValidationError";
  }
}

export class AudioNotFoundError extends Error {
  constructor(sessionId: string) {
    super(`Audio not found for session: ${sessionId}`);
    this.name = "AudioNotFoundError";
  }
}

export class AudioRangeError extends Error {
  constructor(readonly size: number) {
    super("Requested audio byte range is malformed or unsatisfiable");
    this.name = "AudioRangeError";
  }
}

const mimeExtensions: Record<SupportedAudioMime, AudioExtension> = {
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
};

const evidenceMimeExtensions: Record<EvidenceAudioMime, AudioExtension> = {
  ...mimeExtensions,
  "audio/webm": "webm",
  "audio/ogg": "ogg",
};

const extensionMimes: Record<AudioExtension, EvidenceAudioMime> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  webm: "audio/webm",
  ogg: "audio/ogg",
};

const sessionIdPattern = /^[A-Za-z0-9_-]+$/;

export function parseSupportedAudioMime(value: string | null): SupportedAudioMime {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || !(normalized in mimeExtensions)) {
    throw new AudioValidationError("Unsupported audio MIME type");
  }
  return normalized as SupportedAudioMime;
}

export function parseEvidenceAudioMime(value: string | null): EvidenceAudioMime {
  const normalized = value?.split(";", 1)[0]?.trim().toLowerCase();
  if (!normalized || !(normalized in evidenceMimeExtensions)) {
    throw new AudioValidationError("Unsupported realtime evidence audio MIME type");
  }
  return normalized as EvidenceAudioMime;
}

function validateSize(size: number): void {
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new AudioValidationError("Audio file must not be empty");
  }
  if (size > MAX_AUDIO_BYTES) {
    throw new AudioValidationError("Audio file exceeds the 25 MB limit");
  }
}

function validateDuration(durationSeconds: number | null | undefined): void {
  if (durationSeconds === null || durationSeconds === undefined) return;
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    throw new AudioValidationError("Audio duration is invalid");
  }
  if (durationSeconds > MAX_AUDIO_DURATION_SECONDS) {
    throw new AudioValidationError("Audio duration exceeds the 10 minutes limit");
  }
}

export function validateAudioFile(
  file: Pick<File, "name" | "type" | "size">,
  durationSeconds?: number | null,
): ValidatedAudio {
  const mimeType = parseSupportedAudioMime(file.type);
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (extension !== mimeExtensions[mimeType]) {
    throw new AudioValidationError("Audio filename extension does not match its MIME type");
  }
  validateSize(file.size);
  validateDuration(durationSeconds);
  return { extension, mimeType, size: file.size };
}

export function validateAudioBytes(
  mimeValue: string | null,
  bytes: Uint8Array,
  durationSeconds?: number | null,
): ValidatedAudio {
  const mimeType = parseSupportedAudioMime(mimeValue);
  validateSize(bytes.byteLength);
  validateDuration(durationSeconds);
  return {
    extension: mimeExtensions[mimeType],
    mimeType,
    size: bytes.byteLength,
  };
}

export function validateEvidenceAudioBytes(
  mimeValue: string | null,
  bytes: Uint8Array,
  durationSeconds?: number | null,
): ValidatedAudio<EvidenceAudioMime> {
  const mimeType = parseEvidenceAudioMime(mimeValue);
  validateSize(bytes.byteLength);
  validateDuration(durationSeconds);
  return {
    extension: evidenceMimeExtensions[mimeType],
    mimeType,
    size: bytes.byteLength,
  };
}

export function parsedWavDurationSeconds(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset: number, length: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WAVE") return null;

  let byteRate: number | null = null;
  let dataLength: number | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const type = ascii(offset, 4);
    const length = view.getUint32(offset + 4, true);
    const dataOffset = offset + 8;
    if (length > bytes.byteLength - dataOffset) return null;
    if (type === "fmt " && length >= 12) byteRate = view.getUint32(dataOffset + 8, true);
    if (type === "data") dataLength = length;
    offset = dataOffset + length + (length % 2);
  }
  if (!byteRate || dataLength === null) return null;
  return dataLength / byteRate;
}

function validateSessionId(sessionId: string): void {
  if (!sessionIdPattern.test(sessionId)) {
    throw new AudioValidationError("Invalid server session ID for audio storage");
  }
}

function bytesStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function parseRange(
  rangeHeader: string,
  size: number,
): { start: number; end: number } {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
  if (!match || (!match[1] && !match[2])) throw new AudioRangeError(size);

  let start: number;
  let end: number;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      throw new AudioRangeError(size);
    }
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= size ||
    end < start
  ) {
    throw new AudioRangeError(size);
  }
  return { start, end: Math.min(end, size - 1) };
}

export class LocalAudioStore implements AudioStore {
  private readonly sessionSaveLocks = new Map<string, Promise<void>>();

  constructor(
    private readonly root = path.join(
      /*turbopackIgnore: true*/ process.cwd(),
      "data",
      "audio",
    ),
  ) {}

  async save(
    sessionId: string,
    mimeType: EvidenceAudioMime,
    bytes: Uint8Array,
  ): Promise<{ path: string; mimeType: string }> {
    validateSessionId(sessionId);
    const validated = validateEvidenceAudioBytes(mimeType, bytes);
    const previous = this.sessionSaveLocks.get(sessionId) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.sessionSaveLocks.set(sessionId, tail);
    await previous;
    try {
      await mkdir(this.root, { recursive: true });
      const target = path.join(
        /*turbopackIgnore: true*/ this.root,
        `${sessionId}.${validated.extension}`,
      );
      const temporary = path.join(
        /*turbopackIgnore: true*/ this.root,
        `.${sessionId}.${randomUUID()}.tmp`,
      );
      try {
        await writeFile(temporary, bytes);
        await rename(temporary, target);
      } finally {
        await unlink(temporary).catch(() => undefined);
      }

      await Promise.all(
        (Object.keys(extensionMimes) as AudioExtension[])
          .filter((extension) => extension !== validated.extension)
          .map((extension) =>
            unlink(
              path.join(
                /*turbopackIgnore: true*/ this.root,
                `${sessionId}.${extension}`,
              ),
            ).catch(() => undefined),
          ),
      );
      return {
        path: `data/audio/${sessionId}.${validated.extension}`,
        mimeType: validated.mimeType,
      };
    } finally {
      release();
      if (this.sessionSaveLocks.get(sessionId) === tail) {
        this.sessionSaveLocks.delete(sessionId);
      }
    }
  }

  async open(sessionId: string, rangeHeader: string | null) {
    validateSessionId(sessionId);
    let located: { path: string; extension: AudioExtension; size: number } | undefined;
    for (const extension of Object.keys(extensionMimes) as AudioExtension[]) {
      const candidate = path.join(
        /*turbopackIgnore: true*/ this.root,
        `${sessionId}.${extension}`,
      );
      const metadata = await stat(candidate).catch(() => null);
      if (metadata?.isFile()) {
        located = { path: candidate, extension, size: metadata.size };
        break;
      }
    }
    if (!located) throw new AudioNotFoundError(sessionId);

    const allBytes = new Uint8Array(await readFile(located.path));
    const headers = new Headers({
      "Accept-Ranges": "bytes",
      "Content-Type": extensionMimes[located.extension],
    });
    if (rangeHeader === null) {
      headers.set("Content-Length", String(located.size));
      return { stream: bytesStream(allBytes), status: 200 as const, headers };
    }

    const range = parseRange(rangeHeader, located.size);
    const selected = allBytes.slice(range.start, range.end + 1);
    headers.set("Content-Range", `bytes ${range.start}-${range.end}/${located.size}`);
    headers.set("Content-Length", String(selected.byteLength));
    return { stream: bytesStream(selected), status: 206 as const, headers };
  }
}
