import { z } from "zod";

import { mergeOpportunities } from "@/lib/domain/state-manager";
import { ApiRouteError, findOpportunityOwner, handleApi, parseJson } from "@/server/services/api";
import { mergedOpportunitySnapshot } from "@/server/services/opportunity-corrections";
import { findOpportunityLibraryItem } from "@/server/services/opportunity-library";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

const mergeSchema = z.object({ sourceOpportunityId: z.string().trim().min(1) }).strict();

interface RouteContext { params: Promise<{ opportunityId: string }> }

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { opportunityId } = await context.params;
    const { sourceOpportunityId } = await parseJson(request, mergeSchema);
    if (sourceOpportunityId === opportunityId) {
      throw new ApiRouteError(409, "opportunity_conflict", "An opportunity cannot be merged with itself");
    }
    const targetSessionId = findOpportunityOwner(app, opportunityId);
    const sourceSessionId = findOpportunityOwner(app, sourceOpportunityId);
    if (!targetSessionId) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${opportunityId}`);
    if (!sourceSessionId) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${sourceOpportunityId}`);
    if (targetSessionId !== sourceSessionId) {
      throw new ApiRouteError(409, "cross_session_operation", "Only opportunities from the same source session can be merged");
    }

    const opportunities = app.repositories.opportunities.listBySession(targetSessionId);
    const target = opportunities.find(({ id }) => id === opportunityId);
    const source = opportunities.find(({ id }) => id === sourceOpportunityId);
    if (!target || !source) throw new ApiRouteError(404, "not_found", "Opportunity is no longer active");
    const targetProjection = findOpportunityLibraryItem(app, opportunityId);
    const sourceProjection = findOpportunityLibraryItem(app, sourceOpportunityId);
    const directEvidenceSegmentIds = [...new Set([
      ...(targetProjection?.evidence.direct.map(({ id }) => id) ?? []),
      ...(sourceProjection?.evidence.direct.map(({ id }) => id) ?? []),
    ])];
    const now = app.now();
    const mergedId = app.idFactory();
    const transition = mergeOpportunities({
      opportunities,
      sourceOpportunityIds: [opportunityId, sourceOpportunityId],
      mergedOpportunity: mergedOpportunitySnapshot(target, source, mergedId, now),
      actor: "user",
      now,
      idFactory: app.idFactory,
      existingEventIds: app.repositories.events.idsBySession(targetSessionId),
    });
    if (transition.rejected.length > 0) {
      throw new ApiRouteError(409, "opportunity_conflict", transition.rejected[0]?.reason ?? "Merge rejected");
    }
    const evidencedTransition = {
      ...transition,
      events: transition.events.map((event) =>
        event.type === "opportunities_merged"
          ? { ...event, evidenceSegmentIds: directEvidenceSegmentIds }
          : event),
    };
    app.repositories.saveTransition(targetSessionId, evidencedTransition);
    const opportunity = findOpportunityLibraryItem(app, mergedId);
    if (!opportunity) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${mergedId}`);
    return Response.json({ opportunity });
  });
}
