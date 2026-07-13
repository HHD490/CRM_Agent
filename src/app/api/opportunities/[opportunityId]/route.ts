import { applyManualEdit, undoAiCreate } from "@/lib/domain/state-manager";
import { ApiRouteError, findOpportunityOwner, handleApi, manualOpportunityFieldsSchema, parseJson } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

interface RouteContext { params: Promise<{ opportunityId: string }> }

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { opportunityId } = await context.params;
    const sessionId = findOpportunityOwner(app, opportunityId);
    if (!sessionId) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${opportunityId}`);
    const fields = await parseJson(request, manualOpportunityFieldsSchema);
    const transition = applyManualEdit({
      opportunities: app.repositories.opportunities.listBySession(sessionId),
      opportunityId,
      fields,
      actor: "user",
      now: app.now(),
      idFactory: app.idFactory,
      existingEventIds: app.repositories.events.idsBySession(sessionId),
    });
    if (transition.rejected.length > 0) {
      throw new ApiRouteError(409, "opportunity_conflict", transition.rejected[0]?.reason ?? "Opportunity update rejected");
    }
    app.repositories.saveTransition(sessionId, transition);
    const updated = app.repositories.opportunities.get(opportunityId);
    if (!updated) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${opportunityId}`);
    return Response.json({ ...updated, sessionId });
  });
}

export async function DELETE(_request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { opportunityId } = await context.params;
    const sessionId = findOpportunityOwner(app, opportunityId);
    if (!sessionId) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${opportunityId}`);
    const transition = undoAiCreate({
      opportunities: app.repositories.opportunities.listBySession(sessionId),
      opportunityId,
      eventHistory: app.repositories.events.listByOpportunity(opportunityId),
      actor: "user",
      now: app.now(),
      idFactory: app.idFactory,
      existingEventIds: app.repositories.events.idsBySession(sessionId),
    });
    if (transition.rejected.some(({ reason }) => reason === "not_ai_created")) {
      throw new ApiRouteError(409, "not_ai_created", "Only AI-created opportunities can be deleted");
    }
    if (transition.rejected.length > 0) {
      throw new ApiRouteError(409, "opportunity_conflict", transition.rejected[0]?.reason ?? "Opportunity deletion rejected");
    }
    app.repositories.saveTransition(sessionId, transition);
    return Response.json({ deleted: true, opportunityId, sessionId });
  });
}
