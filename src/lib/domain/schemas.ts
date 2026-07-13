import { z } from "zod";

import type {
  Opportunity,
  OpportunityEvent,
  OpportunityFieldKey,
  OpportunitySuggestion,
  TranscriptSegment,
} from "./types";

const confidenceSchema = z.enum(["high", "medium", "low"]);
const domainIdSchema = z.enum([
  "general",
  "enterprise_software",
  "equipment_procurement",
]);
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
    amountMin: z.number().nonnegative().nullable(),
    amountMax: z.number().nonnegative().nullable(),
    currency: z.string().nullable(),
  })
  .strict()
  .refine(
    ({ amountMin, amountMax }) =>
      amountMin === null || amountMax === null || amountMin <= amountMax,
    { path: ["amountMax"], message: "amountMax must be greater than or equal to amountMin" },
  );

const enterpriseSoftwareFieldsSchema = z
  .object({
    deploymentMode: z.string().nullable(),
    userCount: z.number().nonnegative().nullable(),
    subscriptionTerm: z.string().nullable(),
    integrations: z.array(z.string()).nullable(),
    migration: z.string().nullable(),
    pocRequirement: z.string().nullable(),
  })
  .strict();

const enterpriseSoftwareDeltaSchema = enterpriseSoftwareFieldsSchema.partial();

const equipmentProcurementFieldsSchema = z
  .object({
    model: z.string().nullable(),
    specification: z.string().nullable(),
    quantity: z.number().nonnegative().nullable(),
    delivery: z.string().nullable(),
    installation: z.string().nullable(),
    warranty: z.string().nullable(),
  })
  .strict();

const equipmentProcurementDeltaSchema =
  equipmentProcurementFieldsSchema.partial();

const opportunityFieldsSchema = z
  .object({
    title: z.string().nullable(),
    customerCompany: z.string().nullable(),
    contactPerson: z.string().nullable(),
    needSummary: z.string().nullable(),
    productsServices: z.array(z.string()).nullable(),
    budget: budgetSchema.nullable(),
    purchaseTiming: z.string().nullable(),
    stage: opportunityStageSchema.nullable(),
    purchaseIntent: confidenceSchema.nullable(),
    decisionMakers: z.array(z.string()).nullable(),
    nextActions: z.array(z.string()).nullable(),
    owner: z.string().nullable(),
    enterpriseSoftware: enterpriseSoftwareDeltaSchema,
    equipmentProcurement: equipmentProcurementDeltaSchema,
  })
  .partial()
  .strict();

const storedOpportunityFieldsSchema = z
  .object({
    title: z.string().nullable(),
    customerCompany: z.string().nullable(),
    contactPerson: z.string().nullable(),
    needSummary: z.string().nullable(),
    productsServices: z.array(z.string()).nullable(),
    budget: budgetSchema.nullable(),
    purchaseTiming: z.string().nullable(),
    stage: opportunityStageSchema.nullable(),
    purchaseIntent: confidenceSchema.nullable(),
    decisionMakers: z.array(z.string()).nullable(),
    nextActions: z.array(z.string()).nullable(),
    owner: z.string().nullable(),
    enterpriseSoftware: enterpriseSoftwareFieldsSchema.nullable(),
    equipmentProcurement: equipmentProcurementFieldsSchema.nullable(),
  })
  .strict();

