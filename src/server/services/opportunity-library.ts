import type {
  OpportunityEvent,
  OpportunityFieldKey,
} from "@/lib/domain/types";
import type {
  OpportunityEvidenceSnippet,
  OpportunityLibraryItem,
} from "@/features/opportunities/types";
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
      const byField: Partial<Record<OpportunityFieldKey, OpportunityEvidenceSnippet[]>> = {};
      for (const event of history) {
        if (!("field" in event) || !event.field || event.evidenceSegmentIds.length === 0) continue;
        const current = byField[event.field] ?? [];
        const known = new Set(current.map(({ id }) => id));
        byField[event.field] = [
          ...current,
          ...event.evidenceSegmentIds.flatMap((id) => {
            const segment = segmentById.get(id);
            return segment && !known.has(id) ? [segment] : [];
          }),
        ];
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
