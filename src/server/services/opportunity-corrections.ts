import type {
  Opportunity,
  OpportunityFieldConfidence,
  OpportunityFieldKey,
  OpportunityFields,
} from "@/lib/domain/types";
import { isPopulatedFieldValue } from "@/lib/domain/field-values";

export const opportunityFieldKeys: readonly OpportunityFieldKey[] = [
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
];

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
  return Object.fromEntries(opportunityFieldKeys.map((key) => [key, null])) as OpportunityFieldConfidence;
}

export function opportunityFieldValue(
  opportunity: Opportunity,
  field: OpportunityFieldKey,
): unknown {
  if (field.startsWith("enterpriseSoftware.")) {
    const leaf = field.slice("enterpriseSoftware.".length) as keyof NonNullable<OpportunityFields["enterpriseSoftware"]>;
    return opportunity.fields.enterpriseSoftware?.[leaf] ?? null;
  }
  if (field.startsWith("equipmentProcurement.")) {
    const leaf = field.slice("equipmentProcurement.".length) as keyof NonNullable<OpportunityFields["equipmentProcurement"]>;
    return opportunity.fields.equipmentProcurement?.[leaf] ?? null;
  }
  return opportunity.fields[field as keyof OpportunityFields];
}

function setField(
  fields: OpportunityFields,
  field: OpportunityFieldKey,
  value: unknown,
): OpportunityFields {
  const next = structuredClone(fields);
  if (field.startsWith("enterpriseSoftware.")) {
    const leaf = field.slice("enterpriseSoftware.".length);
    next.enterpriseSoftware ??= {
      deploymentMode: null, userCount: null, subscriptionTerm: null,
      integrations: null, migration: null, pocRequirement: null,
    };
    (next.enterpriseSoftware as unknown as Record<string, unknown>)[leaf] = structuredClone(value);
    return next;
  }
  if (field.startsWith("equipmentProcurement.")) {
    const leaf = field.slice("equipmentProcurement.".length);
    next.equipmentProcurement ??= {
      model: null, specification: null, quantity: null,
      delivery: null, installation: null, warranty: null,
    };
    (next.equipmentProcurement as unknown as Record<string, unknown>)[leaf] = structuredClone(value);
    return next;
  }
  (next as unknown as Record<string, unknown>)[field] = structuredClone(value);
  return next;
}

function mergeArray(left: string[] | null, right: string[] | null): string[] | null {
  const values = [...(left ?? []), ...(right ?? [])];
  return values.length > 0 ? [...new Set(values)] : null;
}

function mergeFields(primary: OpportunityFields, secondary: OpportunityFields): OpportunityFields {
  return {
    title: primary.title ?? secondary.title,
    customerCompany: primary.customerCompany ?? secondary.customerCompany,
    contactPerson: primary.contactPerson ?? secondary.contactPerson,
    needSummary: primary.needSummary ?? secondary.needSummary,
    productsServices: mergeArray(primary.productsServices, secondary.productsServices),
    budget: primary.budget ?? secondary.budget,
    purchaseTiming: primary.purchaseTiming ?? secondary.purchaseTiming,
    stage: primary.stage ?? secondary.stage,
    purchaseIntent: primary.purchaseIntent ?? secondary.purchaseIntent,
    decisionMakers: mergeArray(primary.decisionMakers, secondary.decisionMakers),
    nextActions: mergeArray(primary.nextActions, secondary.nextActions),
    owner: primary.owner ?? secondary.owner,
    enterpriseSoftware: primary.enterpriseSoftware || secondary.enterpriseSoftware ? {
      deploymentMode: primary.enterpriseSoftware?.deploymentMode ?? secondary.enterpriseSoftware?.deploymentMode ?? null,
      userCount: primary.enterpriseSoftware?.userCount ?? secondary.enterpriseSoftware?.userCount ?? null,
      subscriptionTerm: primary.enterpriseSoftware?.subscriptionTerm ?? secondary.enterpriseSoftware?.subscriptionTerm ?? null,
      integrations: mergeArray(primary.enterpriseSoftware?.integrations ?? null, secondary.enterpriseSoftware?.integrations ?? null),
      migration: primary.enterpriseSoftware?.migration ?? secondary.enterpriseSoftware?.migration ?? null,
      pocRequirement: primary.enterpriseSoftware?.pocRequirement ?? secondary.enterpriseSoftware?.pocRequirement ?? null,
    } : null,
    equipmentProcurement: primary.equipmentProcurement || secondary.equipmentProcurement ? {
      model: primary.equipmentProcurement?.model ?? secondary.equipmentProcurement?.model ?? null,
      specification: primary.equipmentProcurement?.specification ?? secondary.equipmentProcurement?.specification ?? null,
      quantity: primary.equipmentProcurement?.quantity ?? secondary.equipmentProcurement?.quantity ?? null,
      delivery: primary.equipmentProcurement?.delivery ?? secondary.equipmentProcurement?.delivery ?? null,
      installation: primary.equipmentProcurement?.installation ?? secondary.equipmentProcurement?.installation ?? null,
      warranty: primary.equipmentProcurement?.warranty ?? secondary.equipmentProcurement?.warranty ?? null,
    } : null,
  };
}

