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
    const speakerChanged = update.speakerMap !== undefined &&
      JSON.stringify(Object.entries(update.speakerMap).sort()) !== JSON.stringify(Object.entries(current.speakerMap).sort());
    const domainChanged = update.domain !== undefined && update.domain !== current.domain;
    const domainModeChanged = update.domainMode !== undefined && update.domainMode !== current.domainMode;
    const reconciliationRequired =
      speakerChanged || domainChanged || domainModeChanged || current.reconciliationRequired;

    if (speakerChanged || domainChanged || domainModeChanged) {
      app.repositories.sessions.setReconciliationRequired(sessionId, true);
    }
    if (update.speakerMap !== undefined) app.repositories.sessions.setSpeakerMap(sessionId, update.speakerMap);
    if (update.domain !== undefined || update.domainMode !== undefined) {
      app.repositories.sessions.setDomain(
        sessionId,
        update.domain ?? current.domain,
        update.domainMode ?? current.domainMode,
      );
    }
    if (reconciliationRequired) {
      try {
        await app.orchestrator.reconcile(sessionId);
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
    }
    return Response.json(sessionProjection(app, sessionId));
  });
}
