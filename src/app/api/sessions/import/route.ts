import type { TranscriptSegment } from "@/lib/domain/types";
import { SttOutputError } from "@/server/providers/stt/openai-stt";
import { namespacedTranscriptSegmentId } from "@/server/providers/stt/types";
import {
  REPLAY_CATALOG,
  type ReplayScenarioId,
} from "@/server/providers/replay/catalog";
import {
  AudioValidationError,
  parsedWavDurationSeconds,
  validateAudioFile,
} from "@/server/storage/audio-store";
import { sessionProjection } from "@/server/services/api";
import { createProviders } from "@/server/services/provider-factory";
import {
  createRuntime,
  getRuntime,
  type AppRuntime,
} from "@/server/services/runtime";

export const runtime = "nodejs";

type NdjsonEvent =
  | { type: "session"; session: ReturnType<typeof sessionProjection> }
  | { type: "partial"; text: string; segmentId: string | null }
  | {
      type: "final";
      segment: TranscriptSegment;
    }
  | {
      type: "opportunities";
      opportunities: ReturnType<typeof sessionProjection>["opportunities"];
      events: ReturnType<typeof sessionProjection>["events"];
    }
  | { type: "complete"; session: ReturnType<typeof sessionProjection> }
  | {
      type: "error";
      error: { code: string; message: string; retryable: boolean };
      session?: ReturnType<typeof sessionProjection>;
    };

