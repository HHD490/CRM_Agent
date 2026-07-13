import { buildAnalysisContext } from "@/lib/domain/context";
import { isPopulatedFieldValue } from "@/lib/domain/field-values";
import {
  applySuggestion,
  type RejectedChange,
} from "@/lib/domain/state-manager";
import type {
  Opportunity,
  OpportunityEvent,
  OpportunityFieldKey,
  OpportunityFields,
  TranscriptSegment,
} from "@/lib/domain/types";
import {
  createRepositories,
  type AnalysisCompletion,
  type TranscriptSegmentRecord,
} from "@/server/db/repositories";
import type { OpportunityAnalyzer } from "@/server/providers/analyzer/types";

type OrchestratorRepositories = ReturnType<typeof createRepositories>;
const policyRejectionReasons = new Set(["manual_lock", "suppressed_evidence"]);
const opportunityFieldKeys: OpportunityFieldKey[] = [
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

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function opportunityFieldValue(
  opportunity: Opportunity,
  field: OpportunityFieldKey,
): unknown {
  if (field.startsWith("enterpriseSoftware.")) {
    const leaf = field.slice("enterpriseSoftware.".length) as keyof NonNullable<
      OpportunityFields["enterpriseSoftware"]
    >;
    return opportunity.fields.enterpriseSoftware?.[leaf] ?? null;
  }
  if (field.startsWith("equipmentProcurement.")) {
    const leaf = field.slice("equipmentProcurement.".length) as keyof NonNullable<
      OpportunityFields["equipmentProcurement"]
    >;
    return opportunity.fields.equipmentProcurement?.[leaf] ?? null;
  }
  return opportunity.fields[field as keyof OpportunityFields];
}

function clearOpportunityField(
  opportunity: Opportunity,
  field: OpportunityFieldKey,
): Opportunity {
  let fields: OpportunityFields;
  if (field.startsWith("enterpriseSoftware.")) {
    const leaf = field.slice("enterpriseSoftware.".length);
    fields = {
      ...opportunity.fields,
      enterpriseSoftware: {
        ...opportunity.fields.enterpriseSoftware,
        [leaf]: null,
      } as NonNullable<OpportunityFields["enterpriseSoftware"]>,
    };
  } else if (field.startsWith("equipmentProcurement.")) {
    const leaf = field.slice("equipmentProcurement.".length);
    fields = {
      ...opportunity.fields,
      equipmentProcurement: {
        ...opportunity.fields.equipmentProcurement,
        [leaf]: null,
      } as NonNullable<OpportunityFields["equipmentProcurement"]>,
    };
  } else {
    fields = { ...opportunity.fields, [field]: null } as OpportunityFields;
  }
  return {
    ...opportunity,
    fields,
    fieldConfidence: { ...opportunity.fieldConfidence, [field]: null },
    needsReviewFields: opportunity.needsReviewFields.filter((item) => item !== field),
  };
}

function retractInvalidAiEvidence(input: {
  opportunities: Opportunity[];
  history: OpportunityEvent[];
  customerSegmentIds: Set<string>;
  now: string;
  idFactory: () => string;
}): { opportunities: Opportunity[]; events: OpportunityEvent[] } {
  const retained: Opportunity[] = [];
  const events: OpportunityEvent[] = [];

  for (const original of input.opportunities) {
    const ownHistory = input.history.filter(({ opportunityId }) => opportunityId === original.id);
    const creation = ownHistory.find(
      (event) => event.type === "opportunity_created" && event.actor === "ai",
    );
    if (!creation) {
      retained.push(original);
      continue;
    }

    const invalid = opportunityFieldKeys.flatMap((field) => {
      const value = opportunityFieldValue(original, field);
      if (!isPopulatedFieldValue(value) || original.fieldLocks[field]) return [];
      const latestMutation = [...ownHistory].reverse().find(
        (event) =>
          "field" in event &&
          event.field === field &&
          (event.type === "field_updated" || event.type === "manual_edit"),
      );
      if (latestMutation && latestMutation.actor !== "ai") return [];
      const evidenceSegmentIds = latestMutation?.evidenceSegmentIds ?? creation.evidenceSegmentIds;
      return evidenceSegmentIds.some((id) => input.customerSegmentIds.has(id))
        ? []
        : [{ field, value, evidenceSegmentIds }];
    });
    if (invalid.length === 0) {
      retained.push(original);
      continue;
    }

    let updated = original;
    for (const { field } of invalid) updated = clearOpportunityField(updated, field);
    const hasRetainedValue = opportunityFieldKeys.some((field) =>
      isPopulatedFieldValue(opportunityFieldValue(updated, field)),
    );
    if (!hasRetainedValue) {
      events.push({
        id: input.idFactory(),
        opportunityId: original.id,
        type: "ai_evidence_retracted",
        evidenceSegmentIds: uniqueStrings(invalid.flatMap(({ evidenceSegmentIds }) => evidenceSegmentIds)),
        actor: "system",
        confidence: null,
        timestamp: input.now,
        oldValue: original,
        newValue: null,
      });
      continue;
    }

    updated = { ...updated, updatedAt: input.now };
    retained.push(updated);
    for (const { field, value, evidenceSegmentIds } of invalid) {
      events.push({
        id: input.idFactory(),
        opportunityId: original.id,
        type: "field_updated",
        field,
        evidenceSegmentIds,
        actor: "system",
        confidence: null,
        timestamp: input.now,
        oldValue: value,
        newValue: null,
      });
    }
  }
  return { opportunities: retained, events };
}

function reclassifyOpportunities(input: {
  opportunities: Opportunity[];
  domain: Opportunity["domain"];
  now: string;
  idFactory: () => string;
}): { opportunities: Opportunity[]; events: OpportunityEvent[] } {
  const events: OpportunityEvent[] = [];
  const opportunities = input.opportunities.map((opportunity) => {
    if (opportunity.domain === input.domain) return opportunity;
    events.push({
      id: input.idFactory(),
      opportunityId: opportunity.id,
      type: "domain_reclassified",
      evidenceSegmentIds: [],
      actor: "system",
      confidence: null,
      timestamp: input.now,
      oldValue: opportunity.domain,
      newValue: input.domain,
    });
    return {
      ...opportunity,
      domain: input.domain,
      updatedAt: input.now,
    };
  });
  return { opportunities, events };
}

function uniqueRejected(changes: RejectedChange[]): RejectedChange[] {
  const seen = new Set<string>();
  return changes.filter((change) => {
    const key = JSON.stringify([
      change.field ?? null,
      change.reason,
      change.evidenceSegmentIds,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface SessionOrchestratorDependencies {
  repositories: OrchestratorRepositories;
  analyzer: OpportunityAnalyzer;
  now: () => string;
  idFactory: () => string;
}

export interface SessionConfigurationUpdate {
  speakerMap?: Record<string, "sales" | "customer" | "unknown">;
  domain?: "general" | "enterprise_software" | "equipment_procurement";
  domainMode?: "auto" | "manual";
}

export class SessionOrchestrator {
  readonly repositories: OrchestratorRepositories;
  private readonly analyzer: OpportunityAnalyzer;
  private readonly now: () => string;
  private readonly idFactory: () => string;
  private readonly sessionOperations = new Map<string, Promise<void>>();

  constructor(dependencies: SessionOrchestratorDependencies) {
    this.repositories = dependencies.repositories;
    this.analyzer = dependencies.analyzer;
    this.now = dependencies.now;
    this.idFactory = dependencies.idFactory;
  }

  async acceptFinalSegment(
    sessionId: string,
    segment: TranscriptSegment,
  ): Promise<void> {
    const stored = this.persistFinalSegment(sessionId, segment);
    if (stored.analysisStatus === "completed") return;
    await this.analyzePersistedSegment(sessionId, segment.id);
  }

  persistFinalSegment(
    sessionId: string,
    segment: TranscriptSegment,
  ): TranscriptSegmentRecord {
    if (!this.repositories.sessions.get(sessionId)) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    const result = this.repositories.segments.insertOrGet({ ...segment, sessionId });
    if (result.kind === "conflict") {
      throw new Error(`Segment content conflict: ${segment.id}`);
    }
    return result.segment;
  }

  async analyzePersistedSegment(sessionId: string, segmentId: string): Promise<void> {
    return this.enqueueSessionOperation(sessionId, async () => {
      const segment = this.repositories.segments.get(segmentId);
      if (!segment || segment.sessionId !== sessionId) {
        throw new Error(`Segment not found: ${segmentId}`);
      }
      if (segment.analysisStatus === "completed") return;
      try {
        await this.analyzeAndApply(sessionId, false, {
          kind: "segment",
          segmentId,
        });
      } catch (error) {
        this.repositories.segments.setAnalysisStatus(segmentId, "failed");
        throw error;
      }
    });
  }

  async reconcile(sessionId: string): Promise<void> {
    return this.enqueueSessionOperation(
      sessionId,
      () => this.analyzeAndApply(sessionId, true, { kind: "reconciliation" }),
    );
  }

  async updateConfiguration(
    sessionId: string,
    update: SessionConfigurationUpdate,
  ): Promise<void> {
    return this.enqueueSessionOperation(sessionId, async () => {
      const current = this.repositories.sessions.get(sessionId);
      if (!current) throw new Error(`Session not found: ${sessionId}`);
      const speakerChanged = update.speakerMap !== undefined &&
        JSON.stringify(Object.entries(update.speakerMap).sort()) !==
          JSON.stringify(Object.entries(current.speakerMap).sort());
      const domainChanged = update.domain !== undefined && update.domain !== current.domain;
      const domainModeChanged =
        update.domainMode !== undefined && update.domainMode !== current.domainMode;
      const reconciliationRequired =
        speakerChanged || domainChanged || domainModeChanged || current.reconciliationRequired;

      if (speakerChanged || domainChanged || domainModeChanged) {
        this.repositories.sessions.setReconciliationRequired(sessionId, true);
      }
      if (update.speakerMap !== undefined) {
        this.repositories.sessions.setSpeakerMap(sessionId, update.speakerMap);
      }
      if (update.domain !== undefined || update.domainMode !== undefined) {
        this.repositories.sessions.setDomain(
          sessionId,
          update.domain ?? current.domain,
          update.domainMode ?? current.domainMode,
        );
      }
      if (reconciliationRequired) {
        await this.analyzeAndApply(sessionId, true, { kind: "reconciliation" });
      }
    });
  }

  private enqueueSessionOperation<Result>(
    sessionId: string,
    operation: () => Promise<Result>,
  ): Promise<Result> {
    const previous = this.sessionOperations.get(sessionId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(operation);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.sessionOperations.set(sessionId, settled);
    void settled.then(() => {
      if (this.sessionOperations.get(sessionId) === settled) {
        this.sessionOperations.delete(sessionId);
      }
    });
    return result;
  }

  private async analyzeAndApply(
    sessionId: string,
    includeAllSegments: boolean,
    completion: AnalysisCompletion,
  ): Promise<void> {
    const input = this.repositories.sessions.analysisInput(sessionId);
    if (!input) throw new Error(`Session not found: ${sessionId}`);

    const customerSegmentIds = new Set(
      input.segments.filter(({ role }) => role === "customer").map(({ id }) => id),
    );
    const knownSegmentIds = new Set(input.segments.map(({ id }) => id));
    const retracted = retractInvalidAiEvidence({
      opportunities: input.opportunities,
      history: this.repositories.events.listBySession(sessionId),
      customerSegmentIds,
      now: this.now(),
      idFactory: this.idFactory,
    });

    const context = buildAnalysisContext({
      ...input,
      opportunities: retracted.opportunities,
      mode: includeAllSegments ? "reconcile" : "incremental",
      includeAllSegments,
    });
    const result = await this.analyzer.analyze(context);

    const hasMappedCustomer = input.segments.some(
      ({ role }) => role === "customer",
    );
    let current: Opportunity[] = retracted.opportunities;
    const existingEventIds = this.repositories.events.idsBySession(sessionId);
    const suppressedEvidenceSegmentIds =
      this.repositories.suppressedEvidence.listBySession(sessionId);
    const events: OpportunityEvent[] = [...retracted.events];
    const rejected: RejectedChange[] = [];
    const newlySuppressedEvidenceSegmentIds: string[] = [];
    const effectiveDomain = context.domainMode === "auto"
      ? result.detectedDomain
      : input.domain;
    if (includeAllSegments) {
      const reclassified = reclassifyOpportunities({
        opportunities: current,
        domain: effectiveDomain,
        now: this.now(),
        idFactory: this.idFactory,
      });
      current = reclassified.opportunities;
      events.push(...reclassified.events);
    }
    for (const suggestion of result.suggestions) {
      if (!hasMappedCustomer && suggestion.operation !== "NOOP") continue;
      const suggestionEvidence = uniqueStrings(
        Object.values(suggestion.evidence).flatMap((ids) => ids ?? []),
      );
      const knownSuggestionEvidence = suggestionEvidence.filter((id) =>
        knownSegmentIds.has(id),
      );
      if (
        suggestion.operation !== "NOOP" &&
        knownSuggestionEvidence.length > 0 &&
        !knownSuggestionEvidence.some((id) => customerSegmentIds.has(id))
      ) continue;
      const transition = applySuggestion({
        opportunities: current,
        suggestion,
        actor: "ai",
        now: this.now(),
        idFactory: this.idFactory,
        existingEventIds: [
          ...existingEventIds,
          ...events.map(({ id }) => id),
        ],
        suppressedEvidenceSegmentIds: [
          ...suppressedEvidenceSegmentIds,
          ...newlySuppressedEvidenceSegmentIds,
        ],
        effectiveDomain,
      });
      const structuralRejections = transition.rejected.filter(
        ({ reason }) => !policyRejectionReasons.has(reason),
      );
      if (structuralRejections.length > 0) {
        throw new Error(
          `Suggestion batch rejected: ${structuralRejections
            .map(({ reason }) => reason)
            .join(", ")}`,
        );
      }
      current = transition.opportunities;
      events.push(...transition.events);
      rejected.push(...transition.rejected);
      newlySuppressedEvidenceSegmentIds.push(
        ...transition.suppressedEvidenceSegmentIds,
      );
    }
    this.repositories.commitAnalysis(sessionId, {
      ...(context.domainMode === "auto"
        ? { domain: result.detectedDomain }
        : {}),
      rollingSummary: result.rollingSummary.slice(0, 800),
      transition: {
        opportunities: current,
        events,
        rejected: uniqueRejected(rejected),
        suppressedEvidenceSegmentIds: [
          ...new Set(newlySuppressedEvidenceSegmentIds),
        ],
      },
      completion,
    });
  }
}
