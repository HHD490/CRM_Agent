import type {
  OpportunityEvent,
  OpportunityFieldKey,
} from "@/lib/domain/types";
import { opportunityFieldKeySchema } from "@/lib/domain/schemas";
import { isPopulatedFieldValue } from "@/lib/domain/field-values";
import type {
  OpportunityEvidenceSnippet,
  OpportunityLibraryItem,
} from "@/features/opportunities/types";
import { opportunityFieldValue } from "@/server/services/opportunity-corrections";
import type { AppRuntime } from "@/server/services/runtime";

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function splitChildren(event: OpportunityEvent): string[] {
  if (event.type !== "opportunity_split" || !event.newValue || typeof event.newValue !== "object") {
    return [];
  }
  return stringArray((event.newValue as { opportunityIds?: unknown }).opportunityIds);
}

function splitEvidenceAssignments(event: OpportunityEvent): Record<string, string[]> {
  if (event.type !== "opportunity_split" || !event.newValue || typeof event.newValue !== "object") {
    return {};
  }
  const value = (event.newValue as { evidenceAssignments?: unknown }).evidenceAssignments;
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).map(([opportunityId, segmentIds]) => [opportunityId, stringArray(segmentIds)]),
  );
}

function fieldArray(value: unknown): OpportunityFieldKey[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = opportunityFieldKeySchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

function fieldEvidenceRecord(value: unknown): Partial<Record<OpportunityFieldKey, string[]>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Partial<Record<OpportunityFieldKey, string[]>> = {};
  for (const [field, segmentIds] of Object.entries(value)) {
    const parsed = opportunityFieldKeySchema.safeParse(field);
    if (parsed.success) result[parsed.data] = stringArray(segmentIds);
  }
  return result;
}

function fieldEvidenceAssignments(
  event: OpportunityEvent,
): Record<string, Partial<Record<OpportunityFieldKey, string[]>>> {
  if (!event.newValue || typeof event.newValue !== "object" || Array.isArray(event.newValue)) return {};
  const value = event.newValue as {
    fieldEvidenceAssignments?: unknown;
    fieldAllocations?: unknown;
  };
  const explicit = value.fieldEvidenceAssignments;
  if (explicit && typeof explicit === "object" && !Array.isArray(explicit)) {
    return Object.fromEntries(
      Object.entries(explicit).map(([opportunityId, fields]) => [
        opportunityId, fieldEvidenceRecord(fields),
      ]),
    );
  }
  if (event.type !== "opportunity_split" || !value.fieldAllocations
    || typeof value.fieldAllocations !== "object" || Array.isArray(value.fieldAllocations)) {
    return {};
  }
  const evidenceAssignments = splitEvidenceAssignments(event);
  return Object.fromEntries(
    Object.entries(value.fieldAllocations).map(([opportunityId, fields]) => [
      opportunityId,
      Object.fromEntries(
        fieldArray(fields).map((field) => [field, evidenceAssignments[opportunityId] ?? []]),
      ),
    ]),
  );
}

function changedProjectedField(event: OpportunityEvent): OpportunityFieldKey | null {
  if (event.type === "field_updated" || event.type === "manual_edit") return event.field;
  if (event.type === "marked_lost") return "stage";
  return null;
}

