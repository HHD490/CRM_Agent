import { z } from "zod";

import type { OpportunityEvent } from "@/lib/domain/types";
import { ApiRouteError, findOpportunityOwner, handleApi, parseJson } from "@/server/services/api";
import { getRuntime } from "@/server/services/runtime";

export const runtime = "nodejs";

const syncSchema = z.object({
  opportunityId: z.string().trim().min(1),
  simulateFailure: z.boolean().optional(),
}).strict();

function stableExternalId(opportunityId: string): string {
  let hash = 2_166_136_261;
  for (const char of opportunityId) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16_777_619);
  }
  return `CRM-OPP-${String(Math.abs(hash) % 100_000).padStart(5, "0")}`;
}

function responseRecord(record: {
  status: string;
  externalId: string | null;
  error: string | null;
  syncedAt: string;
}) {
  return {
    label: "模拟 CRM 同步",
    status: record.status,
    externalId: record.externalId,
    error: record.error,
    syncedAt: record.syncedAt,
  };
}

export async function POST(request: Request): Promise<Response> {
  return handleApi(async () => {
    const app = getRuntime();
    const input = await parseJson(request, syncSchema);
    const sessionId = findOpportunityOwner(app, input.opportunityId);
    if (!sessionId) throw new ApiRouteError(404, "not_found", `Opportunity not found: ${input.opportunityId}`);
    const recordId = `mock-crm:${input.opportunityId}`;
    const existing = app.repositories.sync.get(recordId);
    const existingAudit = app.repositories.events.listByOpportunity(input.opportunityId).some(
      (event) => event.type === "sync_status_changed"
        && event.newValue !== null
        && typeof event.newValue === "object"
        && (event.newValue as { status?: unknown }).status === existing?.status
        && (event.newValue as { externalId?: unknown }).externalId === existing?.externalId,
    );
    if (!input.simulateFailure && existing?.status === "synced" && existingAudit) {
      return Response.json(responseRecord(existing));
    }

    const failed = input.simulateFailure === true;
    const record = existing?.status === "synced" && !failed
      ? existing
      : {
          id: recordId,
          opportunityId: input.opportunityId,
          target: "模拟 CRM 同步",
          status: failed ? "failed" : "synced",
          externalId: failed ? null : stableExternalId(input.opportunityId),
          error: failed ? "模拟 CRM 同步失败，可安全重试" : null,
          syncedAt: app.now(),
        };
    const event: OpportunityEvent = {
      id: app.idFactory(),
      opportunityId: input.opportunityId,
      type: "sync_status_changed",
      evidenceSegmentIds: [],
      actor: "system",
      confidence: null,
      timestamp: record.syncedAt,
      oldValue: existing ? responseRecord(existing) : null,
      newValue: responseRecord(record),
    };
    app.repositories.saveSyncTransition(sessionId, record, {
      opportunities: app.repositories.opportunities.listBySession(sessionId),
      events: [event],
      rejected: [],
      suppressedEvidenceSegmentIds: [],
    });
    return Response.json(responseRecord(record));
  });
}
