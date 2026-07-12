import { z } from "zod";

import type { OpportunityFieldKey, OpportunitySuggestion } from "./types";

const confidenceSchema = z.enum(["high", "medium", "low"]);
const opportunityOperationSchema = z.enum([
  "CREATE",
  "UPDATE",
  "FLAG_DUPLICATE",
  "MARK_LOST",
  "NOOP",
]);
const opportunityStageSchema = z.enum([
  "initial_interest",
  "needs_confirmed",
  "solution_evaluation",
  "poc",
  "commercial_negotiation",
  "won",
  "lost",
  "cancelled",
]);

const budgetSchema = z
  .object({
    raw: z.string(),
    amountMin: z.number().nullable(),
    amountMax: z.number().nullable(),
    currency: z.string().nullable(),
  })
  .strict();

const enterpriseSoftwareFieldsSchema = z
  .object({
    deploymentMode: z.string().nullable(),
    userCount: z.number().nullable(),
    subscriptionTerm: z.string().nullable(),
    integrations: z.array(z.string()).nullable(),
    migration: z.string().nullable(),
    pocRequirement: z.string().nullable(),
  })
  .strict();

const equipmentProcurementFieldsSchema = z
  .object({
    model: z.string().nullable(),
    specification: z.string().nullable(),
    quantity: z.number().nullable(),
    delivery: z.string().nullable(),
    installation: z.string().nullable(),
    warranty: z.string().nullable(),
  })
  .strict();

const opportunityFieldsSchema = z
  .object({
    name: z.string().nullable(),
    customerName: z.string().nullable(),
    contactName: z.string().nullable(),
    contactRole: z.string().nullable(),
    need: z.string().nullable(),
    budget: budgetSchema.nullable(),
    stage: opportunityStageSchema.nullable(),
    expectedCloseDate: z.string().nullable(),
    nextStep: z.string().nullable(),
    competitor: z.string().nullable(),
    lossReason: z.string().nullable(),
    enterpriseSoftware: enterpriseSoftwareFieldsSchema.nullable(),
    equipmentProcurement: equipmentProcurementFieldsSchema.nullable(),
  })
  .partial()
  .strict();

const evidenceSchema = z
  .object({
    name: z.array(z.string().min(1)),
    customerName: z.array(z.string().min(1)),
    contactName: z.array(z.string().min(1)),
    contactRole: z.array(z.string().min(1)),
    need: z.array(z.string().min(1)),
    budget: z.array(z.string().min(1)),
    stage: z.array(z.string().min(1)),
    expectedCloseDate: z.array(z.string().min(1)),
    nextStep: z.array(z.string().min(1)),
    competitor: z.array(z.string().min(1)),
    lossReason: z.array(z.string().min(1)),
    "enterpriseSoftware.deploymentMode": z.array(z.string().min(1)),
    "enterpriseSoftware.userCount": z.array(z.string().min(1)),
    "enterpriseSoftware.subscriptionTerm": z.array(z.string().min(1)),
    "enterpriseSoftware.integrations": z.array(z.string().min(1)),
    "enterpriseSoftware.migration": z.array(z.string().min(1)),
    "enterpriseSoftware.pocRequirement": z.array(z.string().min(1)),
    "equipmentProcurement.model": z.array(z.string().min(1)),
    "equipmentProcurement.specification": z.array(z.string().min(1)),
    "equipmentProcurement.quantity": z.array(z.string().min(1)),
    "equipmentProcurement.delivery": z.array(z.string().min(1)),
    "equipmentProcurement.installation": z.array(z.string().min(1)),
    "equipmentProcurement.warranty": z.array(z.string().min(1)),
  })
  .partial()
  .strict();

export const opportunitySuggestionSchema: z.ZodType<OpportunitySuggestion> = z
  .object({
    operation: opportunityOperationSchema,
    targetOpportunityId: z.string().min(1).nullable(),
    fields: opportunityFieldsSchema,
    evidence: evidenceSchema,
    confidence: confidenceSchema,
    reason: z.string().min(1),
  })
  .strict()
  .superRefine((suggestion, context) => {
    const changedFields = Object.keys(suggestion.fields);

    if (suggestion.operation === "NOOP") {
      if (changedFields.length > 0) {
        context.addIssue({
          code: "custom",
          path: ["fields"],
          message: "NOOP must not contain changed fields",
        });
      }

      if (Object.keys(suggestion.evidence).length > 0) {
        context.addIssue({
          code: "custom",
          path: ["evidence"],
          message: "NOOP must not contain evidence",
        });
      }

      return;
    }

    const changedEvidenceKeys: OpportunityFieldKey[] = changedFields.flatMap(
      (field): OpportunityFieldKey[] => {
        if (field === "enterpriseSoftware") {
          const value = suggestion.fields.enterpriseSoftware;
          const leafFields = value
            ? Object.keys(value)
            : [
                "deploymentMode",
                "userCount",
                "subscriptionTerm",
                "integrations",
                "migration",
                "pocRequirement",
              ];
          return leafFields.map(
            (leaf) => `enterpriseSoftware.${leaf}` as OpportunityFieldKey,
          );
        }

        if (field === "equipmentProcurement") {
          const value = suggestion.fields.equipmentProcurement;
          const leafFields = value
            ? Object.keys(value)
            : [
                "model",
                "specification",
                "quantity",
                "delivery",
                "installation",
                "warranty",
              ];
          return leafFields.map(
            (leaf) => `equipmentProcurement.${leaf}` as OpportunityFieldKey,
          );
        }

        return [field as OpportunityFieldKey];
      },
    );

    for (const field of changedEvidenceKeys) {
      const segmentIds = suggestion.evidence[field];
      if (!segmentIds || segmentIds.length === 0) {
        context.addIssue({
          code: "custom",
          path: ["evidence", field],
          message: `Evidence is required for changed field: ${field}`,
        });
      }
    }
  });
