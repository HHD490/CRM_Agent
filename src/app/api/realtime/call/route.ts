import { z } from "zod";

import { ApiRouteError, apiError, type ApiError } from "@/server/services/api";

export const runtime = "nodejs";

const compatibilityOfferSchema = z.object({ sdp: z.string().trim().min(1) }).strict();
const realtimeCallsUrl = "https://api.openai.com/v1/realtime/calls";

async function offerSdp(request: Request): Promise<string> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.startsWith("application/sdp")) {
    const sdp = (await request.text()).trim();
    if (!sdp) throw new ApiRouteError(400, "validation_error", "SDP offer must not be empty");
    return sdp;
  }
  if (contentType.startsWith("application/json")) {
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      throw new ApiRouteError(400, "validation_error", "Request body must be valid JSON");
    }
    const parsed = compatibilityOfferSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiRouteError(400, "validation_error", "Request must contain a valid SDP offer");
    }
    return parsed.data.sdp;
  }
  throw new ApiRouteError(
    400,
    "validation_error",
    "Content-Type must be application/sdp or application/json",
  );
}

function providerError(): Response {
  return Response.json(
    {
      error: {
        code: "realtime_provider_error",
        message: "实时转写连接暂时不可用",
        retryable: true,
      },
    } satisfies ApiError,
    { status: 502 },
  );
}

export async function POST(request: Request): Promise<Response> {
  try {
    const sdp = await offerSdp(request);
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return providerError();

    const session = {
      type: "transcription",
      audio: {
        input: {
          noise_reduction: { type: "near_field" },
          transcription: {
            model: process.env.REALTIME_TRANSCRIPTION_MODEL ?? "gpt-4o-transcribe",
            language: "zh",
          },
          turn_detection: {
            type: "server_vad",
            silence_duration_ms: 500,
          },
        },
      },
    };
    const form = new FormData();
    form.append("sdp", new Blob([sdp], { type: "application/sdp" }), "offer.sdp");
    form.append(
      "session",
      new Blob([JSON.stringify(session)], { type: "application/json" }),
      "session.json",
    );
    const upstream = await fetch(realtimeCallsUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      cache: "no-store",
    });
    if (!upstream.ok) return providerError();
    const answer = await upstream.text();
    return new Response(answer, {
      status: 200,
      headers: { "Content-Type": "application/sdp" },
    });
  } catch (error) {
    return apiError(error);
  }
}
