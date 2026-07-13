import { ApiRouteError, handleApi, sessionProjection } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

interface RouteContext { params: Promise<{ sessionId: string }> }

export async function POST(_request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { sessionId } = await context.params;
    const current = app.repositories.sessions.get(sessionId);
    if (!current) {
      throw new ApiRouteError(404, "not_found", `Session not found: ${sessionId}`);
    }
    if (current.sourceType !== "realtime") {
      throw new ApiRouteError(409, "invalid_session_source", "Only realtime sessions can be finished");
    }
    if (current.status === "ended") {
      return Response.json(sessionProjection(app, sessionId));
    }
    if (current.status !== "active") {
      throw new ApiRouteError(409, "session_terminal", "Realtime session is already terminal");
    }

    app.repositories.sessions.setReconciliationRequired(sessionId, true);
    let reconciliationFailed = false;
    try {
      await app.orchestrator.reconcile(sessionId);
    } catch {
      reconciliationFailed = true;
    }
    app.repositories.sessions.setStatus(sessionId, "ended", app.now());
    const session = sessionProjection(app, sessionId);
    if (reconciliationFailed) {
      return Response.json(
        {
          error: {
            code: "reconciliation_pending",
            message: "会话已结束，商机收口待重试",
            retryable: true,
          },
          session,
        },
        { status: 503 },
      );
    }
    return Response.json(session);
  });
}
