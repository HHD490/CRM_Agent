import { describe, expect, it } from "vitest";

import { opportunityEventSchema } from "./schemas";

const auditMetadata = {
  id: "event-1",
  opportunityId: "opp-1",
  evidenceSegmentIds: ["segment-1"],
  actor: "ai",
  confidence: "high",
  timestamp: "2026-07-12T10:00:00.000Z",
};

const fieldLevelEventTypes = [
  "field_updated",
  "manual_edit",
  "field_locked",
  "field_unlocked",
  "review_required",
  "review_cleared",
] as const;

const opportunityLevelEventTypes = [
  "opportunity_created",
  "duplicate_flagged",
  "marked_lost",
  "opportunities_merged",
  "opportunity_split",
  "ai_create_undone",
  "ai_evidence_retracted",
  "domain_reclassified",
  "sync_status_changed",
] as const;

describe("opportunityEventSchema", () => {
  it.each(fieldLevelEventTypes)("accepts field-level event %s with a field", (type) => {
    const result = opportunityEventSchema.safeParse({
      ...auditMetadata,
      type,
      field: "title",
      oldValue: "旧标题",
      newValue: "新标题",
    });

    expect(result.success).toBe(true);
  });

  it.each(opportunityLevelEventTypes)(
    "accepts opportunity-level event %s without a field",
    (type) => {
      const result = opportunityEventSchema.safeParse({
        ...auditMetadata,
        type,
        newValue: { source: "conversation" },
      });

      expect(result.success).toBe(true);
    },
  );

  it("rejects a field-level event without field", () => {
    expect(
      opportunityEventSchema.safeParse({
        ...auditMetadata,
        type: "field_updated",
        oldValue: "旧标题",
        newValue: "新标题",
      }).success,
    ).toBe(false);
  });

  it("rejects a fabricated field on an opportunity-level event", () => {
    expect(
      opportunityEventSchema.safeParse({
        ...auditMetadata,
        type: "opportunity_created",
        field: "title",
      }).success,
    ).toBe(false);
  });

  it("rejects non-canonical event names", () => {
    expect(
      opportunityEventSchema.safeParse({
        ...auditMetadata,
        type: "FIELD_UPDATED",
        field: "title",
      }).success,
    ).toBe(false);
  });
});