const evidenceSchema = z
  .object({
    title: z.array(z.string().trim().min(1)),
    customerCompany: z.array(z.string().trim().min(1)),
    contactPerson: z.array(z.string().trim().min(1)),
    needSummary: z.array(z.string().trim().min(1)),
    productsServices: z.array(z.string().trim().min(1)),
    budget: z.array(z.string().trim().min(1)),
    purchaseTiming: z.array(z.string().trim().min(1)),
    stage: z.array(z.string().trim().min(1)),
    purchaseIntent: z.array(z.string().trim().min(1)),
    decisionMakers: z.array(z.string().trim().min(1)),
    nextActions: z.array(z.string().trim().min(1)),
    owner: z.array(z.string().trim().min(1)),
    "enterpriseSoftware.deploymentMode": z.array(z.string().trim().min(1)),
    "enterpriseSoftware.userCount": z.array(z.string().trim().min(1)),
    "enterpriseSoftware.subscriptionTerm": z.array(z.string().trim().min(1)),
    "enterpriseSoftware.integrations": z.array(z.string().trim().min(1)),
    "enterpriseSoftware.migration": z.array(z.string().trim().min(1)),
    "enterpriseSoftware.pocRequirement": z.array(z.string().trim().min(1)),
    "equipmentProcurement.model": z.array(z.string().trim().min(1)),
    "equipmentProcurement.specification": z.array(z.string().trim().min(1)),
    "equipmentProcurement.quantity": z.array(z.string().trim().min(1)),
    "equipmentProcurement.delivery": z.array(z.string().trim().min(1)),
    "equipmentProcurement.installation": z.array(z.string().trim().min(1)),
    "equipmentProcurement.warranty": z.array(z.string().trim().min(1)),
  })
  .partial()
  .strict();

export const opportunityFieldKeySchema = evidenceSchema.keyof();
const fieldConfidenceSchema = z
  .object(
    Object.fromEntries(
      opportunityFieldKeySchema.options.map((key) => [key, confidenceSchema.nullable()]),
    ) as Record<OpportunityFieldKey, z.ZodNullable<typeof confidenceSchema>>,
  )
  .strict();

export const transcriptSegmentSchema: z.ZodType<TranscriptSegment> = z
  .object({
    id: z.string().trim().min(1),
    sessionId: z.string().trim().min(1),
    speaker: z.string().trim().min(1),
    role: z.enum(["sales", "customer", "unknown"]),
    startMs: z.number().nonnegative(),
    endMs: z.number().nonnegative(),
    text: z.string(),
    isFinal: z.literal(true),
    confidence: confidenceSchema.nullable(),
  })
  .strict()
  .refine((segment) => segment.endMs >= segment.startMs, {
    path: ["endMs"],
    message: "endMs must not precede startMs",
  });

export const opportunitySchema: z.ZodType<Opportunity> = z
  .object({
    id: z.string().trim().min(1),
    domain: domainIdSchema,
    fields: storedOpportunityFieldsSchema,
    fieldConfidence: fieldConfidenceSchema,
    fieldLocks: z.partialRecord(opportunityFieldKeySchema, z.boolean()),
    needsReviewFields: z.array(opportunityFieldKeySchema),
    createdAt: z.string().trim().min(1),
    updatedAt: z.string().trim().min(1),
  })
  .strict();
const eventAuditShape = {
  id: z.string().trim().min(1),
  opportunityId: z.string().trim().min(1),
  evidenceSegmentIds: z.array(z.string().trim().min(1)),
  actor: z.enum(["ai", "user", "system"]),
  confidence: confidenceSchema.nullable(),
  timestamp: z.string().trim().min(1),
  oldValue: z.unknown().optional(),
  newValue: z.unknown().optional(),
};

const fieldLevelOpportunityEventSchema = z
  .object({
    ...eventAuditShape,
    type: z.enum([
      "field_updated",
      "manual_edit",
      "field_locked",
      "field_unlocked",
      "review_required",
      "review_cleared",
    ]),
    field: opportunityFieldKeySchema,
  })
  .strict();

const opportunityLevelEventSchema = z
  .object({
    ...eventAuditShape,
    fieldEvidence: evidenceSchema.optional(),
    type: z.enum([
      "opportunity_created",
      "duplicate_flagged",
      "marked_lost",
      "opportunities_merged",
      "opportunity_split",
      "ai_create_undone",
      "ai_evidence_retracted",
      "domain_reclassified",
      "sync_status_changed",
    ]),
  })
  .strict();

export const opportunityEventSchema: z.ZodType<OpportunityEvent> =
  z.discriminatedUnion("type", [
    fieldLevelOpportunityEventSchema,
    opportunityLevelEventSchema,
  ]);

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
          const leafFields = Object.keys(value ?? {});
          return leafFields.map(
            (leaf) => `enterpriseSoftware.${leaf}` as OpportunityFieldKey,
          );
        }

        if (field === "equipmentProcurement") {
          const value = suggestion.fields.equipmentProcurement;
          const leafFields = Object.keys(value ?? {});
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
