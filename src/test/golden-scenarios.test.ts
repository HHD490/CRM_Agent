import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import type {
  DomainId,
  OpportunityEvent,
  OpportunityFieldKey,
  OpportunityFields,
  OpportunitySuggestion,
  OpportunitySuggestionFields,
  TranscriptSegment,
} from "@/lib/domain/types";
import type { OpportunityProjection } from "@/server/db/repositories";
import type { ReplayScenario } from "@/server/providers/replay/catalog";
import {
  goldenScenarioFixtures,
  type GoldenScenarioId,
} from "@/test/fixtures/golden-scenarios";
import { createReplayOrchestrator } from "@/test/support/replay-orchestrator";

const now = "2026-07-13T00:00:00.000Z";

const scenarioIds = [
  "enterprise_basic",
  "enterprise_budget_change",
  "equipment_procurement",
  "two_independent_opportunities",
  "ambiguous_duplicate",
  "no_opportunity_or_cancelled",
] as const;

interface GoldenExpectedProjection {
  domain: DomainId;
  opportunityCountsAfterEachSegment: number[];
  opportunities: OpportunityProjection[];
  events: OpportunityEvent[];
}

interface GoldenFixture extends ReplayScenario {
  finalSegments: readonly TranscriptSegment[];
  partialEvents: ReadonlyArray<{ type: "partial"; text: string; segmentId: string | null }>;
  speakerMap: Readonly<Record<string, "sales" | "customer" | "unknown">>;
  domain: DomainId;
  incrementalSuggestions: ReadonlyArray<readonly OpportunitySuggestion[]>;
  reconciliationSuggestions: readonly OpportunitySuggestion[];
  generatedIds: readonly string[];
  expectedProjection: GoldenExpectedProjection;
}

function fixtureFor(id: string): GoldenFixture | undefined {
  return (goldenScenarioFixtures as unknown as Record<string, GoldenFixture | undefined>)[id];
}

function fieldValue(
  fields: OpportunityFields | OpportunitySuggestionFields,
  field: OpportunityFieldKey,
): unknown {
  const [group, leaf] = field.split(".");
  if (!leaf) return fields[group as keyof typeof fields];
  const nested = fields[group as keyof typeof fields];
  return nested && typeof nested === "object"
    ? (nested as Record<string, unknown>)[leaf]
    : undefined;
}

function normalizedEvidenceText(value: unknown): string {
  return String(value).replace(/[\s、，。,.：:；;（）()\-_\/]/g, "").toLowerCase();
}

function literalTerms(field: OpportunityFieldKey, value: unknown): string[] {
  if (field === "budget") {
    return [String((value as { raw: string }).raw)];
  }
  if (field === "enterpriseSoftware.migration") return ["数据迁移"];
  if (
    field === "customerCompany" ||
    field === "purchaseTiming" ||
    field === "nextActions" ||
    field === "decisionMakers" ||
    field === "owner" ||
    field.startsWith("enterpriseSoftware.") ||
    field.startsWith("equipmentProcurement.")
  ) {
    return Array.isArray(value) ? value.map(String) : [String(value)];
  }
  return [];
}

async function runGoldenScenario(id: string): Promise<GoldenExpectedProjection | null> {
  const fixture = fixtureFor(id);
  if (!fixture) return null;
  const orchestrator = createReplayOrchestrator(id as GoldenScenarioId);
  orchestrator.repositories.sessions.create({
    id: "session-1",
    sourceType: "replay",
    title: `黄金场景：${id}`,
    domain: "general",
    domainMode: "auto",
    status: "active",
    speakerMap: { ...fixture.speakerMap },
    rollingSummary: "",
    reconciliationRequired: false,
    audioPath: null,
    createdAt: now,
    endedAt: null,
  });

  const opportunityCountsAfterEachSegment: number[] = [];
  for (const segment of fixture.finalSegments) {
    await orchestrator.acceptFinalSegment("session-1", segment);
    opportunityCountsAfterEachSegment.push(
      orchestrator.repositories.opportunities.listBySession("session-1").length,
    );
  }
  await orchestrator.reconcile("session-1");

  return {
    domain: orchestrator.repositories.sessions.get("session-1")!.domain,
    opportunityCountsAfterEachSegment,
    opportunities: orchestrator.repositories.opportunities.listBySession("session-1"),
    events: orchestrator.repositories.events.listBySession("session-1"),
  };
}

