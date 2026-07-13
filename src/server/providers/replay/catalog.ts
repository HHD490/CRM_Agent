import type {
  AnalysisResult,
  DomainId,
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

function transcriptEvents(segments: TranscriptSegment[]): TranscriptEvent[] {
  return segments.flatMap((item) => [
    {
      type: "partial" as const,
      text: item.text.slice(0, Math.max(8, Math.floor(item.text.length * 0.62))),
      segmentId: item.id,
    },
    { type: "final" as const, segment: item },
  ]);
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

function analysis(
  detectedDomain: DomainId,
  rollingSummary: string,
  suggestions: OpportunitySuggestion[],
): AnalysisResult {
  return { detectedDomain, rollingSummary, suggestions };
}

const enterpriseBasicSegments = [
  segment({
    id: "enterprise-basic-need",
    speaker: "customer",
    role: "customer",
    startMs: 0,
    endMs: 6_000,
    text: "华东制造计划为 200 人团队升级 CRM，采用私有化部署，预算 30 万，10 月上线。",
  }),
  segment({
    id: "enterprise-basic-next",
    speaker: "customer",
    role: "customer",
    startMs: 7_000,
    endMs: 10_000,
    text: "下一步请安排产品演示。",
  }),
];

const createEnterpriseBasic: OpportunitySuggestion = {
  operation: "CREATE",
  targetOpportunityId: null,
  fields: {
    title: "华东 CRM 基础需求",
    customerCompany: "华东制造",
    needSummary: "为 200 人团队升级 CRM",
    productsServices: ["CRM"],
    budget: { raw: "30 万", amountMin: 300_000, amountMax: null, currency: "CNY" },
    purchaseTiming: "10 月上线",
    stage: "needs_confirmed",
    purchaseIntent: "high",
    enterpriseSoftware: { deploymentMode: "私有化", userCount: 200 },
  },
  evidence: {
    title: ["enterprise-basic-need"],
    customerCompany: ["enterprise-basic-need"],
    needSummary: ["enterprise-basic-need"],
    productsServices: ["enterprise-basic-need"],
    budget: ["enterprise-basic-need"],
    purchaseTiming: ["enterprise-basic-need"],
    stage: ["enterprise-basic-need"],
    purchaseIntent: ["enterprise-basic-need"],
    "enterpriseSoftware.deploymentMode": ["enterprise-basic-need"],
    "enterpriseSoftware.userCount": ["enterprise-basic-need"],
  },
  confidence: "high",
  reason: "客户给出了企业软件需求、规模、预算和上线计划。",
};

const completeEnterpriseBasic: OpportunitySuggestion = {
  ...createEnterpriseBasic,
  fields: { ...createEnterpriseBasic.fields, nextActions: ["安排产品演示"] },
  evidence: { ...createEnterpriseBasic.evidence, nextActions: ["enterprise-basic-next"] },
  reason: "全量收口补齐下一步行动。",
};

const reconcileEnterpriseBasicNext: OpportunitySuggestion = {
  operation: "UPDATE",
  targetOpportunityId: "enterprise-basic-opportunity",
  fields: { nextActions: ["安排产品演示"] },
  evidence: { nextActions: ["enterprise-basic-next"] },
  confidence: "high",
  reason: "结束会话后从完整上下文补齐演示安排。",
};

const enterpriseBasic: ReplayScenario = {
  segments: enterpriseBasicSegments,
  transcriptEvents: transcriptEvents(enterpriseBasicSegments),
  opportunityAliases: {
    "enterprise-basic-opportunity": {
      title: "华东 CRM 基础需求",
      customerCompany: "华东制造",
    },
  },
  analysisBySegmentId: {
    "enterprise-basic-need": {
      incremental: analysis("enterprise_software", "华东制造计划升级私有化 CRM。", [createEnterpriseBasic]),
      reconcile: {
        empty: analysis("enterprise_software", "华东制造计划升级私有化 CRM。", [createEnterpriseBasic]),
        populated: analysis("enterprise_software", "华东制造计划升级私有化 CRM。", [noop("基础需求已记录。")]),
      },
    },
    "enterprise-basic-next": {
      incremental: analysis("enterprise_software", "客户已提出演示安排，等待收口补齐。", [noop("增量轮刻意遗漏下一步行动。")]),
      reconcile: {
        empty: analysis("enterprise_software", "完整需求与下一步均已确认。", [completeEnterpriseBasic]),
        populated: analysis("enterprise_software", "完整需求与下一步均已确认。", [reconcileEnterpriseBasicNext]),
      },
    },
  },
};

const enterpriseBudgetSegments = [
  segment({
    id: "enterprise-budget-30",
    speaker: "customer",
    role: "customer",
    startMs: 0,
    endMs: 5_000,
    text: "华东制造要升级 CRM，200 人使用，私有化部署，初始预算 30 万，计划 10 月上线。",
  }),
  segment({
    id: "enterprise-budget-50",
    speaker: "customer",
    role: "customer",
    startMs: 6_000,
    endMs: 9_000,
    text: "预算调整为 50 万，其他计划不变。",
  }),
  segment({
    id: "enterprise-budget-next",
    speaker: "customer",
    role: "customer",
    startMs: 10_000,
    endMs: 13_000,
    text: "下一步请安排产品演示。",
  }),
];

const createEnterpriseBudget30: OpportunitySuggestion = {
  operation: "CREATE",
  targetOpportunityId: null,
  fields: {
    title: "华东 CRM 升级项目",
    customerCompany: "华东制造",
    needSummary: "升级 200 人使用的 CRM",
    productsServices: ["CRM"],
    budget: { raw: "30 万", amountMin: 300_000, amountMax: null, currency: "CNY" },
    purchaseTiming: "10 月上线",
    stage: "needs_confirmed",
    purchaseIntent: "high",
    enterpriseSoftware: { deploymentMode: "私有化", userCount: 200 },
  },
  evidence: {
    title: ["enterprise-budget-30"],
    customerCompany: ["enterprise-budget-30"],
    needSummary: ["enterprise-budget-30"],
    productsServices: ["enterprise-budget-30"],
    budget: ["enterprise-budget-30"],
    purchaseTiming: ["enterprise-budget-30"],
    stage: ["enterprise-budget-30"],
    purchaseIntent: ["enterprise-budget-30"],
    "enterpriseSoftware.deploymentMode": ["enterprise-budget-30"],
    "enterpriseSoftware.userCount": ["enterprise-budget-30"],
  },
  confidence: "high",
  reason: "客户确认 CRM 升级需求和初始预算。",
};

const updateEnterpriseBudget50: OpportunitySuggestion = {
  operation: "UPDATE",
  targetOpportunityId: "enterprise-budget-opportunity",
  fields: {
    budget: { raw: "50 万", amountMin: 500_000, amountMax: null, currency: "CNY" },
  },
  evidence: { budget: ["enterprise-budget-50"] },
  confidence: "high",
  reason: "客户明确把预算从 30 万调整为 50 万。",
};

const createEnterpriseBudget50: OpportunitySuggestion = {
  ...createEnterpriseBudget30,
  fields: {
    ...createEnterpriseBudget30.fields,
    budget: { raw: "50 万", amountMin: 500_000, amountMax: null, currency: "CNY" },
  },
  evidence: { ...createEnterpriseBudget30.evidence, budget: ["enterprise-budget-50"] },
  reason: "完整历史确认最终预算为 50 万。",
};

const createEnterpriseBudgetFinal: OpportunitySuggestion = {
  ...createEnterpriseBudget50,
  fields: {
    ...createEnterpriseBudget50.fields,
    nextActions: ["安排产品演示"],
  },
  evidence: {
    ...createEnterpriseBudget50.evidence,
    nextActions: ["enterprise-budget-next"],
  },
  reason: "完整历史确认最终预算和下一步产品演示。",
};

const reconcileEnterpriseBudgetNext: OpportunitySuggestion = {
  operation: "UPDATE",
  targetOpportunityId: "enterprise-budget-opportunity",
  fields: { nextActions: ["安排产品演示"] },
  evidence: { nextActions: ["enterprise-budget-next"] },
  confidence: "high",
  reason: "结束会话后从客户原话补齐产品演示安排。",
};

const enterpriseBudgetChange: ReplayScenario = {
  segments: enterpriseBudgetSegments,
  transcriptEvents: transcriptEvents(enterpriseBudgetSegments),
  opportunityAliases: {
    "enterprise-budget-opportunity": {
      title: "华东 CRM 升级项目",
      customerCompany: "华东制造",
    },
  },
  analysisBySegmentId: {
    "enterprise-budget-30": {
      incremental: analysis("enterprise_software", "华东制造 CRM 初始预算 30 万。", [createEnterpriseBudget30]),
      reconcile: {
        empty: analysis("enterprise_software", "华东制造 CRM 初始预算 30 万。", [createEnterpriseBudget30]),
        populated: analysis("enterprise_software", "华东制造 CRM 初始预算 30 万。", [noop("初始预算已记录。")]),
      },
    },
    "enterprise-budget-50": {
      incremental: analysis("enterprise_software", "华东制造 CRM 最终预算 50 万。", [updateEnterpriseBudget50]),
      reconcile: {
        empty: analysis("enterprise_software", "华东制造 CRM 最终预算 50 万。", [createEnterpriseBudget50]),
        populated: analysis("enterprise_software", "华东制造 CRM 最终预算 50 万。", [noop("最终预算已协调。")]),
      },
    },
    "enterprise-budget-next": {
      incremental: analysis(
        "enterprise_software",
        "客户提出产品演示安排，等待收口补齐。",
        [noop("增量轮刻意遗漏下一步行动。")],
      ),
      reconcile: {
        empty: analysis(
          "enterprise_software",
          "华东制造 CRM 最终预算 50 万，下一步安排产品演示。",
          [createEnterpriseBudgetFinal],
        ),
        populated: analysis(
          "enterprise_software",
          "华东制造 CRM 最终预算 50 万，下一步安排产品演示。",
          [reconcileEnterpriseBudgetNext],
        ),
      },
    },
  },
};

const equipmentSegments = [
  segment({
    id: "equipment-server-need",
    speaker: "buyer",
    role: "customer",
    startMs: 0,
    endMs: 8_000,
    text: "海川物流采购 50 台 ES-420 边缘服务器，用于仓储节点部署边缘计算能力，2U 双路 256GB，6 周内交付，含上架、安装和调试及 3 年原厂维保。",
  }),
];

const createEquipment: OpportunitySuggestion = {
  operation: "CREATE",
  targetOpportunityId: null,
  fields: {
    title: "边缘服务器采购",
    customerCompany: "海川物流",
    needSummary: "仓储节点部署边缘计算能力",
    productsServices: ["边缘服务器"],
    purchaseTiming: "6 周内交付",
    stage: "needs_confirmed",
    purchaseIntent: "high",
    equipmentProcurement: {
      model: "ES-420",
      specification: "2U 双路 256GB",
      quantity: 50,
      delivery: "6 周内",
      installation: "含上架、安装和调试",
      warranty: "3 年原厂维保",
    },
  },
  evidence: {
    title: ["equipment-server-need"],
    customerCompany: ["equipment-server-need"],
    needSummary: ["equipment-server-need"],
    productsServices: ["equipment-server-need"],
    purchaseTiming: ["equipment-server-need"],
    stage: ["equipment-server-need"],
    purchaseIntent: ["equipment-server-need"],
    "equipmentProcurement.model": ["equipment-server-need"],
    "equipmentProcurement.specification": ["equipment-server-need"],
    "equipmentProcurement.quantity": ["equipment-server-need"],
    "equipmentProcurement.delivery": ["equipment-server-need"],
    "equipmentProcurement.installation": ["equipment-server-need"],
    "equipmentProcurement.warranty": ["equipment-server-need"],
  },
  confidence: "high",
  reason: "客户给出了完整设备采购参数和履约要求。",
};

const equipmentProcurement: ReplayScenario = {
  segments: equipmentSegments,
  transcriptEvents: transcriptEvents(equipmentSegments),
  opportunityAliases: {},
  analysisBySegmentId: {
    "equipment-server-need": {
      incremental: analysis("equipment_procurement", "海川物流采购 50 台边缘服务器。", [createEquipment]),
      reconcile: {
        empty: analysis("equipment_procurement", "海川物流采购 50 台边缘服务器。", [createEquipment]),
        populated: analysis("equipment_procurement", "海川物流采购 50 台边缘服务器。", [noop("设备采购字段已完整。")]),
      },
    },
  },
};

const independentSegments = [
  segment({
    id: "independent-crm",
    speaker: "customer",
    role: "customer",
    startMs: 0,
    endMs: 5_000,
    text: "远山集团总部销售团队 120 人采购 SaaS CRM，独立预算 20 万，9 月上线。",
  }),
  segment({
    id: "independent-server",
    speaker: "customer",
    role: "customer",
    startMs: 6_000,
    endMs: 11_000,
    text: "远山集团另一个仓储项目采购 20 台边缘服务器，独立预算 80 万，11 月交付。",
  }),
];

const createIndependentCrm: OpportunitySuggestion = {
  operation: "CREATE",
  targetOpportunityId: null,
  fields: {
    title: "总部 CRM 采购",
    customerCompany: "远山集团",
    needSummary: "总部销售团队使用 CRM",
    productsServices: ["CRM"],
    budget: { raw: "20 万", amountMin: 200_000, amountMax: null, currency: "CNY" },
    purchaseTiming: "9 月上线",
    stage: "needs_confirmed",
    purchaseIntent: "high",
    enterpriseSoftware: { userCount: 120, deploymentMode: "SaaS" },
  },
  evidence: {
    title: ["independent-crm"], customerCompany: ["independent-crm"],
    needSummary: ["independent-crm"], productsServices: ["independent-crm"],
    budget: ["independent-crm"], purchaseTiming: ["independent-crm"],
    stage: ["independent-crm"], purchaseIntent: ["independent-crm"],
    "enterpriseSoftware.userCount": ["independent-crm"],
    "enterpriseSoftware.deploymentMode": ["independent-crm"],
  },
  confidence: "high",
  reason: "总部 CRM 有独立预算和上线时间。",
};

const createIndependentServer: OpportunitySuggestion = {
  operation: "CREATE",
  targetOpportunityId: null,
  fields: {
    title: "仓储边缘服务器项目",
    customerCompany: "远山集团",
    needSummary: "仓储节点采购边缘服务器",
    productsServices: ["边缘服务器"],
    budget: { raw: "80 万", amountMin: 800_000, amountMax: null, currency: "CNY" },
    purchaseTiming: "11 月交付",
    stage: "needs_confirmed",
    purchaseIntent: "high",
    equipmentProcurement: { quantity: 20, delivery: "11 月" },
  },
  evidence: {
    title: ["independent-server"], customerCompany: ["independent-server"],
    needSummary: ["independent-server"], productsServices: ["independent-server"],
    budget: ["independent-server"], purchaseTiming: ["independent-server"],
    stage: ["independent-server"], purchaseIntent: ["independent-server"],
    "equipmentProcurement.quantity": ["independent-server"],
    "equipmentProcurement.delivery": ["independent-server"],
  },
  confidence: "high",
  reason: "仓储设备项目拥有独立预算和时间线。",
};

const twoIndependentOpportunities: ReplayScenario = {
  segments: independentSegments,
  transcriptEvents: transcriptEvents(independentSegments),
  opportunityAliases: {},
  analysisBySegmentId: {
    "independent-crm": {
      incremental: analysis("enterprise_software", "远山集团总部 CRM 项目。", [createIndependentCrm]),
      reconcile: {
        empty: analysis("enterprise_software", "远山集团总部 CRM 项目。", [createIndependentCrm]),
        populated: analysis("enterprise_software", "远山集团总部 CRM 项目。", [noop("总部项目已记录。")]),
      },
    },
    "independent-server": {
      incremental: analysis("equipment_procurement", "远山集团有两套独立采购计划。", [createIndependentServer]),
      reconcile: {
        empty: analysis("equipment_procurement", "远山集团有两套独立采购计划。", [createIndependentCrm, createIndependentServer]),
        populated: analysis("equipment_procurement", "远山集团有两套独立采购计划。", [noop("两套计划保持独立。")]),
      },
    },
  },
};

const ambiguousSegments = [
  segment({
    id: "ambiguous-primary",
    speaker: "customer",
    role: "customer",
    startMs: 0,
    endMs: 4_000,
    text: "星河科技总部要采购 CRM，预算 30 万，部署方式待确认。",
  }),
  segment({
    id: "ambiguous-candidate",
    speaker: "customer",
    role: "customer",
    startMs: 5_000,
    endMs: 9_000,
    text: "华东团队也在看 CRM，但采购主体、预算归属和部署方式都待确认。",
  }),
  segment({
    id: "ambiguous-uncertain",
    speaker: "customer",
    role: "customer",
    startMs: 10_000,
    endMs: 12_000,
    text: "现在还不能确认这是不是总部同一个项目。",
  }),
];

const createAmbiguousPrimary: OpportunitySuggestion = {
  operation: "CREATE", targetOpportunityId: null,
  fields: {
    title: "总部 CRM 采购", customerCompany: "星河科技",
    productsServices: ["CRM"], budget: { raw: "30 万", amountMin: 300_000, amountMax: null, currency: "CNY" },
    stage: "needs_confirmed", purchaseIntent: "high",
    enterpriseSoftware: { deploymentMode: "待确认" },
  },
  evidence: {
    title: ["ambiguous-primary"], customerCompany: ["ambiguous-primary"],
    productsServices: ["ambiguous-primary"], budget: ["ambiguous-primary"],
    stage: ["ambiguous-primary"], purchaseIntent: ["ambiguous-primary"],
    "enterpriseSoftware.deploymentMode": ["ambiguous-primary"],
  },
  confidence: "high", reason: "总部采购计划明确。",
};

const createAmbiguousCandidate: OpportunitySuggestion = {
  operation: "CREATE", targetOpportunityId: null,
  fields: {
    title: "华东团队 CRM 意向", customerCompany: "星河科技",
    needSummary: "华东团队评估 CRM，采购归属待确认", productsServices: ["CRM"],
    stage: "initial_interest", purchaseIntent: "medium",
    enterpriseSoftware: { deploymentMode: "待确认" },
  },
  evidence: {
    title: ["ambiguous-candidate"], customerCompany: ["ambiguous-candidate"],
    needSummary: ["ambiguous-candidate"], productsServices: ["ambiguous-candidate"],
    stage: ["ambiguous-candidate"], purchaseIntent: ["ambiguous-candidate"],
    "enterpriseSoftware.deploymentMode": ["ambiguous-candidate"],
  },
  confidence: "medium", reason: "信息不足以合并，先保留独立候选。",
};

const flagAmbiguousCandidate: OpportunitySuggestion = {
  operation: "FLAG_DUPLICATE",
  targetOpportunityId: "ambiguous-candidate-opportunity",
  fields: {},
  evidence: { needSummary: ["ambiguous-uncertain"] },
  confidence: "medium",
  reason: "客户明确表示可能与总部项目重复，但尚不能确认。",
};

const ambiguousDuplicate: ReplayScenario = {
  segments: ambiguousSegments,
  transcriptEvents: transcriptEvents(ambiguousSegments),
  opportunityAliases: {
    "ambiguous-candidate-opportunity": {
      title: "华东团队 CRM 意向",
      needSummary: "华东团队评估 CRM，采购归属待确认",
    },
  },
  analysisBySegmentId: {
    "ambiguous-primary": {
      incremental: analysis("enterprise_software", "星河科技总部 CRM 项目。", [createAmbiguousPrimary]),
      reconcile: {
        empty: analysis("enterprise_software", "星河科技总部 CRM 项目。", [createAmbiguousPrimary]),
        populated: analysis("enterprise_software", "星河科技总部 CRM 项目。", [noop("总部项目已记录。")]),
      },
    },
    "ambiguous-candidate": {
      incremental: analysis("enterprise_software", "新增华东团队候选项目。", [createAmbiguousCandidate]),
      reconcile: {
        empty: analysis("enterprise_software", "两个 CRM 候选项目。", [createAmbiguousPrimary, createAmbiguousCandidate]),
        populated: analysis("enterprise_software", "两个 CRM 候选项目。", [noop("候选项目已记录。")]),
      },
    },
    "ambiguous-uncertain": {
      incremental: analysis("enterprise_software", "华东项目与总部项目可能重复。", [flagAmbiguousCandidate]),
      reconcile: {
        empty: analysis("enterprise_software", "两个 CRM 候选项目。", [createAmbiguousPrimary, createAmbiguousCandidate]),
        populated: analysis("enterprise_software", "华东项目与总部项目可能重复。", [noop("可能重复标记已保留。")]),
      },
    },
  },
};

const cancelledSegments = [
  segment({
    id: "cancelled-sales-intro",
    speaker: "sales",
    role: "sales",
    startMs: 0,
    endMs: 3_000,
    text: "我们提供 CRM 升级和数据迁移服务。",
  }),
  segment({
    id: "cancelled-customer-need",
    speaker: "customer",
    role: "customer",
    startMs: 4_000,
    endMs: 8_000,
    text: "我们启明零售确实要升级 CRM，也需要数据迁移，预算 40 万，希望下月开始评估。",
  }),
  segment({
    id: "cancelled-customer-stop",
    speaker: "customer",
    role: "customer",
    startMs: 9_000,
    endMs: 12_000,
    text: "这个采购已经明确取消，不再推进。",
  }),
];

const salesOnlyFalseCreate: OpportunitySuggestion = {
  operation: "CREATE", targetOpportunityId: null,
  fields: { title: "销售介绍不应成商机", productsServices: ["CRM"] },
  evidence: { title: ["cancelled-sales-intro"], productsServices: ["cancelled-sales-intro"] },
  confidence: "high", reason: "刻意错误建议，用于验证销售-only 门控。",
};

const createCancelledOpportunity: OpportunitySuggestion = {
  operation: "CREATE", targetOpportunityId: null,
  fields: {
    title: "CRM 评估项目", customerCompany: "启明零售",
    needSummary: "升级 CRM", productsServices: ["CRM"],
    budget: { raw: "40 万", amountMin: 400_000, amountMax: null, currency: "CNY" },
    purchaseTiming: "下月开始评估", stage: "solution_evaluation", purchaseIntent: "high",
    enterpriseSoftware: { migration: "需要" },
  },
  evidence: {
    title: ["cancelled-customer-need"], customerCompany: ["cancelled-customer-need"],
    needSummary: ["cancelled-customer-need"], productsServices: ["cancelled-customer-need"],
    budget: ["cancelled-customer-need"], purchaseTiming: ["cancelled-customer-need"],
    stage: ["cancelled-customer-need"], purchaseIntent: ["cancelled-customer-need"],
    "enterpriseSoftware.migration": ["cancelled-customer-need"],
  },
  confidence: "high", reason: "客户明确表达需求和推进意向。",
};

const markCancelledLost: OpportunitySuggestion = {
  operation: "MARK_LOST",
  targetOpportunityId: "cancelled-opportunity",
  fields: { stage: "lost" },
  evidence: { stage: ["cancelled-customer-stop"] },
  confidence: "high",
  reason: "客户明确取消采购。",
};

const noOpportunityOrCancelled: ReplayScenario = {
  segments: cancelledSegments,
  transcriptEvents: transcriptEvents(cancelledSegments),
  opportunityAliases: {
    "cancelled-opportunity": { title: "CRM 评估项目", customerCompany: "启明零售" },
  },
  analysisBySegmentId: {
    "cancelled-sales-intro": {
      incremental: analysis("enterprise_software", "销售介绍 CRM 服务。", [salesOnlyFalseCreate]),
      reconcile: {
        empty: analysis("enterprise_software", "只有销售介绍。", [salesOnlyFalseCreate]),
        populated: analysis("enterprise_software", "销售介绍不是客户商机。", [noop("销售介绍已忽略。")]),
      },
    },
    "cancelled-customer-need": {
      incremental: analysis("enterprise_software", "启明零售开始评估 CRM。", [createCancelledOpportunity]),
      reconcile: {
        empty: analysis("enterprise_software", "启明零售开始评估 CRM。", [createCancelledOpportunity]),
        populated: analysis("enterprise_software", "启明零售开始评估 CRM。", [noop("需求已记录。")]),
      },
    },
    "cancelled-customer-stop": {
      incremental: analysis("enterprise_software", "启明零售已明确取消 CRM 采购。", [markCancelledLost]),
      reconcile: {
        empty: analysis("enterprise_software", "采购已取消。", [{
          ...createCancelledOpportunity,
          fields: { ...createCancelledOpportunity.fields, stage: "lost" },
          evidence: { ...createCancelledOpportunity.evidence, stage: ["cancelled-customer-stop"] },
        }]),
        populated: analysis("enterprise_software", "启明零售已明确取消 CRM 采购。", [noop("流失状态已保留。")]),
      },
    },
  },
};

const legacySalesSegments = [
  segment({
    id: "sales-introduction",
    speaker: "sales",
    role: "sales",
    startMs: 0,
    endMs: 3_000,
    text: "我们提供私有化 CRM 和数据迁移服务。",
  }),
];

const salesOnlyIntroduction: ReplayScenario = {
  segments: legacySalesSegments,
  transcriptEvents: transcriptEvents(legacySalesSegments),
  opportunityAliases: {},
  analysisBySegmentId: {
    "sales-introduction": {
      incremental: analysis("enterprise_software", "销售介绍了 CRM 服务。", [salesOnlyFalseCreate]),
      reconcile: {
        empty: analysis("enterprise_software", "销售介绍了 CRM 服务。", [salesOnlyFalseCreate]),
        populated: analysis("enterprise_software", "销售介绍了 CRM 服务。", [noop("销售介绍已协调。")]),
      },
    },
  },
};

export const REPLAY_CATALOG = deepFreeze({
  enterprise_basic: enterpriseBasic,
  enterprise_budget_change: enterpriseBudgetChange,
  equipment_procurement: equipmentProcurement,
  two_independent_opportunities: twoIndependentOpportunities,
  ambiguous_duplicate: ambiguousDuplicate,
  no_opportunity_or_cancelled: noOpportunityOrCancelled,
  sales_only_introduction: salesOnlyIntroduction,
});

export type ReplayScenarioId = keyof typeof REPLAY_CATALOG;
