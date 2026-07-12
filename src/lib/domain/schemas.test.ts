import { describe, expect, it } from "vitest";

import { DOMAIN_PACKS } from "./domain-packs";
import { opportunitySuggestionSchema } from "./schemas";

describe("opportunitySuggestionSchema", () => {
  it("requires evidence for every changed field", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: {
        budget: {
          raw: "50 万",
          amountMin: 500000,
          amountMax: 500000,
          currency: "CNY",
        },
      },
      evidence: {},
      confidence: "high",
      reason: "客户修改预算",
    });

    expect(result.success).toBe(false);
  });

  it("accepts NOOP without field changes", () => {
    expect(
      opportunitySuggestionSchema.parse({
        operation: "NOOP",
        targetOpportunityId: null,
        fields: {},
        evidence: {},
        confidence: "high",
        reason: "仅为销售产品介绍",
      }).operation,
    ).toBe("NOOP");
  });

  it("requires evidence for each field when several fields change", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: { name: "华东扩容", stage: "needs_confirmed" },
      evidence: { name: ["segment-1"] },
      confidence: "medium",
      reason: "客户确认扩容需求",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an empty evidence list for a changed field", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: { name: "华东扩容" },
      evidence: { name: [] },
      confidence: "medium",
      reason: "客户确认扩容需求",
    });

    expect(result.success).toBe(false);
  });

  it("requires evidence for every changed nested extension leaf", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: {
        enterpriseSoftware: {
          deploymentMode: "私有化",
          userCount: null,
          subscriptionTerm: null,
          integrations: null,
          migration: null,
          pocRequirement: null,
        },
      },
      evidence: { enterpriseSoftware: ["segment-4"] },
      confidence: "high",
      reason: "客户确认私有化部署",
    });

    expect(result.success).toBe(false);
  });

  it("accepts leaf-path evidence for every nested extension value", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: {
        equipmentProcurement: {
          model: null,
          specification: null,
          quantity: 20,
          delivery: null,
          installation: null,
          warranty: null,
        },
      },
      evidence: {
        "equipmentProcurement.model": ["segment-5"],
        "equipmentProcurement.specification": ["segment-5"],
        "equipmentProcurement.quantity": ["segment-5"],
        "equipmentProcurement.delivery": ["segment-5"],
        "equipmentProcurement.installation": ["segment-5"],
        "equipmentProcurement.warranty": ["segment-5"],
      },
      confidence: "high",
      reason: "客户确认设备数量，其余信息尚待确认",
    });

    expect(result.success).toBe(true);
  });

  it.each([
    {
      fields: { name: "不应出现" },
      evidence: {},
    },
    {
      fields: {},
      evidence: { name: ["segment-1"] },
    },
  ])("rejects NOOP carrying fields or evidence", ({ fields, evidence }) => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "NOOP",
      targetOpportunityId: null,
      fields,
      evidence,
      confidence: "high",
      reason: "没有商机变化",
    });

    expect(result.success).toBe(false);
  });

  it("preserves null as an explicit unknown field value", () => {
    const result = opportunitySuggestionSchema.parse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: { expectedCloseDate: null },
      evidence: { expectedCloseDate: ["segment-2"] },
      confidence: "low",
      reason: "客户表示时间尚未确定",
    });

    expect(result.fields.expectedCloseDate).toBeNull();
  });

  it("rejects unknown keys at the suggestion and nested field levels", () => {
    const extraSuggestionKey = opportunitySuggestionSchema.safeParse({
      operation: "NOOP",
      targetOpportunityId: null,
      fields: {},
      evidence: {},
      confidence: "high",
      reason: "没有商机变化",
      unexpected: true,
    });
    const extraBudgetKey = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: {
        budget: {
          raw: "50 万",
          amountMin: 500000,
          amountMax: 500000,
          currency: "CNY",
          unexpected: true,
        },
      },
      evidence: { budget: ["segment-3"] },
      confidence: "high",
      reason: "客户确认预算",
    });

    expect(extraSuggestionKey.success).toBe(false);
    expect(extraBudgetKey.success).toBe(false);
  });
});

describe("DOMAIN_PACKS", () => {
  it("defines the general, enterprise software, and equipment procurement packs", () => {
    expect(Object.keys(DOMAIN_PACKS)).toEqual([
      "general",
      "enterprise_software",
      "equipment_procurement",
    ]);
    expect(DOMAIN_PACKS.enterprise_software.fields).toContain("pocRequirement");
    expect(DOMAIN_PACKS.equipment_procurement.fields).toContain("warranty");
  });
});