describe("Task 12 deterministic golden scenarios", () => {
  it("publishes exactly the six accepted scenario IDs", () => {
    const published = scenarioIds.filter((id) => fixtureFor(id) !== undefined);
    expect(published).toEqual(scenarioIds);
  });

  it.each(scenarioIds)("contains the complete frozen contract for %s", (scenarioId) => {
    const fixture = fixtureFor(scenarioId);
    expect(fixture, `${scenarioId} fixture`).toBeDefined();
    if (!fixture) return;
    expect(fixture.finalSegments).toEqual(fixture.segments);
    expect(fixture.finalSegments.length).toBeGreaterThan(0);
    expect(fixture.partialEvents.length).toBeGreaterThan(0);
    expect(fixture.partialEvents.every(({ type }) => type === "partial")).toBe(true);
    expect(Object.keys(fixture.speakerMap).length).toBeGreaterThan(0);
    expect(fixture.domain).toBe(fixture.expectedProjection.domain);
    expect(fixture.incrementalSuggestions).toHaveLength(fixture.finalSegments.length);
    expect(fixture.reconciliationSuggestions).toBeDefined();
    expect(Object.isFrozen(fixture)).toBe(true);
  });

  it.each(scenarioIds)("matches the exact final projection for %s", async (scenarioId) => {
    const fixture = fixtureFor(scenarioId);
    expect(fixture, `${scenarioId} fixture`).toBeDefined();
    if (!fixture) return;
    expect(await runGoldenScenario(scenarioId)).toEqual(fixture.expectedProjection);
  });

  it("repairs enterprise_basic nextActions only during reconciliation", async () => {
    const fixture = fixtureFor("enterprise_basic")!;
    expect(fixture.incrementalSuggestions.flat().some(({ fields }) =>
      Object.hasOwn(fields, "nextActions"))).toBe(false);
    expect(fixture.reconciliationSuggestions).toEqual(expect.arrayContaining([
      expect.objectContaining({ fields: expect.objectContaining({ nextActions: ["安排产品演示"] }) }),
    ]));
    const actual = await runGoldenScenario("enterprise_basic");
    expect(actual?.events.at(-1)).toMatchObject({ type: "field_updated", field: "nextActions" });
  });

  it("keeps the exact 30 万 to 50 万 budget history", async () => {
    const fixture = fixtureFor("enterprise_budget_change")!;
    expect(fixture.finalSegments).toHaveLength(3);
    expect(fixture.finalSegments.at(-1)).toMatchObject({
      role: "customer",
      text: expect.stringContaining("安排产品演示"),
    });
    expect(fixture.incrementalSuggestions.flat().some(({ fields }) =>
      Object.hasOwn(fields, "nextActions"))).toBe(false);
    expect(fixture.reconciliationSuggestions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        operation: "UPDATE",
        fields: expect.objectContaining({ nextActions: ["安排产品演示"] }),
        evidence: expect.objectContaining({ nextActions: ["enterprise-budget-next"] }),
      }),
    ]));
    const actual = await runGoldenScenario("enterprise_budget_change");
    expect(actual?.opportunities).toHaveLength(1);
    expect(actual?.opportunities[0]?.fields.budget).toMatchObject({ raw: "50 万", amountMin: 500_000 });
    expect(actual?.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "field_updated",
        field: "budget",
        oldValue: expect.objectContaining({ raw: "30 万", amountMin: 300_000 }),
        newValue: expect.objectContaining({ raw: "50 万", amountMin: 500_000 }),
      }),
      expect.objectContaining({
        type: "field_updated",
        field: "nextActions",
        oldValue: null,
        newValue: ["安排产品演示"],
      }),
    ]));
  });

  it.each(scenarioIds)(
    "traces every high-confidence final field to supporting customer speech for %s",
    (scenarioId) => {
      const fixture = fixtureFor(scenarioId)!;
      const suggestions = Object.values(fixture.analysisBySegmentId).flatMap((variants) => [
        ...variants.incremental.suggestions,
        ...variants.reconcile.empty.suggestions,
        ...variants.reconcile.populated.suggestions,
      ]);
      const segments = new Map(fixture.finalSegments.map((segment) => [segment.id, segment]));

      for (const opportunity of fixture.expectedProjection.opportunities) {
        for (const [fieldName, confidence] of Object.entries(opportunity.fieldConfidence)) {
          if (confidence !== "high") continue;
          const field = fieldName as OpportunityFieldKey;
          const expectedValue = fieldValue(opportunity.fields, field);
          const matching = suggestions.filter((suggestion) =>
            suggestion.confidence === "high" &&
            JSON.stringify(fieldValue(suggestion.fields, field)) === JSON.stringify(expectedValue),
          );
          const evidenceIds = [...new Set(matching.flatMap(
            (suggestion) => suggestion.evidence[field] ?? [],
          ))];
          expect(evidenceIds, `${scenarioId}:${opportunity.id}:${field}`).not.toEqual([]);
          const evidenceSegments = evidenceIds.map((id) => segments.get(id));
          const customerEvidence = evidenceSegments.filter(
            (segment) => segment?.role === "customer",
          );
          expect(
            customerEvidence.length > 0,
            `${scenarioId}:${opportunity.id}:${field}:customer evidence`,
          ).toBe(true);
          const evidenceText = normalizedEvidenceText(
            customerEvidence.map((segment) => segment?.text ?? "").join(" "),
          );
          for (const term of literalTerms(field, expectedValue)) {
            expect(
              evidenceText,
              `${scenarioId}:${opportunity.id}:${field}:${term}`,
            ).toContain(normalizedEvidenceText(term));
          }
        }
      }
    },
  );

  it("fills every accepted equipment procurement leaf", async () => {
    const actual = await runGoldenScenario("equipment_procurement");
    expect(actual?.opportunities).toHaveLength(1);
    expect(actual?.opportunities[0]?.fields.equipmentProcurement).toEqual({
      model: "ES-420",
      specification: "2U 双路 256GB",
      quantity: 50,
      delivery: "6 周内",
      installation: "含上架、安装和调试",
      warranty: "3 年原厂维保",
    });
  });

  it("keeps independent plans separate and flags only the ambiguous duplicate", async () => {
    expect((await runGoldenScenario("two_independent_opportunities"))?.opportunities).toHaveLength(2);
    const ambiguous = await runGoldenScenario("ambiguous_duplicate");
    expect(ambiguous?.opportunities).toHaveLength(2);
    expect(ambiguous?.opportunities.filter(({ possibleDuplicate }) => possibleDuplicate)).toHaveLength(1);
    expect(ambiguous?.events.at(-1)).toMatchObject({ type: "duplicate_flagged" });
  });

  it("creates nothing for sales-only speech and preserves explicit cancellation as lost", async () => {
    const actual = await runGoldenScenario("no_opportunity_or_cancelled");
    expect(actual?.opportunityCountsAfterEachSegment[0]).toBe(0);
    expect(actual?.opportunities).toHaveLength(1);
    expect(actual?.opportunities[0]?.fields.stage).toBe("lost");
    expect(actual?.events.at(-1)).toMatchObject({ type: "marked_lost", newValue: "lost" });
  });

  it("documents an honest operator rehearsal and offline backup", async () => {
    const [script, demoReadme] = await Promise.all([
      readFile("docs/demo-script.md", "utf8").catch(() => ""),
      readFile("public/demo/README.md", "utf8").catch(() => ""),
    ]);

    expect(script).toContain("当前说话人：销售 / 客户");
    expect(script).toContain("导入录音可自动区分说话人");
    expect(script).toContain("提供方调用失败");
    expect(script).toContain("载入黄金演示数据集");
    expect(script).toContain("麦克风权限");
    expect(script).toContain("音频输出");
    expect(demoReadme).toContain("两个预置回放会话");
    expect(demoReadme).toContain("不会写入真实 CRM");
  });
});
