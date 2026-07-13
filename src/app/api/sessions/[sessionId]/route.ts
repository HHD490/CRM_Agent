import { ApiRouteError, handleApi, parseJson, sessionProjection, updateSessionSchema } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

interface RouteContext { params: Promise<{ sessionId: string }> }

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const { sessionId } = await context.params;
    return Response.json(sessionProjection(getRuntime(), sessionId));
  });
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { sessionId } = await context.params;
    const current = app.repositories.sessions.get(sessionId);
    if (!current) throw new ApiRouteError(404, "not_found", `Session not found: ${sessionId}`);
    const update = await parseJson(request, updateSessionSchema);
    try {
      await app.orchestrator.updateConfiguration(sessionId, update);
    } catch {
      return Response.json({
        error: {
          code: "reconciliation_pending",
          message: "配置已保存，商机收口待重试",
          retryable: true,
        },
        session: sessionProjection(app, sessionId),
      }, { status: 503 });
    }
    return Response.json(sessionProjection(app, sessionId));
  });
}
