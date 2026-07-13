import { describe, expect, it } from "vitest";

import { DOMAIN_PACKS } from "./domain-packs";
import {
  opportunitySchema,
  opportunitySuggestionSchema,
  transcriptSegmentSchema,
} from "./schemas";

describe("opportunitySuggestionSchema", () => {
  it.each([
    { fields: { enterpriseSoftware: { userCount: -1 } }, evidence: { "enterpriseSoftware.userCount": ["seg"] } },
    { fields: { equipmentProcurement: { quantity: -1 } }, evidence: { "equipmentProcurement.quantity": ["seg"] } },
    { fields: { budget: { raw: "-1", amountMin: -1, amountMax: null, currency: "CNY" } }, evidence: { budget: ["seg"] } },
    { fields: { budget: { raw: "20-10", amountMin: 20, amountMax: 10, currency: "CNY" } }, evidence: { budget: ["seg"] } },
  ])("rejects invalid numeric opportunity values: %#", ({ fields, evidence }) => {
    expect(opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields,
      evidence,
      confidence: "high",
      reason: "invalid numeric value",
    }).success).toBe(false);
  });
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
      fields: { title: "华东扩容", stage: "needs_confirmed" },
      evidence: { title: ["segment-1"] },
      confidence: "medium",
      reason: "客户确认扩容需求",
    });

    expect(result.success).toBe(false);
  });

  it("accepts the canonical common field set when every field is evidenced", () => {
    const fields = {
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
    };
    const evidence = Object.fromEntries(
      Object.keys(fields).map((field) => [field, ["segment-canonical"]]),
    );

    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields,
      evidence,
      confidence: "high",
      reason: "形成完整商机摘要",
    });

    expect(result.success).toBe(true);
  });

  it("rejects purchase intent outside high, medium, and low", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: { purchaseIntent: "urgent" },
      evidence: { purchaseIntent: ["segment-intent"] },
      confidence: "high",
      reason: "供应商输出了非标准购买意向",
    });

    expect(result.success).toBe(false);
  });

  it("rejects an empty evidence list for a changed field", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: { title: "华东扩容" },
      evidence: { title: [] },
      confidence: "medium",
      reason: "客户确认扩容需求",
    });

    expect(result.success).toBe(false);
  });

  it("requires evidence for a changed nested extension leaf", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: {
        enterpriseSoftware: {
          deploymentMode: "私有化",
        },
      },
      evidence: { enterpriseSoftware: ["segment-4"] },
      confidence: "high",
      reason: "客户确认私有化部署",
    });

    expect(result.success).toBe(false);
  });

  it("accepts a single-leaf nested extension delta without clearing siblings", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: {
        equipmentProcurement: {
          quantity: 20,
        },
      },
      evidence: {
        "equipmentProcurement.quantity": ["segment-5"],
      },
      confidence: "high",
      reason: "客户确认设备数量，其余信息尚待确认",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.fields.equipmentProcurement).toEqual({ quantity: 20 });
    }
  });

  it("rejects null as an extension delta so unrelated leaves cannot be cleared", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: { enterpriseSoftware: null },
      evidence: {
        "enterpriseSoftware.deploymentMode": ["segment-6"],
        "enterpriseSoftware.userCount": ["segment-6"],
        "enterpriseSoftware.subscriptionTerm": ["segment-6"],
        "enterpriseSoftware.integrations": ["segment-6"],
        "enterpriseSoftware.migration": ["segment-6"],
        "enterpriseSoftware.pocRequirement": ["segment-6"],
      },
      confidence: "high",
      reason: "不允许整体清空扩展字段",
    });

    expect(result.success).toBe(false);
  });

  it("rejects whitespace-only evidence segment IDs", () => {
    const result = opportunitySuggestionSchema.safeParse({
      operation: "UPDATE",
      targetOpportunityId: "opp-1",
      fields: { stage: "needs_confirmed" },
      evidence: { stage: ["   "] },
      confidence: "high",
      reason: "变更商机负责人",
    });

    expect(result.success).toBe(false);
  });

  it.each([
    {
      fields: { title: "不应出现" },
      evidence: {},
    },
    {
      fields: {},
      evidence: { title: ["segment-1"] },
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
      fields: { purchaseTiming: null },
      evidence: { purchaseTiming: ["segment-2"] },
      confidence: "low",
      reason: "客户表示时间尚未确定",
    });

    expect(result.fields.purchaseTiming).toBeNull();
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

describe("stored domain schemas", () => {
  it("strictly validates a stored transcript segment", () => {
    const segment = transcriptSegmentSchema.parse({
      id: "segment-1",
      sessionId: "session-1",
      speaker: "客户",
      role: "customer",
      startMs: 10,
      endMs: 20,
      text: "我们需要 CRM",
      isFinal: true,
      confidence: "high",
    });

    expect(segment.id).toBe("segment-1");
    expect(
      transcriptSegmentSchema.safeParse({ ...segment, unexpected: true }).success,
    ).toBe(false);
  });

  it("strictly validates a stored opportunity snapshot", () => {
    const opportunity = opportunitySchema.parse({
      id: "opp-1",
      domain: "general",
      fields: {
        title: "CRM 升级",
        customerCompany: null,
        contactPerson: null,
        needSummary: null,
        productsServices: null,
        budget: null,
        purchaseTiming: null,
        stage: null,
        purchaseIntent: null,
        decisionMakers: null,
        nextActions: null,
        owner: null,
        enterpriseSoftware: null,
        equipmentProcurement: null,
      },
      fieldConfidence: {
        title: "high",
        customerCompany: null,
        contactPerson: null,
        needSummary: null,
        productsServices: null,
        budget: null,
        purchaseTiming: null,
        stage: null,
        purchaseIntent: null,
        decisionMakers: null,
        nextActions: null,
        owner: null,
        "enterpriseSoftware.deploymentMode": null,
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
      fieldLocks: {},
      needsReviewFields: [],
      createdAt: "2026-07-13T00:00:00.000Z",
      updatedAt: "2026-07-13T00:00:00.000Z",
    });

    expect(opportunity.id).toBe("opp-1");
    expect(
      opportunitySchema.safeParse({ ...opportunity, unexpected: true }).success,
    ).toBe(false);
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
