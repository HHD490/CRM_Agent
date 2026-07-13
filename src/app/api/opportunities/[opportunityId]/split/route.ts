import { z } from "zod";

import { opportunityFieldKeySchema } from "@/lib/domain/schemas";
import { isPopulatedFieldValue } from "@/lib/domain/field-values";
import { splitOpportunity } from "@/lib/domain/state-manager";
import { ApiRouteError, findOpportunityOwner, handleApi, parseJson } from "@/server/services/api";
import { opportunityFieldValue, splitOpportunitySnapshots } from "@/server/services/opportunity-corrections";
import { buildOpportunityLibraryItems, findOpportunityLibraryItem } from "@/server/services/opportunity-library";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

const splitSchema = z.object({
  fields: z.array(opportunityFieldKeySchema).min(1),
  evidenceSegmentIds: z.array(z.string().trim().min(1)).min(1),
  title: z.string().trim().min(1),
}).strict().superRefine((value, context) => {
  if (value.fields.includes("title")) {
    context.addIssue({ code: "custom", path: ["fields"], message: "title is supplied separately" });
  }
  if (new Set(value.fields).size !== value.fields.length) {
    context.addIssue({ code: "custom", path: ["fields"], message: "fields must be unique" });
  }
  if (new Set(value.evidenceSegmentIds).size !== value.evidenceSegmentIds.length) {
    context.addIssue({ code: "custom", path: ["evidenceSegmentIds"], message: "evidenceSegmentIds must be unique" });
  }
});

interface RouteContext { params: Promise<{ opportunityId: string }> }

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const { opportunityId } = await context.params;
    const input = await parseJson(request, splitSchema);
    const sessionId = findOpportunityOwner(app, opportunityId);
    if (!sessionId) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${opportunityId}`);
    const source = app.repositories.opportunities.get(opportunityId);
    if (!source) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${opportunityId}`);

    for (const segmentId of input.evidenceSegmentIds) {
      const segment = app.repositories.segments.get(segmentId);
      if (!segment) throw new ApiRouteError(404, "not_found", `Evidence segment not found: ${segmentId}`);
      if (segment.sessionId !== sessionId) {
        throw new ApiRouteError(409, "cross_session_operation", "Split evidence must belong to the opportunity source session");
      }
    }
    const libraryItem = findOpportunityLibraryItem(app, opportunityId);
    const relatedEvidence = new Set(libraryItem?.evidence.direct.map(({ id }) => id) ?? []);
    if (input.evidenceSegmentIds.some((id) => !relatedEvidence.has(id))) {
      throw new ApiRouteError(409, "opportunity_conflict", "Split evidence must already be linked to this opportunity");
    }
    if (input.fields.some((field) => !isPopulatedFieldValue(opportunityFieldValue(source, field)))) {
      throw new ApiRouteError(409, "opportunity_conflict", "Only populated canonical fields can be split");
    }

    const now = app.now();
    const newOpportunityId = app.idFactory();
    const snapshots = splitOpportunitySnapshots(source, newOpportunityId, input.title, input.fields, now);
    const transition = splitOpportunity({
      opportunities: app.repositories.opportunities.listBySession(sessionId),
      sourceOpportunityId: opportunityId,
      splitOpportunities: [snapshots.retained, snapshots.created],
      fieldAllocations: snapshots.fieldAllocations,
      actor: "user",
      now,
      idFactory: app.idFactory,
      existingEventIds: app.repositories.events.idsBySession(sessionId),
    });
    if (transition.rejected.length > 0) {
      throw new ApiRouteError(409, "opportunity_conflict", transition.rejected[0]?.reason ?? "Split rejected");
    }
    const evidencedTransition = {
      ...transition,
      events: transition.events.map((event) =>
        event.type === "opportunity_split"
          ? {
              ...event,
              evidenceSegmentIds: [],
              newValue: {
                ...(event.newValue && typeof event.newValue === "object" ? event.newValue : {}),
                evidenceAssignments: {
                  [opportunityId]: [],
                  [newOpportunityId]: input.evidenceSegmentIds,
                },
                fieldEvidenceAssignments: {
                  [newOpportunityId]: Object.fromEntries(
                    input.fields.map((field) => [field, input.evidenceSegmentIds]),
                  ),
                },
              },
            }
          : event),
    };
    app.repositories.saveTransition(sessionId, evidencedTransition);
    return Response.json({
      opportunities: buildOpportunityLibraryItems(app).filter((item) => item.sessionId === sessionId),
    });
  });
}
