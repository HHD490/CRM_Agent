import { ApiRouteError, handleApi, sessionProjection } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

interface RouteContext { params: Promise<{ sessionId: string }> }

export async function POST(_request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { sessionId } = await context.params;
    if (!app.repositories.sessions.get(sessionId)) {
      throw new ApiRouteError(404, "not_found", `Session not found: ${sessionId}`);
    }
    app.repositories.sessions.setReconciliationRequired(sessionId, true);
    await app.orchestrator.reconcile(sessionId);
    app.repositories.sessions.setReconciliationRequired(sessionId, false);
    return Response.json(sessionProjection(app, sessionId));
  });
}
