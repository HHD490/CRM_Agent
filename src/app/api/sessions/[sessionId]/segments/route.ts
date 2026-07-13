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
    const existing = app.repositories.segments.get(candidate.id);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(candidate)) {
        throw new ApiRouteError(409, "segment_conflict", `Segment ID already exists with different content: ${candidate.id}`);
      }
      return Response.json(sessionProjection(app, sessionId));
    }
    await app.orchestrator.acceptFinalSegment(sessionId, candidate);
    return Response.json(sessionProjection(app, sessionId));
  });
}
