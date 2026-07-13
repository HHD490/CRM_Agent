import type { AnalysisResult, TranscriptSegment } from "@/lib/domain/types";
import type { TranscriptEvent } from "@/server/providers/stt/types";

export interface GoldenScenario {
  segments: TranscriptSegment[];
  transcriptEvents: TranscriptEvent[];
  analysisBySegmentId: Record<string, AnalysisResult>;
  generatedIds: string[];
}

function segment(input: {
  id: string;
  speaker: string;
  role: TranscriptSegment["role"];
  startMs: number;
  endMs: number;
  text: string;
}): TranscriptSegment {
  return {
    ...input,
    sessionId: "session-1",
    isFinal: true,
    confidence: "high",
  };
}

function deepFreeze<Value>(value: Value): Value {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const enterpriseSegments = [
  segment({
    id: "enterprise-budget-30",
    speaker: "customer",
    role: "customer",
    startMs: 0,
    endMs: 4_000,
    text: "我们大约有三十万预算，想采购一套私有化 CRM。",
  }),
  segment({
    id: "enterprise-budget-50",
    speaker: "customer",
    role: "customer",
    startMs: 5_000,
    endMs: 8_000,
    text: "预算可以提高到五十万。",
  }),
];

const enterpriseBudgetChange: GoldenScenario = {
  segments: enterpriseSegments,
  generatedIds: ["opportunity-1", "event-create", "event-budget-update"],
  transcriptEvents: [
    { type: "partial", text: "我们大约有三十万预算", segmentId: null },
    { type: "final", segment: enterpriseSegments[0]! },
    { type: "partial", text: "预算可以提高", segmentId: "enterprise-budget-50" },
    { type: "final", segment: enterpriseSegments[1]! },
  ],
  analysisBySegmentId: {
    "enterprise-budget-30": {
      detectedDomain: "enterprise_software",
      rollingSummary: "客户计划采购私有化 CRM，初始预算三十万元。",
      suggestions: [
        {
          operation: "CREATE",
          targetOpportunityId: null,
          fields: {
            title: "私有化 CRM 采购",
            productsServices: ["CRM"],
            budget: {
              raw: "三十万",
              amountMin: 300000,
              amountMax: null,
              currency: "CNY",
            },
            enterpriseSoftware: { deploymentMode: "私有化" },
          },
          evidence: {
            title: ["enterprise-budget-30"],
            productsServices: ["enterprise-budget-30"],
            budget: ["enterprise-budget-30"],
            "enterpriseSoftware.deploymentMode": ["enterprise-budget-30"],
          },
          confidence: "high",
          reason: "客户明确提出采购需求和预算。",
        },
      ],
    },
    "enterprise-budget-50": {
      detectedDomain: "enterprise_software",
      rollingSummary: "客户计划采购私有化 CRM，预算更新为五十万元。",
      suggestions: [
        {
          operation: "UPDATE",
          targetOpportunityId: "opportunity-1",
          fields: {
            budget: {
              raw: "五十万",
              amountMin: 500000,
              amountMax: null,
              currency: "CNY",
            },
          },
          evidence: { budget: ["enterprise-budget-50"] },
          confidence: "high",
          reason: "客户修正预算。",
        },
      ],
    },
  },
};

const salesSegments = [
  segment({
    id: "sales-introduction",
    speaker: "sales",
    role: "sales",
    startMs: 0,
    endMs: 3_000,
    text: "我们提供私有化 CRM 和数据迁移服务。",
  }),
];

const salesOnlyIntroduction: GoldenScenario = {
  segments: salesSegments,
  generatedIds: [],
  transcriptEvents: [
    { type: "partial", text: "我们提供私有化 CRM", segmentId: null },
    { type: "final", segment: salesSegments[0]! },
  ],
  analysisBySegmentId: {
    "sales-introduction": {
      detectedDomain: "enterprise_software",
      rollingSummary: "销售介绍了私有化 CRM 和数据迁移服务。",
      suggestions: [
        {
          operation: "CREATE",
          targetOpportunityId: null,
          fields: { title: "私有化 CRM", productsServices: ["CRM"] },
          evidence: {
            title: ["sales-introduction"],
            productsServices: ["sales-introduction"],
          },
          confidence: "high",
          reason: "冻结 fixture 刻意包含建议，以验证 orchestrator 的角色门控。",
        },
      ],
    },
  },
};

export const goldenScenarios = deepFreeze({
  enterpriseBudgetChange,
  salesOnlyIntroduction,
});

export const goldenScenarioFixtures = deepFreeze({
  enterprise_budget_change: enterpriseBudgetChange,
  sales_only_introduction: salesOnlyIntroduction,
});

export type GoldenScenarioId = keyof typeof goldenScenarioFixtures;
