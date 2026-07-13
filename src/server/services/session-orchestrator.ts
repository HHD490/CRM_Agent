import { buildAnalysisContext } from "@/lib/domain/context";
import {
  applySuggestion,
  type RejectedChange,
} from "@/lib/domain/state-manager";
import type {
  Opportunity,
  OpportunityEvent,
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

export class SessionOrchestrator {
  readonly repositories: OrchestratorRepositories;
  private readonly analyzer: OpportunityAnalyzer;
  private readonly now: () => string;
  private readonly idFactory: () => string;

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
  }

  async reconcile(sessionId: string): Promise<void> {
    await this.analyzeAndApply(sessionId, true, { kind: "reconciliation" });
  }

  private async analyzeAndApply(
    sessionId: string,
    includeAllSegments: boolean,
    completion: AnalysisCompletion,
  ): Promise<void> {
    const input = this.repositories.sessions.analysisInput(sessionId);
    if (!input) throw new Error(`Session not found: ${sessionId}`);

    const context = buildAnalysisContext({
      ...input,
      mode: includeAllSegments ? "reconcile" : "incremental",
      includeAllSegments,
    });
    const result = await this.analyzer.analyze(context);

    const hasMappedCustomer = input.segments.some(
      ({ role }) => role === "customer",
    );
    let current: Opportunity[] =
      this.repositories.opportunities.listBySession(sessionId);
    const existingEventIds = this.repositories.events.idsBySession(sessionId);
    const suppressedEvidenceSegmentIds =
      this.repositories.suppressedEvidence.listBySession(sessionId);
    const events: OpportunityEvent[] = [];
    const rejected: RejectedChange[] = [];
    const newlySuppressedEvidenceSegmentIds: string[] = [];
    for (const suggestion of result.suggestions) {
      if (!hasMappedCustomer && suggestion.operation !== "NOOP") continue;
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
