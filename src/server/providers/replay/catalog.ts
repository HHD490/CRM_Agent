import type {
  AnalysisResult,
  OpportunitySuggestion,
  TranscriptSegment,
} from "@/lib/domain/types";
import type {
  ReplayAnalysisCatalog,
  ReplayOpportunityAliasCatalog,
} from "@/server/providers/analyzer/replay-analyzer";
import type { TranscriptEvent } from "@/server/providers/stt/types";

export interface ReplayScenario {
  segments: TranscriptSegment[];
  transcriptEvents: TranscriptEvent[];
  analysisBySegmentId: ReplayAnalysisCatalog;
  opportunityAliases: ReplayOpportunityAliasCatalog;
}

function deepFreeze<Value>(value: Value): Value {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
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

function noop(reason: string): OpportunitySuggestion {
  return {
    operation: "NOOP",
    targetOpportunityId: null,
    fields: {},
    evidence: {},
    confidence: "high",
    reason,
  };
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

const createEnterprise30: OpportunitySuggestion = {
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
};

const createEnterprise50: OpportunitySuggestion = {
  ...createEnterprise30,
  fields: {
    ...createEnterprise30.fields,
    budget: {
      raw: "五十万",
      amountMin: 500000,
      amountMax: null,
      currency: "CNY",
    },
  },
  evidence: {
    ...createEnterprise30.evidence,
    budget: ["enterprise-budget-50"],
  },
  reason: "全历史确认客户最终预算为五十万元。",
};

const enterprise30Incremental: AnalysisResult = {
  detectedDomain: "enterprise_software",
  rollingSummary: "客户计划采购私有化 CRM，初始预算三十万元。",
  suggestions: [createEnterprise30],
};

const enterprise50Incremental: AnalysisResult = {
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
};

const enterpriseBudgetChange: ReplayScenario = {
  segments: enterpriseSegments,
  opportunityAliases: {
    "opportunity-1": {
      title: "私有化 CRM 采购",
      productsServices: ["CRM"],
      enterpriseSoftware: { deploymentMode: "私有化" },
    },
  },
  transcriptEvents: [
    { type: "partial", text: "我们大约有三十万预算", segmentId: null },
    { type: "final", segment: enterpriseSegments[0]! },
    { type: "partial", text: "预算可以提高", segmentId: "enterprise-budget-50" },
    { type: "final", segment: enterpriseSegments[1]! },
  ],
  analysisBySegmentId: {
    "enterprise-budget-30": {
      incremental: enterprise30Incremental,
      reconcile: {
        empty: enterprise30Incremental,
        populated: {
          ...enterprise30Incremental,
          suggestions: [noop("三十万元历史已完成协调。")],
        },
      },
    },
    "enterprise-budget-50": {
      incremental: enterprise50Incremental,
      reconcile: {
        empty: {
          ...enterprise50Incremental,
          suggestions: [createEnterprise50],
        },
        populated: {
          ...enterprise50Incremental,
          suggestions: [noop("五十万元最终预算已完成协调。")],
        },
      },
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

const salesIntroductionCreate: OpportunitySuggestion = {
  operation: "CREATE",
  targetOpportunityId: null,
  fields: { title: "私有化 CRM", productsServices: ["CRM"] },
  evidence: {
    title: ["sales-introduction"],
    productsServices: ["sales-introduction"],
  },
  confidence: "high",
  reason: "冻结 replay 数据刻意包含建议，以验证 orchestrator 的角色门控。",
};

const salesIntroductionResult: AnalysisResult = {
  detectedDomain: "enterprise_software",
  rollingSummary: "销售介绍了私有化 CRM 和数据迁移服务。",
  suggestions: [salesIntroductionCreate],
};

const salesOnlyIntroduction: ReplayScenario = {
  segments: salesSegments,
  opportunityAliases: {},
  transcriptEvents: [
    { type: "partial", text: "我们提供私有化 CRM", segmentId: null },
    { type: "final", segment: salesSegments[0]! },
  ],
  analysisBySegmentId: {
    "sales-introduction": {
      incremental: salesIntroductionResult,
      reconcile: {
        empty: salesIntroductionResult,
        populated: {
          ...salesIntroductionResult,
          suggestions: [noop("销售介绍场景已存在协调结果。")],
        },
      },
    },
  },
};

export const REPLAY_CATALOG = deepFreeze({
  enterprise_budget_change: enterpriseBudgetChange,
  sales_only_introduction: salesOnlyIntroduction,
});

export type ReplayScenarioId = keyof typeof REPLAY_CATALOG;
