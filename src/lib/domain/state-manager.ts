import { opportunitySuggestionSchema } from "./schemas";
import type {
  Confidence,
  DomainId,
  EnterpriseSoftwareFields,
  EquipmentProcurementFields,
  Opportunity,
  OpportunityEvent,
  OpportunityFieldConfidence,
  OpportunityFieldKey,
  OpportunityFields,
  OpportunitySuggestion,
  OpportunitySuggestionFields,
} from "./types";

type Actor = OpportunityEvent["actor"];
type IdFactory = () => string;

export interface RejectedChange {
  field?: OpportunityFieldKey;
  reason: string;
  evidenceSegmentIds: string[];
}

export interface TransitionResult {
  opportunities: Opportunity[];
  events: OpportunityEvent[];
  rejected: RejectedChange[];
  suppressedEvidenceSegmentIds: string[];
}

interface TransitionDependencies {
  opportunities: Opportunity[];
  actor: Actor;
  now: string;
  idFactory: IdFactory;
  existingEventIds?: string[];
}

export interface ApplySuggestionInput extends TransitionDependencies {
  suggestion: OpportunitySuggestion;
  suppressedEvidenceSegmentIds?: string[];
  effectiveDomain?: DomainId;
}

export interface ApplyManualEditInput extends TransitionDependencies {
  opportunityId: string;
  fields: OpportunitySuggestionFields;
  actor: "user";
}

export interface MergeOpportunitiesInput extends TransitionDependencies {
  sourceOpportunityIds: string[];
  mergedOpportunity: Opportunity;
}

export interface SplitOpportunityInput extends TransitionDependencies {
  sourceOpportunityId: string;
  splitOpportunities: Opportunity[];
  fieldAllocations: Record<string, readonly OpportunityFieldKey[]>;
}

export interface UndoAiCreateInput extends TransitionDependencies {
  opportunityId: string;
  eventHistory: OpportunityEvent[];
}

interface FieldChange {
  field: OpportunityFieldKey;
  value: unknown;
}

const commonFieldNames = [
  "title",
  "customerCompany",
  "contactPerson",
  "needSummary",
  "productsServices",
  "budget",
  "purchaseTiming",
  "stage",
  "purchaseIntent",
  "decisionMakers",
  "nextActions",
  "owner",
] as const;

const criticalFields = new Set<OpportunityFieldKey>([
  "budget",
  "purchaseTiming",
  "enterpriseSoftware.userCount",
  "equipmentProcurement.quantity",
]);

const validFieldKeys = new Set<OpportunityFieldKey>([
  ...commonFieldNames,
  "enterpriseSoftware.deploymentMode",
  "enterpriseSoftware.userCount",
  "enterpriseSoftware.subscriptionTerm",
  "enterpriseSoftware.integrations",
  "enterpriseSoftware.migration",
  "enterpriseSoftware.pocRequirement",
  "equipmentProcurement.model",
  "equipmentProcurement.specification",
  "equipmentProcurement.quantity",
  "equipmentProcurement.delivery",
  "equipmentProcurement.installation",
  "equipmentProcurement.warranty",
]);

function unchanged(
  opportunities: Opportunity[],
  rejected: RejectedChange[] = [],
): TransitionResult {
  return {
    opportunities,
    events: [],
    rejected,
    suppressedEvidenceSegmentIds: [],
  };
}

class IdCollisionError extends Error {}

