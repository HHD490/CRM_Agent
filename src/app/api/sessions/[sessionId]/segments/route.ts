import { ApiRouteError, finalSegmentSchema, handleApi, normalizedSegment, parseJson, sessionProjection } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

interface RouteContext { params: Promise<{ sessionId: string }> }

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { sessionId } = await context.params;
    if (!app.repositories.sessions.get(sessionId)) {
      throw new ApiRouteError(404, "not_found", `Session not found: ${sessionId}`);
    }
    const candidate = normalizedSegment(await parseJson(request, finalSegmentSchema), sessionId);
    const stored = app.repositories.segments.insertOrGet(candidate);
    if (stored.kind === "conflict") {
      throw new ApiRouteError(409, "segment_conflict", `Segment ID already exists with different content: ${candidate.id}`);
    }
    if (stored.segment.analysisStatus === "completed") {
      return Response.json(sessionProjection(app, sessionId));
    }
    await app.analyzeSegment(sessionId, candidate.id);
    return Response.json(sessionProjection(app, sessionId));
  });
}
