import {
  AudioNotFoundError,
  AudioRangeError,
  AudioValidationError,
  MAX_AUDIO_BYTES,
  parsedWavDurationSeconds,
  validateAudioBytes,
  validateEvidenceAudioBytes,
} from "@/server/storage/audio-store";
import {
  ApiRouteError,
  apiError,
  handleApi,
} from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ sessionId: string }>;
}

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { sessionId } = await context.params;
    const session = app.repositories.sessions.get(sessionId);
    if (!session) {
      throw new ApiRouteError(404, "not_found", `Session not found: ${sessionId}`);
    }
    const declaredLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_BYTES) {
      throw new ApiRouteError(400, "validation_error", "Audio file exceeds the 25 MB limit");
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    let validated: ReturnType<typeof validateEvidenceAudioBytes>;
    try {
      const validator = session.sourceType === "realtime"
        ? validateEvidenceAudioBytes
        : validateAudioBytes;
      const initial = validator(request.headers.get("content-type"), bytes);
      const duration =
        initial.extension === "wav" ? parsedWavDurationSeconds(bytes) : null;
      validated = validator(
        request.headers.get("content-type"),
        bytes,
        duration,
      );
    } catch (error) {
      if (error instanceof AudioValidationError) {
        throw new ApiRouteError(400, "validation_error", error.message);
      }
      throw error;
    }
    const saved = await app.audioStore.save(sessionId, validated.mimeType, bytes);
    app.repositories.sessions.setAudioPath(sessionId, saved.path);
    return Response.json({
      audioPath: saved.path,
      mimeType: saved.mimeType,
      size: validated.size,
    });
  });
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const app = getRuntime();
  try {
    const { sessionId } = await context.params;
    const session = app.repositories.sessions.get(sessionId);
    if (!session) {
      throw new ApiRouteError(404, "not_found", `Session not found: ${sessionId}`);
    }
    if (!session.audioPath) {
      throw new ApiRouteError(404, "audio_not_found", `Audio not found: ${sessionId}`);
    }
    const audio = await app.audioStore.open(sessionId, request.headers.get("range"));
    return new Response(audio.stream, {
      status: audio.status,
      headers: audio.headers,
    });
  } catch (error) {
    if (error instanceof AudioRangeError) {
      return new Response(null, {
        status: 416,
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes */${error.size}`,
          "Content-Length": "0",
        },
      });
    }
    if (error instanceof AudioNotFoundError) {
      return apiError(new ApiRouteError(404, "audio_not_found", error.message));
    }
    return apiError(error);
  }
}