function withUniqueGeneratedIds<Input extends TransitionDependencies>(
  input: Input,
  transition: (guardedInput: Input) => TransitionResult,
): TransitionResult {
  const occupiedIds = new Set([
    ...input.opportunities.map(({ id }) => id),
    ...(input.existingEventIds ?? []),
  ]);
  const generatedIds = new Set<string>();
  const guardedInput = {
    ...input,
    idFactory: () => {
      const id = input.idFactory();
      if (occupiedIds.has(id) || generatedIds.has(id)) {
        throw new IdCollisionError();
      }
      generatedIds.add(id);
      return id;
    },
  } as Input;

  try {
    return transition(guardedInput);
  } catch (error) {
    if (!(error instanceof IdCollisionError)) throw error;
    return unchanged(input.opportunities, [
      { reason: "id_collision", evidenceSegmentIds: [] },
    ]);
  }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function deepClone<Value>(value: Value): Value {
  return structuredClone(value);
}

function allEvidence(suggestion: OpportunitySuggestion): string[] {
  return unique(Object.values(suggestion.evidence).flatMap((ids) => ids ?? []));
}

function flattenFields(fields: OpportunitySuggestionFields): FieldChange[] {
  const changes: FieldChange[] = [];

  for (const field of commonFieldNames) {
    if (Object.prototype.hasOwnProperty.call(fields, field)) {
      changes.push({ field, value: fields[field] });
    }
  }

  for (const [field, value] of Object.entries(
    fields.enterpriseSoftware ?? {},
  )) {
    changes.push({
      field: `enterpriseSoftware.${field}` as OpportunityFieldKey,
      value,
    });
  }

  for (const [field, value] of Object.entries(
    fields.equipmentProcurement ?? {},
  )) {
    changes.push({
      field: `equipmentProcurement.${field}` as OpportunityFieldKey,
      value,
    });
  }

  return changes;
}

function getField(opportunity: Opportunity, field: OpportunityFieldKey): unknown {
  if (field.startsWith("enterpriseSoftware.")) {
    const leaf = field.slice("enterpriseSoftware.".length) as keyof EnterpriseSoftwareFields;
    return opportunity.fields.enterpriseSoftware?.[leaf] ?? null;
  }
  if (field.startsWith("equipmentProcurement.")) {
    const leaf = field.slice("equipmentProcurement.".length) as keyof EquipmentProcurementFields;
    return opportunity.fields.equipmentProcurement?.[leaf] ?? null;
  }
  return opportunity.fields[field as keyof OpportunityFields];
}

function valuesEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function setField(
  fields: OpportunityFields,
  field: OpportunityFieldKey,
  value: unknown,
): OpportunityFields {
  if (field.startsWith("enterpriseSoftware.")) {
    const leaf = field.slice("enterpriseSoftware.".length) as keyof EnterpriseSoftwareFields;
    return {
      ...fields,
      enterpriseSoftware: {
        ...emptyEnterpriseFields(),
        ...fields.enterpriseSoftware,
        [leaf]: value,
      } as EnterpriseSoftwareFields,
    };
  }
  if (field.startsWith("equipmentProcurement.")) {
    const leaf = field.slice("equipmentProcurement.".length) as keyof EquipmentProcurementFields;
    return {
      ...fields,
      equipmentProcurement: {
        ...emptyEquipmentFields(),
        ...fields.equipmentProcurement,
        [leaf]: value,
      } as EquipmentProcurementFields,
    };
  }
  return { ...fields, [field]: value } as OpportunityFields;
}

function emptyEnterpriseFields(): EnterpriseSoftwareFields {
  return {
    deploymentMode: null,
    userCount: null,
    subscriptionTerm: null,
    integrations: null,
    migration: null,
    pocRequirement: null,
  };
}

function emptyEquipmentFields(): EquipmentProcurementFields {
  return {
    model: null,
    specification: null,
    quantity: null,
    delivery: null,
    installation: null,
    warranty: null,
  };
}

function emptyOpportunityFields(): OpportunityFields {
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

function emptyFieldConfidence(): OpportunityFieldConfidence {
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

function inferDomain(changes: FieldChange[]): DomainId {
  if (changes.some(({ field }) => field.startsWith("enterpriseSoftware."))) {
    return "enterprise_software";
  }
  if (changes.some(({ field }) => field.startsWith("equipmentProcurement."))) {
    return "equipment_procurement";
  }
  return "general";
}

function auditEvent(
  input: Pick<TransitionDependencies, "actor" | "now" | "idFactory">,
  opportunityId: string,
  confidence: Confidence | null,
  event: Omit<OpportunityEvent, "id" | "opportunityId" | "actor" | "confidence" | "timestamp">,
): OpportunityEvent {
  return {
    id: input.idFactory(),
    opportunityId,
    actor: input.actor,
    confidence,
    timestamp: input.now,
    ...event,
  } as OpportunityEvent;
}

function replaceOpportunity(
  opportunities: Opportunity[],
  replacement: Opportunity,
): Opportunity[] {
  return opportunities.map((item) =>
    item.id === replacement.id ? replacement : item,
  );
}

function createFromSuggestion(
  input: ApplySuggestionInput,
  suggestion: OpportunitySuggestion,
): TransitionResult {
  const evidenceSegmentIds = allEvidence(suggestion);
  const changes = flattenFields(suggestion.fields);
  if (changes.length === 0) {
    return unchanged(input.opportunities, [
      { reason: "empty_create", evidenceSegmentIds: [] },
    ]);
  }
  const suppressed = new Set(input.suppressedEvidenceSegmentIds ?? []);
  if (
    evidenceSegmentIds.length > 0 &&
    evidenceSegmentIds.every((id) => suppressed.has(id))
  ) {
    return unchanged(input.opportunities, [
      { reason: "suppressed_evidence", evidenceSegmentIds },
    ]);
  }

  let fields = emptyOpportunityFields();
  const fieldConfidence = emptyFieldConfidence();
  const needsReviewFields: OpportunityFieldKey[] = [];
  for (const change of changes) {
    fields = setField(fields, change.field, change.value);
    fieldConfidence[change.field] = suggestion.confidence;
    if (suggestion.confidence === "low" && criticalFields.has(change.field)) {
      needsReviewFields.push(change.field);
    }
  }

  const opportunityId = input.idFactory();
  const created: Opportunity = {
    id: opportunityId,
    domain: input.effectiveDomain ?? inferDomain(changes),
    fields,
    fieldConfidence,
    fieldLocks: {},
    needsReviewFields,
    createdAt: input.now,
    updatedAt: input.now,
  };
  const events: OpportunityEvent[] = [
    auditEvent(input, opportunityId, suggestion.confidence, {
      type: "opportunity_created",
      evidenceSegmentIds,
      fieldEvidence: deepClone(suggestion.evidence),
      newValue: fields,
    }),
  ];
  for (const field of needsReviewFields) {
    events.push(
      auditEvent(input, opportunityId, suggestion.confidence, {
        type: "review_required",
        field,
        evidenceSegmentIds: suggestion.evidence[field] ?? [],
        newValue: true,
      }),
    );
  }

  return {
    opportunities: [...input.opportunities, created],
    events,
    rejected: [],
    suppressedEvidenceSegmentIds: [],
  };
}

function updateFields(
  input: ApplySuggestionInput,
  target: Opportunity,
  suggestion: OpportunitySuggestion,
): TransitionResult {
  const changes = flattenFields(suggestion.fields).filter(
    ({ field, value }) => !valuesEqual(getField(target, field), value),
  );
  const locked = changes.filter(
    ({ field }) => input.actor === "ai" && target.fieldLocks[field],
  );
  if (locked.length > 0) {
    return unchanged(
      input.opportunities,
      locked.map(({ field }) => ({
        field,
        reason: "manual_lock",
        evidenceSegmentIds: suggestion.evidence[field] ?? [],
      })),
    );
  }

  if (changes.length === 0) return unchanged(input.opportunities);

  let fields = target.fields;
  const fieldConfidence = { ...target.fieldConfidence };
  let needsReviewFields = [...target.needsReviewFields];
  const events: OpportunityEvent[] = [];

  for (const change of changes) {
    const oldValue = getField(target, change.field);
    fields = setField(fields, change.field, change.value);
    fieldConfidence[change.field] = suggestion.confidence;
    events.push(
      auditEvent(input, target.id, suggestion.confidence, {
        type: "field_updated",
        field: change.field,
        oldValue,
        newValue: change.value,
        evidenceSegmentIds: suggestion.evidence[change.field] ?? [],
      }),
    );

    const wasInReview = needsReviewFields.includes(change.field);
    const requiresReview =
      suggestion.confidence === "low" && criticalFields.has(change.field);
    if (requiresReview && !wasInReview) {
      needsReviewFields.push(change.field);
      events.push(
        auditEvent(input, target.id, suggestion.confidence, {
          type: "review_required",
          field: change.field,
          evidenceSegmentIds: suggestion.evidence[change.field] ?? [],
          oldValue: false,
          newValue: true,
        }),
      );
    } else if (suggestion.confidence === "high" && wasInReview) {
      needsReviewFields = needsReviewFields.filter(
        (field) => field !== change.field,
      );
      events.push(
        auditEvent(input, target.id, suggestion.confidence, {
          type: "review_cleared",
          field: change.field,
          evidenceSegmentIds: suggestion.evidence[change.field] ?? [],
          oldValue: true,
          newValue: false,
        }),
      );
    }
  }

  const updated: Opportunity = {
    ...target,
    fields,
    fieldConfidence,
    needsReviewFields,
    updatedAt: input.now,
  };
  return {
    opportunities: replaceOpportunity(input.opportunities, updated),
    events,
    rejected: [],
    suppressedEvidenceSegmentIds: [],
  };
}

export function applySuggestion(input: ApplySuggestionInput): TransitionResult {
  return withUniqueGeneratedIds(input, applySuggestionWithUniqueIds);
}

function applySuggestionWithUniqueIds(
  input: ApplySuggestionInput,
): TransitionResult {
  const suggestion = opportunitySuggestionSchema.parse(input.suggestion);
  if (suggestion.operation === "NOOP") return unchanged(input.opportunities);
  if (suggestion.operation === "CREATE") {
    return createFromSuggestion(input, suggestion);
  }

  const target = input.opportunities.find(
    (item) => item.id === suggestion.targetOpportunityId,
  );
  if (!target) {
    return unchanged(input.opportunities, [
      {
        reason: "target_not_found",
        evidenceSegmentIds: allEvidence(suggestion),
      },
    ]);
  }

  if (suggestion.operation === "FLAG_DUPLICATE") {
    return {
      opportunities: input.opportunities,
      events: [
        auditEvent(input, target.id, suggestion.confidence, {
          type: "duplicate_flagged",
          evidenceSegmentIds: allEvidence(suggestion),
          newValue: true,
        }),
      ],
      rejected: [],
      suppressedEvidenceSegmentIds: [],
    };
  }

  if (suggestion.operation === "MARK_LOST") {
    const stage = suggestion.fields.stage;
    const evidenceSegmentIds = suggestion.evidence.stage ?? [];
    const changedFields = flattenFields(suggestion.fields);
    const evidenceFields = Object.keys(suggestion.evidence);
    if (
      changedFields.length !== 1 ||
      changedFields[0]?.field !== "stage" ||
      evidenceFields.length !== 1 ||
      evidenceFields[0] !== "stage" ||
      (stage !== "lost" && stage !== "cancelled") ||
      evidenceSegmentIds.length === 0 ||
      valuesEqual(target.fields.stage, stage)
    ) {
      return unchanged(input.opportunities, [
        { field: "stage", reason: "invalid_lost_stage", evidenceSegmentIds },
      ]);
    }
    if (input.actor === "ai" && target.fieldLocks.stage) {
      return unchanged(input.opportunities, [
        { field: "stage", reason: "manual_lock", evidenceSegmentIds },
      ]);
    }
    const updated: Opportunity = {
      ...target,
      fields: { ...target.fields, stage },
      fieldConfidence: {
        ...target.fieldConfidence,
        stage: suggestion.confidence,
      },
      updatedAt: input.now,
    };
    return {
      opportunities: replaceOpportunity(input.opportunities, updated),
      events: [
        auditEvent(input, target.id, suggestion.confidence, {
          type: "marked_lost",
          evidenceSegmentIds,
          oldValue: target.fields.stage,
          newValue: stage,
        }),
      ],
      rejected: [],
      suppressedEvidenceSegmentIds: [],
    };
  }

  return updateFields(input, target, suggestion);
}

export function applyManualEdit(input: ApplyManualEditInput): TransitionResult {
  return withUniqueGeneratedIds(input, applyManualEditWithUniqueIds);
}

function applyManualEditWithUniqueIds(
  input: ApplyManualEditInput,
): TransitionResult {
  const target = input.opportunities.find(
    (item) => item.id === input.opportunityId,
  );
  if (!target) {
    return unchanged(input.opportunities, [
      { reason: "target_not_found", evidenceSegmentIds: [] },
    ]);
  }
  const changes = flattenFields(input.fields).filter(
    ({ field, value }) => !valuesEqual(getField(target, field), value),
  );
  if (changes.length === 0) return unchanged(input.opportunities);

  let fields = target.fields;
  const fieldLocks = { ...target.fieldLocks };
  let needsReviewFields = [...target.needsReviewFields];
  const events: OpportunityEvent[] = [];
  for (const change of changes) {
    const oldValue = getField(target, change.field);
    fields = setField(fields, change.field, change.value);
    fieldLocks[change.field] = true;
    events.push(
      auditEvent(input, target.id, null, {
        type: "manual_edit",
        field: change.field,
        evidenceSegmentIds: [],
        oldValue,
        newValue: change.value,
      }),
      auditEvent(input, target.id, null, {
        type: "field_locked",
        field: change.field,
        evidenceSegmentIds: [],
        oldValue: Boolean(target.fieldLocks[change.field]),
        newValue: true,
      }),
    );
    if (needsReviewFields.includes(change.field)) {
      needsReviewFields = needsReviewFields.filter(
        (field) => field !== change.field,
      );
      events.push(
        auditEvent(input, target.id, null, {
          type: "review_cleared",
          field: change.field,
          evidenceSegmentIds: [],
          oldValue: true,
          newValue: false,
        }),
      );
    }
  }

  const updated: Opportunity = {
    ...target,
    fields,
    fieldLocks,
    needsReviewFields,
    updatedAt: input.now,
  };
  return {
    opportunities: replaceOpportunity(input.opportunities, updated),
    events,
    rejected: [],
    suppressedEvidenceSegmentIds: [],
  };
}

export function mergeOpportunities(
  input: MergeOpportunitiesInput,
): TransitionResult {
  return withUniqueGeneratedIds(input, mergeOpportunitiesWithUniqueIds);
}

function mergeOpportunitiesWithUniqueIds(
  input: MergeOpportunitiesInput,
): TransitionResult {
  const sourceIds = unique(input.sourceOpportunityIds);
  const existingIds = new Set(input.opportunities.map(({ id }) => id));
  const valid =
    sourceIds.length === input.sourceOpportunityIds.length &&
    sourceIds.length >= 2 &&
    sourceIds.every((id) => existingIds.has(id)) &&
    !existingIds.has(input.mergedOpportunity.id);
  if (!valid) {
    return unchanged(input.opportunities, [
      { reason: "invalid_merge", evidenceSegmentIds: [] },
    ]);
  }

  const sourceSet = new Set(sourceIds);
  const opportunities = [
    ...input.opportunities.filter(({ id }) => !sourceSet.has(id)),
    input.mergedOpportunity,
  ].map(deepClone);
  return {
    opportunities,
    events: [
      auditEvent(input, input.mergedOpportunity.id, null, {
        type: "opportunities_merged",
        evidenceSegmentIds: [],
        oldValue: deepClone(sourceIds),
        newValue: deepClone(input.mergedOpportunity.id),
      }),
    ],
    rejected: [],
    suppressedEvidenceSegmentIds: [],
  };
}

export function splitOpportunity(
  input: SplitOpportunityInput,
): TransitionResult {
  return withUniqueGeneratedIds(input, splitOpportunityWithUniqueIds);
}

function splitOpportunityWithUniqueIds(
  input: SplitOpportunityInput,
): TransitionResult {
  const sourceExists = input.opportunities.some(
    ({ id }) => id === input.sourceOpportunityId,
  );
  const outputIds = input.splitOpportunities.map(({ id }) => id);
  const uniqueOutputIds = unique(outputIds);
  const nonSourceIds = new Set(
    input.opportunities
      .filter(({ id }) => id !== input.sourceOpportunityId)
      .map(({ id }) => id),
  );
  const allocationIds = Object.keys(input.fieldAllocations).sort();
  const allocationValues = outputIds.map(
    (id) => input.fieldAllocations[id] ?? [],
  );
  const allocatedFields = allocationValues.flat();
  const valid =
    sourceExists &&
    outputIds.length >= 2 &&
    outputIds.length === uniqueOutputIds.length &&
    outputIds.every((id) => !nonSourceIds.has(id)) &&
    JSON.stringify([...uniqueOutputIds].sort()) === JSON.stringify(allocationIds) &&
    allocationValues.every((fields) => fields.length > 0) &&
    allocatedFields.every((field) => validFieldKeys.has(field)) &&
    unique(allocatedFields).length === allocatedFields.length;
  if (!valid) {
    return unchanged(input.opportunities, [
      { reason: "invalid_split", evidenceSegmentIds: [] },
    ]);
  }

  const opportunities = [
    ...input.opportunities.filter(
      ({ id }) => id !== input.sourceOpportunityId,
    ),
    ...input.splitOpportunities,
  ].map(deepClone);
  const fieldAllocations = deepClone(input.fieldAllocations);
  return {
    opportunities,
    events: [
      auditEvent(input, input.sourceOpportunityId, null, {
        type: "opportunity_split",
        evidenceSegmentIds: [],
        oldValue: deepClone(input.sourceOpportunityId),
        newValue: deepClone({
          opportunityIds: outputIds,
          fieldAllocations,
        }),
      }),
    ],
    rejected: [],
    suppressedEvidenceSegmentIds: [],
  };
}

export function undoAiCreate(input: UndoAiCreateInput): TransitionResult {
  return withUniqueGeneratedIds(input, undoAiCreateWithUniqueIds);
}

function undoAiCreateWithUniqueIds(
  input: UndoAiCreateInput,
): TransitionResult {
  const target = input.opportunities.find(
    ({ id }) => id === input.opportunityId,
  );
  if (!target) {
    return unchanged(input.opportunities, [
      { reason: "target_not_found", evidenceSegmentIds: [] },
    ]);
  }
  const creation = input.eventHistory.find(
    (event) =>
      event.opportunityId === input.opportunityId &&
      event.type === "opportunity_created" &&
      event.actor === "ai",
  );
  if (!creation) {
    return unchanged(input.opportunities, [
      { reason: "not_ai_created", evidenceSegmentIds: [] },
    ]);
  }

  const suppressedEvidenceSegmentIds = unique(
    input.eventHistory
      .filter(
        (event) => event.opportunityId === input.opportunityId && event.actor === "ai",
      )
      .flatMap(({ evidenceSegmentIds }) => evidenceSegmentIds),
  );
  return {
    opportunities: input.opportunities.filter(
      ({ id }) => id !== input.opportunityId,
    ),
    events: [
      auditEvent(input, input.opportunityId, null, {
        type: "ai_create_undone",
        evidenceSegmentIds: suppressedEvidenceSegmentIds,
        oldValue: target,
        newValue: null,
      }),
    ],
    rejected: [],
    suppressedEvidenceSegmentIds,
  };
}
