import { z } from "zod";

import { opportunitySuggestionSchema } from "@/lib/domain/schemas";
import type {
  AnalysisResult,
  OpportunityFieldKey,
  OpportunitySuggestion,
} from "@/lib/domain/types";

import { buildAnalyzerMessages, type AnalyzerMessage } from "./prompt";
import type { AnalysisContext, OpportunityAnalyzer } from "./types";

export const OPPORTUNITY_FIELD_KEYS = [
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
] as const satisfies readonly OpportunityFieldKey[];

type WireFieldKey = (typeof OPPORTUNITY_FIELD_KEYS)[number];
type JsonSchema = Record<string, unknown>;

function strictObject(properties: Record<string, JsonSchema>) {
  return {
    type: "object" as const,
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function nullable(schema: JsonSchema): JsonSchema {
  return { anyOf: [schema, { type: "null" }] };
}

function stringEnum(values: readonly string[]): JsonSchema {
  return { type: "string", enum: [...values] };
}

const stringArraySchema: JsonSchema = {
  type: "array",
  items: { type: "string" },
};

const budgetJsonSchema = strictObject({
  raw: { type: "string" },
  amountMin: nullable({ type: "number", minimum: 0 }),
  amountMax: nullable({ type: "number", minimum: 0 }),
  currency: nullable({ type: "string" }),
});

const fieldValueJsonSchemas: Record<WireFieldKey, JsonSchema> = {
  title: nullable({ type: "string" }),
  customerCompany: nullable({ type: "string" }),
  contactPerson: nullable({ type: "string" }),
  needSummary: nullable({ type: "string" }),
  productsServices: nullable(stringArraySchema),
  budget: nullable(budgetJsonSchema),
  purchaseTiming: nullable({ type: "string" }),
  stage: nullable(
    stringEnum([
      "initial_interest",
      "needs_confirmed",
      "solution_evaluation",
      "poc",
      "commercial_negotiation",
      "won",
      "lost",
      "cancelled",
    ]),
  ),
  purchaseIntent: nullable(stringEnum(["high", "medium", "low"])),
  decisionMakers: nullable(stringArraySchema),
  nextActions: nullable(stringArraySchema),
  owner: nullable({ type: "string" }),
  "enterpriseSoftware.deploymentMode": nullable({ type: "string" }),
  "enterpriseSoftware.userCount": nullable({ type: "number", minimum: 0 }),
  "enterpriseSoftware.subscriptionTerm": nullable({ type: "string" }),
  "enterpriseSoftware.integrations": nullable(stringArraySchema),
  "enterpriseSoftware.migration": nullable({ type: "string" }),
  "enterpriseSoftware.pocRequirement": nullable({ type: "string" }),
  "equipmentProcurement.model": nullable({ type: "string" }),
  "equipmentProcurement.specification": nullable({ type: "string" }),
  "equipmentProcurement.quantity": nullable({ type: "number", minimum: 0 }),
  "equipmentProcurement.delivery": nullable({ type: "string" }),
  "equipmentProcurement.installation": nullable({ type: "string" }),
  "equipmentProcurement.warranty": nullable({ type: "string" }),
};

const evidenceJsonSchemas = Object.fromEntries(
  OPPORTUNITY_FIELD_KEYS.map((key) => [key, stringArraySchema]),
) as Record<WireFieldKey, JsonSchema>;

const suggestionJsonSchema = strictObject({
  operation: stringEnum([
    "CREATE",
    "UPDATE",
    "FLAG_DUPLICATE",
    "MARK_LOST",
    "NOOP",
  ]),
  targetOpportunityId: nullable({ type: "string" }),
  changedFieldKeys: {
    type: "array",
    items: stringEnum(OPPORTUNITY_FIELD_KEYS),
  },
  fieldValues: strictObject(fieldValueJsonSchemas),
  evidence: strictObject(evidenceJsonSchemas),
  confidence: stringEnum(["high", "medium", "low"]),
  reason: { type: "string" },
});

export const opportunitySuggestionsJsonSchema = strictObject({
  detectedDomain: stringEnum([
    "general",
    "enterprise_software",
    "equipment_procurement",
  ]),
  rollingSummary: { type: "string" },
  suggestions: {
    type: "array",
    items: suggestionJsonSchema,
  },
});

const confidenceSchema = z.enum(["high", "medium", "low"]);
const domainSchema = z.enum([
  "general",
  "enterprise_software",
  "equipment_procurement",
]);
const operationSchema = z.enum([
  "CREATE",
  "UPDATE",
  "FLAG_DUPLICATE",
  "MARK_LOST",
  "NOOP",
]);
const fieldKeySchema = z.enum(OPPORTUNITY_FIELD_KEYS);
const stageSchema = z.enum([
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
const stringArraySchemaZod = z.array(z.string());

const fieldValuesSchema = z
  .object({
    title: z.string().nullable(),
    customerCompany: z.string().nullable(),
    contactPerson: z.string().nullable(),
    needSummary: z.string().nullable(),
    productsServices: stringArraySchemaZod.nullable(),
    budget: budgetSchema.nullable(),
    purchaseTiming: z.string().nullable(),
    stage: stageSchema.nullable(),
    purchaseIntent: confidenceSchema.nullable(),
    decisionMakers: stringArraySchemaZod.nullable(),
    nextActions: stringArraySchemaZod.nullable(),
    owner: z.string().nullable(),
    "enterpriseSoftware.deploymentMode": z.string().nullable(),
    "enterpriseSoftware.userCount": z.number().nonnegative().nullable(),
    "enterpriseSoftware.subscriptionTerm": z.string().nullable(),
    "enterpriseSoftware.integrations": stringArraySchemaZod.nullable(),
    "enterpriseSoftware.migration": z.string().nullable(),
    "enterpriseSoftware.pocRequirement": z.string().nullable(),
    "equipmentProcurement.model": z.string().nullable(),
    "equipmentProcurement.specification": z.string().nullable(),
    "equipmentProcurement.quantity": z.number().nonnegative().nullable(),
    "equipmentProcurement.delivery": z.string().nullable(),
    "equipmentProcurement.installation": z.string().nullable(),
    "equipmentProcurement.warranty": z.string().nullable(),
  })
  .strict();

const evidenceShape = Object.fromEntries(
  OPPORTUNITY_FIELD_KEYS.map((key) => [
    key,
    z.array(z.string().trim().min(1)),
  ]),
) as Record<WireFieldKey, z.ZodArray<z.ZodString>>;

const evidenceSchema = z.object(evidenceShape).strict();

const wireSuggestionSchema = z
  .object({
    operation: operationSchema,
    targetOpportunityId: z.string().trim().min(1).nullable(),
    changedFieldKeys: z.array(fieldKeySchema),
    fieldValues: fieldValuesSchema,
    evidence: evidenceSchema,
    confidence: confidenceSchema,
    reason: z.string().trim().min(1),
  })
  .strict()
  .superRefine((suggestion, context) => {
    const changed = new Set(suggestion.changedFieldKeys);
    if (changed.size !== suggestion.changedFieldKeys.length) {
      context.addIssue({
        code: "custom",
        path: ["changedFieldKeys"],
        message: "changedFieldKeys must not contain duplicates",
      });
    }

    if (suggestion.operation === "NOOP" && changed.size > 0) {
      context.addIssue({
        code: "custom",
        path: ["changedFieldKeys"],
        message: "NOOP must not contain changed fields",
      });
    }

    for (const key of OPPORTUNITY_FIELD_KEYS) {
      const evidence = suggestion.evidence[key];
      if (changed.has(key)) {
        if (evidence.length === 0) {
          context.addIssue({
            code: "custom",
            path: ["evidence", key],
            message: `Evidence is required for changed field: ${key}`,
          });
        }
      } else {
        if (evidence.length > 0) {
          context.addIssue({
            code: "custom",
            path: ["evidence", key],
            message: `Unchanged field must not contain evidence: ${key}`,
          });
        }
        if (suggestion.fieldValues[key] !== null) {
          context.addIssue({
            code: "custom",
            path: ["fieldValues", key],
            message: `Unchanged field must have a null wire value: ${key}`,
          });
        }
      }
    }
  });

const wireAnalyzerResponseSchema = z
  .object({
    detectedDomain: domainSchema,
    rollingSummary: z.string().max(800),
    suggestions: z.array(wireSuggestionSchema),
  })
  .strict();

export interface OpenAIAnalyzerRequest {
  model: string;
  input: AnalyzerMessage[];
  text: {
    format: {
      type: "json_schema";
      name: "opportunity_suggestions";
      strict: true;
      schema: typeof opportunitySuggestionsJsonSchema;
    };
  };
}

export interface OpenAIAnalyzerResponse {
  output_text?: unknown;
  output?: unknown;
}

export interface OpenAIAnalyzerClient {
  responses: {
    create(input: OpenAIAnalyzerRequest): PromiseLike<OpenAIAnalyzerResponse>;
  };
}

export class AnalyzerOutputError extends Error {
  override readonly cause: unknown;

  constructor(message: string, cause: unknown) {
    super(message);
    this.name = "AnalyzerOutputError";
    this.cause = cause;
  }
}

class InvalidAnalyzerResponseError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "InvalidAnalyzerResponseError";
    if (cause !== undefined) {
      Object.defineProperty(this, "cause", { value: cause });
    }
  }
}

function containsRefusal(value: unknown, seen = new Set<object>()): boolean {
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if ((value as { type?: unknown }).type === "refusal") return true;
  return Object.values(value).some((child) => containsRefusal(child, seen));
}

function normalizeSuggestion(
  wire: z.infer<typeof wireSuggestionSchema>,
  customerSegmentIds: ReadonlySet<string>,
): OpportunitySuggestion {
  const fields: Record<string, unknown> = {};
  const evidence: Partial<Record<OpportunityFieldKey, string[]>> = {};

  for (const key of wire.changedFieldKeys) {
    const segmentIds = wire.evidence[key];
    for (const segmentId of segmentIds) {
      if (!customerSegmentIds.has(segmentId)) {
        throw new InvalidAnalyzerResponseError(
          `Evidence must reference a known customer segment: ${segmentId}`,
        );
      }
    }

    if (key.startsWith("enterpriseSoftware.")) {
      const leaf = key.slice("enterpriseSoftware.".length);
      const nested = (fields.enterpriseSoftware ??= {}) as Record<string, unknown>;
      nested[leaf] = wire.fieldValues[key];
    } else if (key.startsWith("equipmentProcurement.")) {
      const leaf = key.slice("equipmentProcurement.".length);
      const nested = (fields.equipmentProcurement ??= {}) as Record<string, unknown>;
      nested[leaf] = wire.fieldValues[key];
    } else {
      fields[key] = wire.fieldValues[key];
    }
    evidence[key] = [...segmentIds];
  }

  const canonical = opportunitySuggestionSchema.safeParse({
    operation: wire.operation,
    targetOpportunityId: wire.targetOpportunityId,
    fields,
    evidence,
    confidence: wire.confidence,
    reason: wire.reason,
  });
  if (!canonical.success) {
    throw new InvalidAnalyzerResponseError(
      "Structured suggestion failed canonical domain validation",
      canonical.error,
    );
  }
  return canonical.data;
}

export function parseAnalyzerOutputText(
  outputText: unknown,
  input: AnalysisContext,
  providerName: string,
): AnalysisResult {
  if (typeof outputText !== "string" || !outputText.trim()) {
    throw new InvalidAnalyzerResponseError(
      `${providerName} returned empty structured output`,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(outputText);
  } catch (error) {
    throw new InvalidAnalyzerResponseError(
      `${providerName} returned malformed JSON`,
      error,
    );
  }

  const parsed = wireAnalyzerResponseSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new InvalidAnalyzerResponseError(
      `${providerName} returned schema-invalid structured output`,
      parsed.error,
    );
  }

  const customerSegmentIds = new Set(
    input.recentSegments
      .filter(({ role }) => role === "customer")
      .map(({ id }) => id),
  );
  const suggestions = parsed.data.suggestions.map((suggestion) =>
    normalizeSuggestion(suggestion, customerSegmentIds),
  );

  return {
    detectedDomain: parsed.data.detectedDomain,
    rollingSummary: parsed.data.rollingSummary,
    suggestions,
  };
}

export class OpenAIOpportunityAnalyzer implements OpportunityAnalyzer {
  constructor(
    private readonly client: OpenAIAnalyzerClient,
    private readonly model: string,
  ) {}

  async analyze(input: AnalysisContext): Promise<AnalysisResult> {
    let originalFailure: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.client.responses.create({
          model: this.model,
          input: buildAnalyzerMessages(input),
          text: {
            format: {
              type: "json_schema",
              name: "opportunity_suggestions",
              strict: true,
              schema: opportunitySuggestionsJsonSchema,
            },
          },
        });
        if (containsRefusal(response.output)) {
          throw new InvalidAnalyzerResponseError(
            "OpenAI refused the analysis request",
          );
        }
        return parseAnalyzerOutputText(response.output_text, input, "OpenAI");
      } catch (error) {
        originalFailure ??= error;
      }
    }

    throw new AnalyzerOutputError(
      "Opportunity analysis failed after 2 attempts",
      originalFailure,
    );
  }
}