class ImportRequestError extends Error {
  constructor(
    readonly status: 400 | 500,
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

const encoder = new TextEncoder();

function encodedLine(event: NdjsonEvent): Uint8Array {
  return encoder.encode(`${JSON.stringify(event)}\n`);
}

function ndjsonResponse(
  body: ReadableStream<Uint8Array>,
  status = 200,
): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function oneLineError(error: ImportRequestError): Response {
  return ndjsonResponse(
    new ReadableStream({
      start(controller) {
        controller.enqueue(
          encodedLine({
            type: "error",
            error: {
              code: error.code,
              message: error.message,
              retryable: error.retryable,
            },
          }),
        );
        controller.close();
      },
    }),
    error.status,
  );
}

async function requestFile(request: Request): Promise<{
  file: File;
  bytes: Uint8Array;
  title: string;
  mimeType: ReturnType<typeof validateAudioFile>["mimeType"];
  replayScenario: ReplayScenarioId | null;
}> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    throw new ImportRequestError(
      400,
      "validation_error",
      "Recording import requires multipart/form-data",
      false,
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    throw new ImportRequestError(
      400,
      "validation_error",
      error instanceof Error ? error.message : "Invalid multipart body",
      false,
    );
  }
  const value = form.get("file");
  const isFileLike =
    value !== null &&
    typeof value === "object" &&
    "name" in value &&
    typeof value.name === "string" &&
    "type" in value &&
    typeof value.type === "string" &&
    "size" in value &&
    typeof value.size === "number" &&
    "arrayBuffer" in value &&
    typeof value.arrayBuffer === "function";
  if (!isFileLike) {
    throw new ImportRequestError(
      400,
      "validation_error",
      "Multipart field 'file' must contain an audio file",
      false,
    );
  }
  const file = value as File;

  try {
    const initial = validateAudioFile(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const duration =
      initial.extension === "wav" ? parsedWavDurationSeconds(bytes) : null;
    const validated = validateAudioFile(file, duration);
    const rawTitle = form.get("title");
    const title = typeof rawTitle === "string" && rawTitle.trim()
      ? rawTitle.trim().slice(0, 200)
      : "录音导入";
    const rawReplayScenario = form.get("replayScenario");
    const aiMode = process.env.AI_MODE ?? "replay";
    if (aiMode === "replay" && rawReplayScenario === null) {
      throw new ImportRequestError(
        400,
        "validation_error",
        "回放模式不接受普通录音，仅允许内置回放场景",
        false,
      );
    }
    let replayScenario: ReplayScenarioId | null = null;
    if (rawReplayScenario !== null) {
      const isAllowed =
        typeof rawReplayScenario === "string" &&
        Object.hasOwn(REPLAY_CATALOG, rawReplayScenario) &&
        aiMode === "replay";
      if (!isAllowed) {
        throw new ImportRequestError(
          400,
          "validation_error",
          "Replay scenario is unavailable",
          false,
        );
      }
      replayScenario = rawReplayScenario as ReplayScenarioId;
    }
    return {
      file,
      bytes,
      title,
      mimeType: validated.mimeType,
      replayScenario,
    };
  } catch (error) {
    if (error instanceof AudioValidationError) {
      throw new ImportRequestError(400, "validation_error", error.message, false);
    }
    throw error;
  }
}

function retryableFailure(error: unknown): boolean {
  return !(error instanceof AudioValidationError || error instanceof SttOutputError);
}

async function applyAutomaticSpeakerMap(
  app: AppRuntime,
  sessionId: string,
): Promise<void> {
  if (!app.speakerClassifier) return;
  const session = app.repositories.sessions.get(sessionId);
  if (!session) return;

  const segments = app.repositories.segments
    .listBySession(sessionId)
    .map(({ analysisStatus, ...segment }) => {
      void analysisStatus;
      return segment;
    });
  if (new Set(segments.map(({ speaker }) => speaker)).size < 2) return;

  try {
    const inferred = await app.speakerClassifier.classify(segments);
    const nextMap = { ...session.speakerMap };
    for (const mapping of inferred) {
      const manuallyMapped = nextMap[mapping.speaker];
      if (manuallyMapped === "sales" || manuallyMapped === "customer") continue;
      if (mapping.confidence === "high" && mapping.role !== "unknown") {
        nextMap[mapping.speaker] = mapping.role;
      }
    }

    const mappedRoles = new Set(Object.values(nextMap));
    if (!mappedRoles.has("sales") || !mappedRoles.has("customer")) return;
    if (JSON.stringify(nextMap) !== JSON.stringify(session.speakerMap)) {
      app.repositories.sessions.setSpeakerMap(sessionId, nextMap);
    }
  } catch (error) {
    console.warn("Automatic speaker role inference failed; manual mapping remains available", error);
  }
}

function importEventStream(
  app: AppRuntime,
  sessionId: string,
  file: File,
): ReadableStream<Uint8Array> {
  async function* events(): AsyncGenerator<NdjsonEvent> {
    let terminal = false;
    try {
      yield { type: "session", session: sessionProjection(app, sessionId) };
      for await (const event of app.stt.transcribeFile({ sessionId, file })) {
        if (event.type === "partial") {
          yield {
            type: "partial",
            text: event.text,
            segmentId: event.segmentId,
          };
          continue;
        }

        const segment = {
          ...event.segment,
          id: namespacedTranscriptSegmentId(sessionId, event.segment.id),
          sessionId,
          role: "unknown" as const,
          isFinal: true as const,
        };
        const persisted = app.orchestrator.persistFinalSegment(sessionId, segment);
        yield { type: "final", segment };
        const effectiveRole =
          app.repositories.sessions.get(sessionId)?.speakerMap[segment.speaker] ??
          segment.role;
        if (
          effectiveRole === "customer" &&
          persisted.analysisStatus !== "completed"
        ) {
          await app.analyzeSegment(sessionId, segment.id);
        }
        const projection = sessionProjection(app, sessionId);
        yield {
          type: "opportunities",
          opportunities: projection.opportunities,
          events: projection.events,
        };
      }

      await applyAutomaticSpeakerMap(app, sessionId);
      app.repositories.sessions.setReconciliationRequired(sessionId, true);
      const hasMappedCustomer = Object.values(
        app.repositories.sessions.get(sessionId)?.speakerMap ?? {},
      ).includes("customer");
      if (hasMappedCustomer) {
        await app.orchestrator.reconcile(sessionId);
      }
      app.repositories.sessions.setStatus(sessionId, "ended", app.now());
      terminal = true;
      yield { type: "complete", session: sessionProjection(app, sessionId) };
    } catch (error) {
      app.repositories.sessions.setStatus(sessionId, "failed", app.now());
      terminal = true;
      yield {
        type: "error",
        error: {
          code: error instanceof SttOutputError ? "invalid_stt_output" : "import_failed",
          message: error instanceof Error ? error.message : "Recording import failed",
          retryable: retryableFailure(error),
        },
        session: sessionProjection(app, sessionId),
      };
    } finally {
      if (!terminal) {
        app.repositories.sessions.setStatus(sessionId, "disconnected", app.now());
      }
    }
  }

  const iterator = events();
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled) return;
      try {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(encodedLine(next.value));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      cancelled = true;
      await iterator.return(undefined).catch(() => undefined);
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  let upload: Awaited<ReturnType<typeof requestFile>>;
  try {
    upload = await requestFile(request);
  } catch (error) {
    if (error instanceof ImportRequestError) return oneLineError(error);
    return oneLineError(
      new ImportRequestError(500, "internal_error", "Unable to parse recording", true),
    );
  }

  const defaultApp = getRuntime();
  const replayScenario = upload.replayScenario
    ? REPLAY_CATALOG[upload.replayScenario]
    : null;
  const replayProviders = replayScenario
    ? createProviders({ aiMode: "replay", replayScenario })
    : null;
  const app = replayProviders
    ? createRuntime({
        repositories: defaultApp.repositories,
        analyzer: replayProviders.analyzer,
        stt: replayProviders.stt,
        audioStore: defaultApp.audioStore,
        now: defaultApp.now,
        idFactory: defaultApp.idFactory,
      })
    : defaultApp;
  const sessionId = app.idFactory();
  try {
    const trustedSpeakerMap = Object.fromEntries(
      (replayScenario?.segments ?? [])
        .filter(({ role }) => role === "sales" || role === "customer")
        .map(({ speaker, role }) => [speaker, role]),
    );
    app.repositories.sessions.create({
      id: sessionId,
      sourceType: replayScenario ? "replay" : "upload",
      title: upload.title,
      domain: "general",
      domainMode: "auto",
      status: "active",
      speakerMap: trustedSpeakerMap,
      rollingSummary: "",
      reconciliationRequired: false,
      audioPath: null,
      createdAt: app.now(),
      endedAt: null,
    });
    const saved = await app.audioStore.save(
      sessionId,
      upload.mimeType,
      upload.bytes,
    );
    app.repositories.sessions.setAudioPath(sessionId, saved.path);
    return ndjsonResponse(importEventStream(app, sessionId, upload.file));
  } catch (error) {
    const session = app.repositories.sessions.get(sessionId);
    if (session) app.repositories.sessions.setStatus(sessionId, "failed", app.now());
    const event: NdjsonEvent = {
      type: "error",
      error: {
        code: "import_failed",
        message: error instanceof Error ? error.message : "Recording import failed",
        retryable: retryableFailure(error),
      },
      ...(session ? { session: sessionProjection(app, sessionId) } : {}),
    };
    return ndjsonResponse(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encodedLine(event));
          controller.close();
        },
      }),
      500,
    );
  }
}
