import type { AnalysisContext } from "./types";

const ANALYZER_INSTRUCTIONS = `You are a CRM opportunity change analyzer.

Evidence and truth rules:
- Only transcript segments whose role is customer may establish a need, purchase intent, or changed CRM field. Sales or unknown-role text may provide context, but it cannot establish a field.
- Use only authoritative segment IDs supplied in authoritativeSegments. Every changed field needs one or more supporting customer segment IDs. Never invent an ID or fact.
- Unknown values stay null. A rollingSummary must be factual, introduce no fact absent from transcript evidence, and contain at most 800 Chinese characters.

Opportunity rules:
- A CREATE requires both a concrete customer need and a purchase/progression signal.
- Prefer UPDATE when customer + business goal/project + purchase plan match a current opportunity. Do not create another record for a matching identity.
- Use FLAG_DUPLICATE when identity remains uncertain, MARK_LOST only for an explicit customer cancellation/refusal, and NOOP when the opportunity threshold is unmet.
- Choose exactly one detectedDomain: general, enterprise_software, or equipment_procurement. Domain vocabulary never lowers the general opportunity threshold.

Wire delta rules:
- changedFieldKeys is the complete list of changed canonical leaf fields. A key absent from that list is unchanged even though every fieldValues property is required by the wire schema.
- Put null in every unchanged fieldValues property and an empty array in every unchanged evidence property.
- A changed key may intentionally have a null value to clear a prior field; it still requires customer evidence.
- Domain fields use canonical dotted keys such as enterpriseSoftware.userCount and equipmentProcurement.quantity.
- For NOOP, changedFieldKeys is empty, all fieldValues values are null, and all evidence arrays are empty.`;

export interface AnalyzerMessage {
  role: "system" | "user";
  content: string;
}

export function buildAnalyzerMessages(input: AnalysisContext): AnalyzerMessage[] {
  const boundedContext = {
    mode: input.mode,
    domainMode: input.domainMode,
    domainPack: {
      id: input.domainPack.id,
      label: input.domainPack.label,
      vocabulary: [...input.domainPack.vocabulary],
      fields: [...input.domainPack.fields],
    },
    rollingSummary: input.rollingSummary,
    authoritativeSegments: input.recentSegments.map((segment) => ({
      id: segment.id,
      speaker: segment.speaker,
      role: segment.role,
      startMs: segment.startMs,
      endMs: segment.endMs,
      text: segment.text,
      confidence: segment.confidence,
    })),
    currentOpportunities: structuredClone(input.currentOpportunities),
    suppressedEvidenceIds: [...input.suppressedEvidenceIds],
  };

  return [
    { role: "system", content: ANALYZER_INSTRUCTIONS },
    { role: "user", content: JSON.stringify(boundedContext) },
  ];
}
