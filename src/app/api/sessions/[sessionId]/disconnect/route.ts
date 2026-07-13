import {
  ApiRouteError,
  handleApi,
  parseJson,
  realtimeDisconnectSchema,
  sessionProjection,
} from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

interface RouteContext { params: Promise<{ sessionId: string }> }

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { sessionId } = await context.params;
    const current = app.repositories.sessions.get(sessionId);
    if (!current) {
      throw new ApiRouteError(404, "not_found", `Session not found: ${sessionId}`);
    }
    if (current.sourceType !== "realtime") {
      throw new ApiRouteError(
        409,
        "invalid_session_source",
        "Only realtime sessions can be disconnected",
      );
    }
    const input = await parseJson(request, realtimeDisconnectSchema);
    if (current.status !== "active") {
      return Response.json(sessionProjection(app, sessionId));
    }

    const hasDurableConversation =
      app.repositories.segments.listBySession(sessionId).length > 0 ||
      app.repositories.opportunities.listBySession(sessionId).length > 0;
    if (hasDurableConversation) {
      app.repositories.sessions.setReconciliationRequired(sessionId, true);
    }
    app.repositories.sessions.setStatus(sessionId, input.status, app.now());
    return Response.json(sessionProjection(app, sessionId));
  });
}