function historicalOpportunityIds(
  opportunityId: string,
  events: OpportunityEvent[],
): Set<string> {
  const ids = new Set([opportunityId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const event of events) {
      const mergedSources = event.type === "opportunities_merged" && ids.has(event.opportunityId)
        ? stringArray(event.oldValue)
        : [];
      const splitSource = event.type === "opportunity_split" && splitChildren(event).some((id) => ids.has(id))
        ? [event.opportunityId]
        : [];
      for (const relatedId of [...mergedSources, ...splitSource]) {
        if (!ids.has(relatedId)) {
          ids.add(relatedId);
          changed = true;
        }
      }
    }
  }
  return ids;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export function buildOpportunityLibraryItems(runtime: AppRuntime): OpportunityLibraryItem[] {
  return runtime.repositories.sessions.list().flatMap((session) => {
    const allEvents = runtime.repositories.events.listBySession(session.id);
    const segmentById = new Map(
      runtime.repositories.segments.listBySession(session.id).map((segment) => [
        segment.id,
        {
          id: segment.id,
          speaker: segment.speaker,
          role: session.speakerMap[segment.speaker] ?? "unknown",
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text,
          confidence: segment.confidence,
        } satisfies OpportunityEvidenceSnippet,
      ]),
    );

    return runtime.repositories.opportunities.listBySession(session.id).map((opportunity) => {
      const relatedIds = historicalOpportunityIds(opportunity.id, allEvents);
      const history = allEvents.filter((event) => relatedIds.has(event.opportunityId));
      const allEvidenceIds = unique(history.flatMap((event) => [
        ...event.evidenceSegmentIds,
        ...Object.values(splitEvidenceAssignments(event)).flat(),
      ]));
      const all = allEvidenceIds.flatMap((id) => {
        const segment = segmentById.get(id);
        return segment ? [segment] : [];
      });
      const assignedDirectIds = history.flatMap((event) =>
        splitEvidenceAssignments(event)[opportunity.id] ?? []);
      const assignedAwayIds = history.flatMap((event) => {
        if (event.type !== "opportunity_split" || event.opportunityId !== opportunity.id) return [];
        return Object.entries(splitEvidenceAssignments(event)).flatMap(([targetId, ids]) =>
          targetId === opportunity.id ? [] : ids);
      });
      const directIds = new Set(unique([
        ...history.flatMap((event) => event.opportunityId === opportunity.id ? event.evidenceSegmentIds : []),
        ...assignedDirectIds,
      ]));
      for (const id of assignedAwayIds) directIds.delete(id);
      const direct = all.filter(({ id }) => directIds.has(id));
      const inherited = all.filter(({ id }) => !directIds.has(id));
      const evidenceIdsByField = new Map<OpportunityFieldKey, string[]>();
      for (const event of history) {
        if (event.opportunityId === opportunity.id && event.type === "opportunity_created") {
          for (const [field, segmentIds] of Object.entries(event.fieldEvidence ?? {})) {
            evidenceIdsByField.set(field as OpportunityFieldKey, segmentIds ?? []);
          }
        }
        const changedField = changedProjectedField(event);
        if (event.opportunityId === opportunity.id && changedField) {
          evidenceIdsByField.set(changedField, event.evidenceSegmentIds);
        }
        for (const [field, segmentIds] of Object.entries(
          fieldEvidenceAssignments(event)[opportunity.id] ?? {},
        )) {
          evidenceIdsByField.set(field as OpportunityFieldKey, segmentIds ?? []);
        }
      }
      const byField: Partial<Record<OpportunityFieldKey, OpportunityEvidenceSnippet[]>> = {};
      for (const [field, segmentIds] of evidenceIdsByField) {
        if (!isPopulatedFieldValue(opportunityFieldValue(opportunity, field))) continue;
        const snippets = unique(segmentIds)
          .filter((id) => directIds.has(id))
          .flatMap((id) => {
            const segment = segmentById.get(id);
            return segment ? [segment] : [];
          });
        if (snippets.length > 0) byField[field] = snippets;
      }

      return {
        ...opportunity,
        sessionId: session.id,
        source: {
          sessionId: session.id,
          title: session.title,
          sourceType: session.sourceType,
          createdAt: session.createdAt,
        },
        evidence: { all, direct, inherited, byField },
        history,
      };
    });
  });
}

export function findOpportunityLibraryItem(
  runtime: AppRuntime,
  opportunityId: string,
): OpportunityLibraryItem | null {
  return buildOpportunityLibraryItems(runtime).find(({ id }) => id === opportunityId) ?? null;
}
