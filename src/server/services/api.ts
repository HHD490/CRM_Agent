import { z } from "zod";

import { transcriptSegmentSchema } from "@/lib/domain/schemas";
import type { OpportunitySuggestionFields, TranscriptSegment } from "@/lib/domain/types";
import type { AppRuntime } from "@/server/services/runtime";

export type ApiError = {
  error: { code: string; message: string; retryable: boolean };
};

export class ApiRouteError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const domainSchema = z.enum([
  "general",
  "enterprise_software",
  "equipment_procurement",
]);
const speakerRoleSchema = z.enum(["sales", "customer", "unknown"]);
const confidenceSchema = z.enum(["high", "medium", "low"]);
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
const budgetSchema = z.object({
  raw: z.string(),
  amountMin: z.number().nonnegative().nullable(),
  amountMax: z.number().nonnegative().nullable(),
  currency: z.string().nullable(),
}).strict().refine(
  ({ amountMin, amountMax }) =>
    amountMin === null || amountMax === null || amountMin <= amountMax,
  { path: ["amountMax"], message: "amountMax must be greater than or equal to amountMin" },
);
const enterpriseFieldsSchema = z.object({
  deploymentMode: z.string().nullable(),
  userCount: z.number().nonnegative().nullable(),
  subscriptionTerm: z.string().nullable(),
  integrations: z.array(z.string()).nullable(),
  migration: z.string().nullable(),
  pocRequirement: z.string().nullable(),
}).partial().strict();
const equipmentFieldsSchema = z.object({
  model: z.string().nullable(),
  specification: z.string().nullable(),
  quantity: z.number().nonnegative().nullable(),
  delivery: z.string().nullable(),
  installation: z.string().nullable(),
  warranty: z.string().nullable(),
}).partial().strict();

export const createSessionSchema = z.object({
  sourceType: z.enum(["upload", "realtime"]),
  title: z.string().trim().min(1),
  domain: domainSchema.optional(),
  domainMode: z.enum(["auto", "manual"]).optional(),
}).strict();

export const updateSessionSchema = z.object({
  speakerMap: z.record(z.string(), speakerRoleSchema).optional(),
  domain: domainSchema.optional(),
  domainMode: z.enum(["auto", "manual"]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "empty update");

export const realtimeDisconnectSchema = z.object({
  status: z.enum(["disconnected", "failed"]),
}).strict();

export const finalSegmentSchema = transcriptSegmentSchema;

export const manualOpportunityFieldsSchema: z.ZodType<OpportunitySuggestionFields> = z.object({
  title: z.string().nullable(),
  customerCompany: z.string().nullable(),
  contactPerson: z.string().nullable(),
  needSummary: z.string().nullable(),
  productsServices: z.array(z.string()).nullable(),
  budget: budgetSchema.nullable(),
  purchaseTiming: z.string().nullable(),
  stage: stageSchema.nullable(),
  purchaseIntent: confidenceSchema.nullable(),
  decisionMakers: z.array(z.string()).nullable(),
  nextActions: z.array(z.string()).nullable(),
  owner: z.string().nullable(),
  enterpriseSoftware: enterpriseFieldsSchema,
  equipmentProcurement: equipmentFieldsSchema,
}).partial().strict().refine((value) => {
  const commonLeaves = Object.keys(value).filter(
    (key) => key !== "enterpriseSoftware" && key !== "equipmentProcurement",
  );
  return commonLeaves.length > 0 ||
    Object.keys(value.enterpriseSoftware ?? {}).length > 0 ||
    Object.keys(value.equipmentProcurement ?? {}).length > 0;
}, "empty update");

export async function parseJson<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): Promise<z.infer<Schema>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiRouteError(400, "validation_error", "Request body must be valid JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiRouteError(400, "validation_error", parsed.error.issues[0]?.message ?? "Invalid request");
  }
  return parsed.data;
}

export function apiError(error: unknown): Response {
  if (error instanceof ApiRouteError) {
    return Response.json(
      { error: { code: error.code, message: error.message, retryable: false } } satisfies ApiError,
      { status: error.status },
    );
  }
  return Response.json(
    { error: { code: "internal_error", message: "An unexpected error occurred", retryable: true } } satisfies ApiError,
    { status: 500 },
  );
}

export async function handleApi(action: () => Promise<Response> | Response): Promise<Response> {
  try {
    return await action();
  } catch (error) {
    return apiError(error);
  }
}

export function sessionProjection(runtime: AppRuntime, sessionId: string) {
  const session = runtime.repositories.sessions.get(sessionId);
  if (!session) throw new ApiRouteError(404, "not_found", `Session not found: ${sessionId}`);
  const transcript = runtime.repositories.segments.listBySession(sessionId).map((item) => ({
    ...item,
    role: session.speakerMap[item.speaker] ?? "unknown",
  }));
  return {
    ...session,
    sessionId: session.id,
    transcript,
    opportunities: runtime.repositories.opportunities.listBySession(sessionId),
    events: runtime.repositories.events.listBySession(sessionId),
    suppressedEvidenceSegmentIds: runtime.repositories.suppressedEvidence.listBySession(sessionId),
  };
}

export function normalizedSegment(segment: TranscriptSegment, sessionId: string): TranscriptSegment {
  if (segment.sessionId !== sessionId) {
    throw new ApiRouteError(409, "segment_ownership_conflict", "Segment session does not match route session");
  }
  return { ...segment, sessionId, role: "unknown" };
}

export function findOpportunityOwner(runtime: AppRuntime, opportunityId: string): string | null {
  for (const session of runtime.repositories.sessions.list()) {
    if (runtime.repositories.opportunities.listBySession(session.id).some(({ id }) => id === opportunityId)) {
      return session.id;
    }
  }
  return null;
}