export function mergedOpportunitySnapshot(
  target: Opportunity,
  source: Opportunity,
  id: string,
  now: string,
): Opportunity {
  const fields = mergeFields(target.fields, source.fields);
  const fieldConfidence = emptyConfidence();
  for (const field of opportunityFieldKeys) {
    fieldConfidence[field] = opportunityFieldValue(target, field) !== null
      ? target.fieldConfidence[field]
      : source.fieldConfidence[field];
  }
  return {
    id,
    domain: target.domain === "general" ? source.domain : target.domain,
    fields,
    fieldConfidence,
    fieldLocks: { ...source.fieldLocks, ...target.fieldLocks },
    needsReviewFields: [...new Set([...target.needsReviewFields, ...source.needsReviewFields])],
    createdAt: target.createdAt < source.createdAt ? target.createdAt : source.createdAt,
    updatedAt: now,
  };
}

export function splitOpportunitySnapshots(
  source: Opportunity,
  newOpportunityId: string,
  title: string,
  selectedFields: OpportunityFieldKey[],
  now: string,
): {
  retained: Opportunity;
  created: Opportunity;
  fieldAllocations: Record<string, OpportunityFieldKey[]>;
} {
  let retainedFields = structuredClone(source.fields);
  let createdFields = emptyFields();
  const selected = new Set(selectedFields);
  const createdConfidence = emptyConfidence();
  const retainedConfidence = { ...source.fieldConfidence };
  const retainedLocks = { ...source.fieldLocks };
  const createdLocks: Partial<Record<OpportunityFieldKey, boolean>> = { title: true };

  for (const field of selectedFields) {
    createdFields = setField(createdFields, field, opportunityFieldValue(source, field));
    retainedFields = setField(retainedFields, field, null);
    createdConfidence[field] = source.fieldConfidence[field];
    retainedConfidence[field] = null;
    if (source.fieldLocks[field]) createdLocks[field] = true;
    delete retainedLocks[field];
  }
  createdFields.title = title;

  const remaining = opportunityFieldKeys.filter(
    (field) => field !== "title" && !selected.has(field) && isPopulatedFieldValue(opportunityFieldValue(source, field)),
  );
  return {
    retained: {
      ...source,
      fields: retainedFields,
      fieldConfidence: retainedConfidence,
      fieldLocks: retainedLocks,
      needsReviewFields: source.needsReviewFields.filter((field) => !selected.has(field)),
      updatedAt: now,
    },
    created: {
      id: newOpportunityId,
      domain: source.domain,
      fields: createdFields,
      fieldConfidence: createdConfidence,
      fieldLocks: createdLocks,
      needsReviewFields: source.needsReviewFields.filter((field) => selected.has(field)),
      createdAt: now,
      updatedAt: now,
    },
    fieldAllocations: {
      [source.id]: remaining.length > 0 ? remaining : ["title"],
      [newOpportunityId]: selectedFields,
    },
  };
}
