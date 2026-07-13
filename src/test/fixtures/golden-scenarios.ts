import type {
  Confidence,
  DomainId,
  OpportunityEvent,
  OpportunityFieldConfidence,
  OpportunityFieldKey,
  OpportunityFields,
  OpportunitySuggestionFields,
} from "@/lib/domain/types";
import type { OpportunityProjection } from "@/server/db/repositories";
import {
  REPLAY_CATALOG,
  type ReplayScenarioId,
} from "@/server/providers/replay/catalog";

const now = "2026-07-13T00:00:00.000Z";

function deepFreeze<Value>(value: Value): Value {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function emptyFields(): OpportunityFields {
  return {
    title: null,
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
  };
}

function emptyConfidence(): OpportunityFieldConfidence {
  return {
    title: null,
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
  };
}

const enterpriseEmpty = {
  deploymentMode: null,
  userCount: null,
  subscriptionTerm: null,
  integrations: null,
  migration: null,
  pocRequirement: null,
};

const equipmentEmpty = {
  model: null,
  specification: null,
  quantity: null,
  delivery: null,
  installation: null,
  warranty: null,
};

function expectedFields(input: OpportunitySuggestionFields): OpportunityFields {
  return {
    ...emptyFields(),
    ...input,
    enterpriseSoftware: input.enterpriseSoftware
      ? { ...enterpriseEmpty, ...input.enterpriseSoftware }
      : null,
    equipmentProcurement: input.equipmentProcurement
      ? { ...equipmentEmpty, ...input.equipmentProcurement }
      : null,
  } as OpportunityFields;
}

function populatedFieldKeys(input: OpportunitySuggestionFields): OpportunityFieldKey[] {
  const common = Object.keys(input)
    .filter((field) => field !== "enterpriseSoftware" && field !== "equipmentProcurement")
    .map((field) => field as OpportunityFieldKey);
  const enterprise = Object.keys(input.enterpriseSoftware ?? {})
    .map((field) => `enterpriseSoftware.${field}` as OpportunityFieldKey);
  const equipment = Object.keys(input.equipmentProcurement ?? {})
    .map((field) => `equipmentProcurement.${field}` as OpportunityFieldKey);
  return [...common, ...enterprise, ...equipment];
}

function expectedOpportunity(input: {
  id: string;
  domain: DomainId;
  fields: OpportunitySuggestionFields;
  confidence?: Confidence;
  possibleDuplicate?: boolean;
}): OpportunityProjection {
  const fieldConfidence = emptyConfidence();
  for (const field of populatedFieldKeys(input.fields)) {
    fieldConfidence[field] = input.confidence ?? "high";
  }
  return {
    id: input.id,
    domain: input.domain,
    fields: expectedFields(input.fields),
    fieldConfidence,
    fieldLocks: {},
    needsReviewFields: [],
    createdAt: now,
    updatedAt: now,
    possibleDuplicate: input.possibleDuplicate ?? false,
  };
}

function createEvent(input: {
  id: string;
  opportunity: OpportunityProjection;
  evidenceSegmentIds: string[];
  confidence?: Confidence;
}): OpportunityEvent {
  return {
    id: input.id,
    opportunityId: input.opportunity.id,
    type: "opportunity_created",
    evidenceSegmentIds: input.evidenceSegmentIds,
    fieldEvidence: Object.fromEntries(
      Object.entries(input.opportunity.fieldConfidence)
        .filter(([, confidence]) => confidence !== null)
        .map(([field]) => [field, input.evidenceSegmentIds]),
    ),
    actor: "ai",
    confidence: input.confidence ?? "high",
    timestamp: now,
    newValue: input.opportunity.fields,
  };
}

interface ExpectedProjection {
  domain: DomainId;
  opportunityCountsAfterEachSegment: number[];
  opportunities: OpportunityProjection[];
  events: OpportunityEvent[];
}

function fixture(
  scenarioId: ReplayScenarioId,
  input: {
    generatedIds: string[];
    speakerMap: Record<string, "sales" | "customer" | "unknown">;
    domain: DomainId;
    expectedProjection: ExpectedProjection;
  },
) {
  const scenario = REPLAY_CATALOG[scenarioId];
  const finalSegment = scenario.segments.at(-1)!;
  return {
    ...scenario,
    finalSegments: scenario.segments,
    partialEvents: scenario.transcriptEvents.filter(
      (event): event is Extract<(typeof scenario.transcriptEvents)[number], { type: "partial" }> =>
        event.type === "partial",
    ),
    speakerMap: input.speakerMap,
    domain: input.domain,
    incrementalSuggestions: scenario.segments.map(
      (segment) => scenario.analysisBySegmentId[segment.id]!.incremental.suggestions,
    ),
    reconciliationSuggestions:
      scenario.analysisBySegmentId[finalSegment.id]!.reconcile.populated.suggestions,
    generatedIds: input.generatedIds,
    expectedProjection: input.expectedProjection,
  };
}

const enterpriseBasicFields: OpportunitySuggestionFields = {
  title: "华东 CRM 基础需求",
  customerCompany: "华东制造",
  needSummary: "为 200 人团队升级 CRM",
  productsServices: ["CRM"],
  budget: { raw: "30 万", amountMin: 300_000, amountMax: null, currency: "CNY" },
  purchaseTiming: "10 月上线",
  stage: "needs_confirmed",
  purchaseIntent: "high",
  nextActions: ["安排产品演示"],
  enterpriseSoftware: { deploymentMode: "私有化", userCount: 200 },
};
const enterpriseBasicOpportunity = expectedOpportunity({
  id: "enterprise-basic-opportunity",
  domain: "enterprise_software",
  fields: enterpriseBasicFields,
});
const enterpriseBasicCreationFields = { ...enterpriseBasicFields };
delete enterpriseBasicCreationFields.nextActions;
const enterpriseBasicCreation = expectedOpportunity({
  id: enterpriseBasicOpportunity.id,
  domain: "enterprise_software",
  fields: enterpriseBasicCreationFields,
});

const enterpriseBudget30Fields: OpportunitySuggestionFields = {
  title: "华东 CRM 升级项目",
  customerCompany: "华东制造",
  needSummary: "升级 200 人使用的 CRM",
  productsServices: ["CRM"],
  budget: { raw: "30 万", amountMin: 300_000, amountMax: null, currency: "CNY" },
  purchaseTiming: "10 月上线",
  stage: "needs_confirmed",
  purchaseIntent: "high",
  enterpriseSoftware: { deploymentMode: "私有化", userCount: 200 },
};
const enterpriseBudget50Fields: OpportunitySuggestionFields = {
  ...enterpriseBudget30Fields,
  budget: { raw: "50 万", amountMin: 500_000, amountMax: null, currency: "CNY" },
};
const enterpriseBudgetFinalFields: OpportunitySuggestionFields = {
  ...enterpriseBudget50Fields,
  nextActions: ["安排产品演示"],
};
const enterpriseBudget30Opportunity = expectedOpportunity({
  id: "enterprise-budget-opportunity",
  domain: "enterprise_software",
  fields: enterpriseBudget30Fields,
});
const enterpriseBudget50Opportunity = expectedOpportunity({
  id: "enterprise-budget-opportunity",
  domain: "enterprise_software",
  fields: enterpriseBudgetFinalFields,
});

const equipmentFields: OpportunitySuggestionFields = {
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
};
const equipmentOpportunity = expectedOpportunity({
  id: "equipment-opportunity",
  domain: "equipment_procurement",
  fields: equipmentFields,
});

const independentCrmFields: OpportunitySuggestionFields = {
  title: "总部 CRM 采购",
  customerCompany: "远山集团",
  needSummary: "总部销售团队使用 CRM",
  productsServices: ["CRM"],
  budget: { raw: "20 万", amountMin: 200_000, amountMax: null, currency: "CNY" },
  purchaseTiming: "9 月上线",
  stage: "needs_confirmed",
  purchaseIntent: "high",
  enterpriseSoftware: { userCount: 120, deploymentMode: "SaaS" },
};
const independentServerFields: OpportunitySuggestionFields = {
  title: "仓储边缘服务器项目",
  customerCompany: "远山集团",
  needSummary: "仓储节点采购边缘服务器",
  productsServices: ["边缘服务器"],
  budget: { raw: "80 万", amountMin: 800_000, amountMax: null, currency: "CNY" },
  purchaseTiming: "11 月交付",
  stage: "needs_confirmed",
  purchaseIntent: "high",
  equipmentProcurement: { quantity: 20, delivery: "11 月" },
};
const independentCrmOpportunity = expectedOpportunity({
  id: "independent-opportunity-crm",
  domain: "enterprise_software",
  fields: independentCrmFields,
});
const independentCrmReclassifiedOpportunity = {
  ...independentCrmOpportunity,
  domain: "equipment_procurement" as const,
};
const independentServerOpportunity = expectedOpportunity({
  id: "independent-opportunity-server",
  domain: "equipment_procurement",
  fields: independentServerFields,
});

const ambiguousPrimaryFields: OpportunitySuggestionFields = {
  title: "总部 CRM 采购",
  customerCompany: "星河科技",
  productsServices: ["CRM"],
  budget: { raw: "30 万", amountMin: 300_000, amountMax: null, currency: "CNY" },
  stage: "needs_confirmed",
  purchaseIntent: "high",
  enterpriseSoftware: { deploymentMode: "待确认" },
};
const ambiguousCandidateFields: OpportunitySuggestionFields = {
  title: "华东团队 CRM 意向",
  customerCompany: "星河科技",
  needSummary: "华东团队评估 CRM，采购归属待确认",
  productsServices: ["CRM"],
  stage: "initial_interest",
  purchaseIntent: "medium",
  enterpriseSoftware: { deploymentMode: "待确认" },
};
const ambiguousPrimaryOpportunity = expectedOpportunity({
  id: "ambiguous-opportunity-primary",
  domain: "enterprise_software",
  fields: ambiguousPrimaryFields,
});
const ambiguousCandidateOpportunity = expectedOpportunity({
  id: "ambiguous-opportunity-candidate",
  domain: "enterprise_software",
  fields: ambiguousCandidateFields,
  confidence: "medium",
  possibleDuplicate: true,
});

const cancelledFields: OpportunitySuggestionFields = {
  title: "CRM 评估项目",
  customerCompany: "启明零售",
  needSummary: "升级 CRM",
  productsServices: ["CRM"],
  budget: { raw: "40 万", amountMin: 400_000, amountMax: null, currency: "CNY" },
  purchaseTiming: "下月开始评估",
  stage: "lost",
  purchaseIntent: "high",
  enterpriseSoftware: { migration: "需要" },
};
const cancelledCreationFields: OpportunitySuggestionFields = {
  ...cancelledFields,
  stage: "solution_evaluation",
};
const cancelledOpportunity = expectedOpportunity({
  id: "cancelled-opportunity",
  domain: "enterprise_software",
  fields: cancelledFields,
});
const cancelledCreation = expectedOpportunity({
  id: "cancelled-opportunity",
  domain: "enterprise_software",
  fields: cancelledCreationFields,
});

export const goldenScenarioFixtures = deepFreeze({
  enterprise_basic: fixture("enterprise_basic", {
    generatedIds: [
      "enterprise-basic-opportunity",
      "enterprise-basic-event-01-create",
      "enterprise-basic-event-02-next",
    ],
    speakerMap: { customer: "customer" },
    domain: "enterprise_software",
    expectedProjection: {
      domain: "enterprise_software",
      opportunityCountsAfterEachSegment: [1, 1],
      opportunities: [enterpriseBasicOpportunity],
      events: [
        createEvent({
          id: "enterprise-basic-event-01-create",
          opportunity: enterpriseBasicCreation,
          evidenceSegmentIds: ["enterprise-basic-need"],
        }),
        {
          id: "enterprise-basic-event-02-next",
          opportunityId: enterpriseBasicOpportunity.id,
          type: "field_updated",
          field: "nextActions",
          evidenceSegmentIds: ["enterprise-basic-next"],
          actor: "ai",
          confidence: "high",
          timestamp: now,
          oldValue: null,
          newValue: ["安排产品演示"],
        },
      ],
    },
  }),
  enterprise_budget_change: fixture("enterprise_budget_change", {
    generatedIds: [
      "enterprise-budget-opportunity",
      "enterprise-budget-event-01-create",
      "enterprise-budget-event-02-update",
      "enterprise-budget-event-03-next",
    ],
    speakerMap: { customer: "customer" },
    domain: "enterprise_software",
    expectedProjection: {
      domain: "enterprise_software",
      opportunityCountsAfterEachSegment: [1, 1, 1],
      opportunities: [enterpriseBudget50Opportunity],
      events: [
        createEvent({
          id: "enterprise-budget-event-01-create",
          opportunity: enterpriseBudget30Opportunity,
          evidenceSegmentIds: ["enterprise-budget-30"],
        }),
        {
          id: "enterprise-budget-event-02-update",
          opportunityId: enterpriseBudget50Opportunity.id,
          type: "field_updated",
          field: "budget",
          evidenceSegmentIds: ["enterprise-budget-50"],
          actor: "ai",
          confidence: "high",
          timestamp: now,
          oldValue: enterpriseBudget30Opportunity.fields.budget,
          newValue: enterpriseBudget50Opportunity.fields.budget,
        },
        {
          id: "enterprise-budget-event-03-next",
          opportunityId: enterpriseBudget50Opportunity.id,
          type: "field_updated",
          field: "nextActions",
          evidenceSegmentIds: ["enterprise-budget-next"],
          actor: "ai",
          confidence: "high",
          timestamp: now,
          oldValue: null,
          newValue: ["安排产品演示"],
        },
      ],
    },
  }),
  equipment_procurement: fixture("equipment_procurement", {
    generatedIds: ["equipment-opportunity", "equipment-event-01-create"],
    speakerMap: { buyer: "customer" },
    domain: "equipment_procurement",
    expectedProjection: {
      domain: "equipment_procurement",
      opportunityCountsAfterEachSegment: [1],
      opportunities: [equipmentOpportunity],
      events: [createEvent({
        id: "equipment-event-01-create",
        opportunity: equipmentOpportunity,
        evidenceSegmentIds: ["equipment-server-need"],
      })],
    },
  }),
  two_independent_opportunities: fixture("two_independent_opportunities", {
    generatedIds: [
      "independent-opportunity-crm", "independent-event-01-crm",
      "independent-opportunity-server", "independent-event-02-server",
      "independent-event-03-domain-crm",
    ],
    speakerMap: { customer: "customer" },
    domain: "equipment_procurement",
    expectedProjection: {
      domain: "equipment_procurement",
      opportunityCountsAfterEachSegment: [1, 2],
      opportunities: [independentCrmReclassifiedOpportunity, independentServerOpportunity],
      events: [
        createEvent({
          id: "independent-event-01-crm",
          opportunity: independentCrmOpportunity,
          evidenceSegmentIds: ["independent-crm"],
        }),
        createEvent({
          id: "independent-event-02-server",
          opportunity: independentServerOpportunity,
          evidenceSegmentIds: ["independent-server"],
        }),
        {
          id: "independent-event-03-domain-crm",
          opportunityId: independentCrmOpportunity.id,
          type: "domain_reclassified",
          evidenceSegmentIds: [],
          actor: "system",
          confidence: null,
          timestamp: now,
          oldValue: "enterprise_software",
          newValue: "equipment_procurement",
        },
      ],
    },
  }),
  ambiguous_duplicate: fixture("ambiguous_duplicate", {
    generatedIds: [
      "ambiguous-opportunity-primary", "ambiguous-event-01-primary",
      "ambiguous-opportunity-candidate", "ambiguous-event-02-candidate",
      "ambiguous-event-03-duplicate",
    ],
    speakerMap: { customer: "customer" },
    domain: "enterprise_software",
    expectedProjection: {
      domain: "enterprise_software",
      opportunityCountsAfterEachSegment: [1, 2, 2],
      opportunities: [ambiguousCandidateOpportunity, ambiguousPrimaryOpportunity],
      events: [
        createEvent({
          id: "ambiguous-event-01-primary",
          opportunity: ambiguousPrimaryOpportunity,
          evidenceSegmentIds: ["ambiguous-primary"],
        }),
        createEvent({
          id: "ambiguous-event-02-candidate",
          opportunity: { ...ambiguousCandidateOpportunity, possibleDuplicate: false },
          evidenceSegmentIds: ["ambiguous-candidate"],
          confidence: "medium",
        }),
        {
          id: "ambiguous-event-03-duplicate",
          opportunityId: ambiguousCandidateOpportunity.id,
          type: "duplicate_flagged",
          evidenceSegmentIds: ["ambiguous-uncertain"],
          actor: "ai",
          confidence: "medium",
          timestamp: now,
          newValue: true,
        },
      ],
    },
  }),
  no_opportunity_or_cancelled: fixture("no_opportunity_or_cancelled", {
    generatedIds: [
      "cancelled-opportunity", "cancelled-event-01-create", "cancelled-event-02-lost",
    ],
    speakerMap: { sales: "sales", customer: "customer" },
    domain: "enterprise_software",
    expectedProjection: {
      domain: "enterprise_software",
      opportunityCountsAfterEachSegment: [0, 1, 1],
      opportunities: [cancelledOpportunity],
      events: [
        createEvent({
          id: "cancelled-event-01-create",
          opportunity: cancelledCreation,
          evidenceSegmentIds: ["cancelled-customer-need"],
        }),
        {
          id: "cancelled-event-02-lost",
          opportunityId: cancelledOpportunity.id,
          type: "marked_lost",
          evidenceSegmentIds: ["cancelled-customer-stop"],
          actor: "ai",
          confidence: "high",
          timestamp: now,
          oldValue: "solution_evaluation",
          newValue: "lost",
        },
      ],
    },
  }),
  sales_only_introduction: {
    ...REPLAY_CATALOG.sales_only_introduction,
    generatedIds: [],
  },
});

export const goldenScenarios = deepFreeze({
  enterpriseBasic: goldenScenarioFixtures.enterprise_basic,
  enterpriseBudgetChange: goldenScenarioFixtures.enterprise_budget_change,
  equipmentProcurement: goldenScenarioFixtures.equipment_procurement,
  twoIndependentOpportunities: goldenScenarioFixtures.two_independent_opportunities,
  ambiguousDuplicate: goldenScenarioFixtures.ambiguous_duplicate,
  noOpportunityOrCancelled: goldenScenarioFixtures.no_opportunity_or_cancelled,
  salesOnlyIntroduction: goldenScenarioFixtures.sales_only_introduction,
});

export type GoldenScenarioId = keyof typeof goldenScenarioFixtures;
