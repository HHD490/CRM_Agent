import { describe, expect, it } from "vitest";

import type {
  DomainPack,
  Opportunity,
  OpportunityEvent,
  OpportunityFields,
  OpportunitySuggestion,
} from "./types";

const opportunity: Opportunity = {
  id: "opp-1",
  domain: "enterprise_software",
  fields: {
    title: "华东 CRM 升级",
    customerCompany: "示例科技",
    contactPerson: "李经理",
    needSummary: "升级客户关系管理系统",
    productsServices: ["CRM 企业版"],
    budget: null,
    purchaseTiming: null,
    stage: "needs_confirmed",
    purchaseIntent: "high",
    decisionMakers: ["李经理"],
    nextActions: ["安排方案演示"],
    owner: "王敏",
    enterpriseSoftware: {
      deploymentMode: "私有化",
      userCount: null,
      subscriptionTerm: null,
      integrations: null,
      migration: null,
      pocRequirement: null,
    },
    equipmentProcurement: null,
  },
  fieldConfidence: {
    title: "high",
    customerCompany: "high",
    contactPerson: "medium",
    needSummary: "high",
    productsServices: "medium",
    budget: null,
    purchaseTiming: null,
    stage: "high",
    purchaseIntent: "high",
    decisionMakers: "medium",
    nextActions: "high",
    owner: "high",
    "enterpriseSoftware.deploymentMode": "high",
    "enterpriseSoftware.userCount": null,
    "enterpriseSoftware.subscriptionTerm": null,
    "enterpriseSoftware.integrations": null,
    "enterpriseSoftware.migration": null,
    "enterpriseSoftware.pocRequirement": null,
    "equipmentProcurement.model": null,
    "equipmentProcurement.specification": null,
    "equipmentProcurement.quantity": null,
    "equipmentProcurement.delivery": null,
    "equipmentProcurement.installation": null,
    "equipmentProcurement.warranty": null,
  },
  fieldLocks: { owner: true },
  needsReviewFields: ["budget", "enterpriseSoftware.userCount"],
  createdAt: "2026-07-12T10:00:00.000Z",
  updatedAt: "2026-07-12T10:05:00.000Z",
};

const suggestion: OpportunitySuggestion = {
  operation: "UPDATE",
  targetOpportunityId: "opp-1",
  fields: { enterpriseSoftware: { deploymentMode: "SaaS" } },
  evidence: { "enterpriseSoftware.deploymentMode": ["segment-1"] },
  confidence: "high",
  reason: "客户选择 SaaS",
};

const fieldEvent: OpportunityEvent = {
  id: "event-1",
  opportunityId: "opp-1",
  type: "field_updated",
  field: "enterpriseSoftware.deploymentMode",
  oldValue: "私有化",
  newValue: "SaaS",
  evidenceSegmentIds: ["segment-1"],
  actor: "ai",
  confidence: "high",
  timestamp: "2026-07-12T10:05:00.000Z",
};

const opportunityEvent: OpportunityEvent = {
  id: "event-2",
  opportunityId: "opp-1",
  type: "opportunity_created",
  newValue: opportunity.fields,
  evidenceSegmentIds: ["segment-1"],
  actor: "ai",
  confidence: "high",
  timestamp: "2026-07-12T10:00:00.000Z",
};

const allEventTypes: OpportunityEvent["type"][] = [
  "opportunity_created",
  "field_updated",
  "duplicate_flagged",
  "marked_lost",
  "manual_edit",
  "field_locked",
  "field_unlocked",
  "review_required",
  "review_cleared",
  "opportunities_merged",
  "opportunity_split",
  "ai_create_undone",
  "ai_evidence_retracted",
  "domain_reclassified",
  "sync_status_changed",
];

// @ts-expect-error field-level events require a field
const missingFieldEvent: OpportunityEvent = {
  id: "event-3",
  opportunityId: "opp-1",
  type: "field_locked",
  evidenceSegmentIds: [],
  actor: "user",
  confidence: null,
  timestamp: "2026-07-12T10:06:00.000Z",
};

const inventedFieldEvent: OpportunityEvent = {
  id: "event-4",
  opportunityId: "opp-1",
  type: "opportunity_split",
  // @ts-expect-error opportunity-level events must not invent a field
  field: "title",
  evidenceSegmentIds: [],
  actor: "user",
  confidence: null,
  timestamp: "2026-07-12T10:07:00.000Z",
};

const invalidPurchaseIntent: OpportunityFields = {
  ...opportunity.fields,
  // @ts-expect-error purchase intent is a constrained confidence value
  purchaseIntent: "urgent",
};

const enterprisePack: DomainPack<"enterprise_software"> = {
  id: "enterprise_software",
  label: "企业软件",
  vocabulary: [],
  fields: ["deploymentMode", "userCount"],
};

const invalidEnterprisePack: DomainPack<"enterprise_software"> = {
  id: "enterprise_software",
  label: "错误字段示例",
  vocabulary: [],
  // @ts-expect-error equipment field must not be accepted by enterprise pack
  fields: ["quantity"],
};

describe("domain type contracts", () => {
  it("represents snapshots, nested deltas, locks, review fields, and events", () => {
    expect(opportunity.fieldLocks.owner).toBe(true);
    expect(suggestion.fields.enterpriseSoftware).toEqual({
      deploymentMode: "SaaS",
    });
    expect(fieldEvent.evidenceSegmentIds).toEqual(["segment-1"]);
    expect(opportunityEvent.type).toBe("opportunity_created");
    expect(allEventTypes).toHaveLength(15);
    expect(missingFieldEvent.type).toBe("field_locked");
    expect(inventedFieldEvent.type).toBe("opportunity_split");
    expect(invalidPurchaseIntent.purchaseIntent).toBe("urgent");
    expect(enterprisePack.fields).toEqual(["deploymentMode", "userCount"]);
    expect(invalidEnterprisePack.fields).toEqual(["quantity"]);
  });
});
