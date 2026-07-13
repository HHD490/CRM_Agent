import { describe, expect, it, vi } from "vitest";

import { buildAnalysisContext } from "@/lib/domain/context";
import type { Opportunity, TranscriptSegment } from "@/lib/domain/types";

import {
  AnalyzerOutputError,
  OpenAIOpportunityAnalyzer,
  opportunitySuggestionsJsonSchema,
  type OpenAIAnalyzerClient,
} from "./openai-analyzer";

const FIELD_KEYS = [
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
] as const;

type FieldKey = (typeof FIELD_KEYS)[number];

function segment(
  id: string,
  role: TranscriptSegment["role"],
  text: string,
): TranscriptSegment {
  return {
    id,
    sessionId: "session-1",
    speaker: role === "customer" ? "speaker-2" : "speaker-1",
    role,
    startMs: id === "seg-1" ? 0 : 1_000,
    endMs: id === "seg-1" ? 900 : 1_900,
    text,
    isFinal: true,
    confidence: "high",
  };
}

function contextFixture(overrides: {
  segments?: TranscriptSegment[];
  opportunities?: Opportunity[];
  rollingSummary?: string;
} = {}) {
  return buildAnalysisContext({
    mode: "incremental",
    domain: "general",
    domainMode: "auto",
    rollingSummary: overrides.rollingSummary ?? "客户正在评估 CRM。",
    segments: overrides.segments ?? [
      segment("seg-1", "sales", "我们的 CRM 支持私有化。"),
      segment("seg-2", "customer", "华东 200 人团队需要 CRM，下周安排演示。"),
    ],
    opportunities: overrides.opportunities ?? [],
    suppressedEvidenceIds: ["seg-suppressed"],
  });
}

function emptyFieldValues(): Record<FieldKey, unknown> {
  return Object.fromEntries(FIELD_KEYS.map((key) => [key, null])) as Record<
    FieldKey,
    unknown
  >;
}

function emptyEvidence(): Record<FieldKey, string[]> {
  return Object.fromEntries(FIELD_KEYS.map((key) => [key, []])) as unknown as Record<
    FieldKey,
    string[]
  >;
}

function wireSuggestion(overrides: Record<string, unknown> = {}) {
  return {
    operation: "CREATE",
    targetOpportunityId: null,
    changedFieldKeys: ["title", "needSummary"],
    fieldValues: {
      ...emptyFieldValues(),
      title: "华东 CRM 升级",
      needSummary: "200 人使用的 CRM",
    },
    evidence: {
      ...emptyEvidence(),
      title: ["seg-2"],
      needSummary: ["seg-2"],
    },
    confidence: "high",
    reason: "客户提出具体需求并确认推进",
    ...overrides,
  };
}

function wireResponse(overrides: Record<string, unknown> = {}) {
  return {
    detectedDomain: "enterprise_software",
    rollingSummary: "客户计划为华东 200 人团队采购 CRM。",
    suggestions: [wireSuggestion()],
    ...overrides,
  };
}

type FakeResult =
  | Error
  | string
  | { output_text: string; output?: unknown[] };

function fakeClient(...results: FakeResult[]) {
  let index = 0;
  const create = vi.fn(async (_request: unknown) => {
    void _request;
    const result = results[Math.min(index, results.length - 1)];
    index += 1;
    if (result instanceof Error) throw result;
    if (typeof result === "string") return { output_text: result, output: [] };
    return result;
  });
  return {
    client: { responses: { create } } as unknown as OpenAIAnalyzerClient,
    create,
  };
}

function validOutput(overrides: Record<string, unknown> = {}) {
  return JSON.stringify(wireResponse(overrides));
}

function expectStrictObjects(node: unknown): void {
  if (!node || typeof node !== "object") return;
  const schema = node as Record<string, unknown>;
  if (schema.type === "object") {
    const properties = schema.properties as Record<string, unknown>;
    expect(schema.additionalProperties).toBe(false);
    expect([...(schema.required as string[])].sort()).toEqual(
      Object.keys(properties).sort(),
    );
  }
  for (const child of Object.values(schema)) {
    if (Array.isArray(child)) child.forEach(expectStrictObjects);
    else expectStrictObjects(child);
  }
}

describe("OpenAIOpportunityAnalyzer", () => {
  it("emits a recursively strict root-object JSON schema", async () => {
    const fake = fakeClient(validOutput());
    const analyzer = new OpenAIOpportunityAnalyzer(fake.client, "gpt-5-mini");

    await analyzer.analyze(contextFixture());

    const request = fake.create.mock.calls[0]![0];
    expect(request).toMatchObject({
      model: "gpt-5-mini",
      text: {
        format: {
          type: "json_schema",
          name: "opportunity_suggestions",
          strict: true,
          schema: opportunitySuggestionsJsonSchema,
        },
      },
    });
    expect(opportunitySuggestionsJsonSchema.type).toBe("object");
    expect(opportunitySuggestionsJsonSchema).not.toHaveProperty("anyOf");
    expectStrictObjects(opportunitySuggestionsJsonSchema);
  });

  it("parses strict structured output and preserves customer evidence IDs", async () => {
    const fake = fakeClient(validOutput());
    const analyzer = new OpenAIOpportunityAnalyzer(fake.client, "gpt-5-mini");

    const result = await analyzer.analyze(contextFixture());

    expect(result.detectedDomain).toBe("enterprise_software");
    expect(result.suggestions[0]?.fields).toEqual({
      title: "华东 CRM 升级",
      needSummary: "200 人使用的 CRM",
    });
    expect(result.suggestions[0]?.evidence.title).toEqual(["seg-2"]);
  });

  it("distinguishes an unchanged value from a deliberate null clear", async () => {
    const suggestion = wireSuggestion({
      operation: "UPDATE",
      targetOpportunityId: "opportunity-1",
      changedFieldKeys: ["purchaseTiming"],
      fieldValues: emptyFieldValues(),
      evidence: { ...emptyEvidence(), purchaseTiming: ["seg-2"] },
    });
    const fake = fakeClient(validOutput({ suggestions: [suggestion] }));

    const result = await new OpenAIOpportunityAnalyzer(
      fake.client,
      "gpt-5-mini",
    ).analyze(contextFixture());

    expect(result.suggestions[0]?.fields).toEqual({ purchaseTiming: null });
    expect(result.suggestions[0]?.fields).not.toHaveProperty("title");
  });

  it("normalizes domain leaf fields into the canonical nested delta", async () => {
    const suggestion = wireSuggestion({
      changedFieldKeys: ["enterpriseSoftware.userCount"],
      fieldValues: {
        ...emptyFieldValues(),
        "enterpriseSoftware.userCount": 200,
      },
      evidence: {
        ...emptyEvidence(),
        "enterpriseSoftware.userCount": ["seg-2"],
      },
    });
    const fake = fakeClient(validOutput({ suggestions: [suggestion] }));

    const result = await new OpenAIOpportunityAnalyzer(
      fake.client,
      "gpt-5-mini",
    ).analyze(contextFixture());

    expect(result.suggestions[0]?.fields).toEqual({
      enterpriseSoftware: { userCount: 200 },
    });
    expect(result.suggestions[0]?.evidence).toEqual({
      "enterpriseSoftware.userCount": ["seg-2"],
    });
  });

  it.each([
    ["enterpriseSoftware.userCount", -1],
    ["equipmentProcurement.quantity", -1],
  ] as const)("rejects negative analyzer numeric field %s", async (field, value) => {
    const suggestion = wireSuggestion({
      changedFieldKeys: [field],
      fieldValues: { ...emptyFieldValues(), [field]: value },
      evidence: { ...emptyEvidence(), [field]: ["seg-2"] },
    });
    const output = validOutput({ suggestions: [suggestion] });
    const fake = fakeClient(output, output);

    await expect(
      new OpenAIOpportunityAnalyzer(fake.client, "gpt-5-mini").analyze(contextFixture()),
    ).rejects.toBeInstanceOf(AnalyzerOutputError);
  });

  it("rejects analyzer budget ranges whose minimum exceeds maximum", async () => {
    const suggestion = wireSuggestion({
      changedFieldKeys: ["budget"],
      fieldValues: {
        ...emptyFieldValues(),
        budget: { raw: "20-10 万", amountMin: 200_000, amountMax: 100_000, currency: "CNY" },
      },
      evidence: { ...emptyEvidence(), budget: ["seg-2"] },
    });
    const output = validOutput({ suggestions: [suggestion] });
    const fake = fakeClient(output, output);

    await expect(
      new OpenAIOpportunityAnalyzer(fake.client, "gpt-5-mini").analyze(contextFixture()),
    ).rejects.toBeInstanceOf(AnalyzerOutputError);
  });

  it("serializes only the supplied bounded context and explicit evidence rules", async () => {
    const secret = "must-not-leak-openai-key";
    const previousKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = secret;
    const fake = fakeClient(validOutput());
    try {
      await new OpenAIOpportunityAnalyzer(fake.client, "gpt-5-mini").analyze(
        contextFixture(),
      );
    } finally {
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previousKey;
    }

    const request = fake.create.mock.calls[0]![0] as {
      input: Array<{ role: string; content: string }>;
    };
    const system = request.input.find(({ role }) => role === "system")?.content ?? "";
    const user = request.input.find(({ role }) => role === "user")?.content ?? "";
    const serialized = JSON.parse(user) as Record<string, unknown>;
    expect(system).toContain("customer");
    expect(system).toContain("FLAG_DUPLICATE");
    expect(system).toContain("NOOP");
    expect(system).toContain("UPDATE");
    expect(system).toContain("800");
    expect(serialized).toEqual(
      expect.objectContaining({
        mode: "incremental",
        rollingSummary: "客户正在评估 CRM。",
        domainPack: expect.objectContaining({ id: "general" }),
        authoritativeSegments: expect.arrayContaining([
          expect.objectContaining({ id: "seg-1", role: "sales" }),
          expect.objectContaining({ id: "seg-2", role: "customer" }),
        ]),
        currentOpportunities: [],
        suppressedEvidenceIds: ["seg-suppressed"],
      }),
    );
    expect(`${system}\n${user}`).not.toContain(secret);
  });

  it.each([
    ["malformed JSON", "not-json"],
    ["empty output", { output_text: "", output: [] }],
    [
      "refusal",
      {
        output_text: "",
        output: [
          { type: "message", content: [{ type: "refusal", refusal: "cannot comply" }] },
        ],
      },
    ],
    [
      "overlong summary",
      validOutput({ rollingSummary: "摘".repeat(801) }),
    ],
    [
      "unsupported field",
      validOutput({
        suggestions: [
          wireSuggestion({ changedFieldKeys: ["unsupportedField"] }),
        ],
      }),
    ],
    [
      "unknown evidence",
      validOutput({
        suggestions: [
          wireSuggestion({
            evidence: {
              ...emptyEvidence(),
              title: ["seg-unknown"],
              needSummary: ["seg-2"],
            },
          }),
        ],
      }),
    ],
    [
      "sales evidence",
      validOutput({
        suggestions: [
          wireSuggestion({
            evidence: {
              ...emptyEvidence(),
              title: ["seg-1"],
              needSummary: ["seg-2"],
            },
          }),
        ],
      }),
    ],
  ])("rejects %s without returning a partial result", async (_label, output) => {
    const fake = fakeClient(output as FakeResult, output as FakeResult);
    const analyzer = new OpenAIOpportunityAnalyzer(fake.client, "gpt-5-mini");

    await expect(analyzer.analyze(contextFixture())).rejects.toBeInstanceOf(
      AnalyzerOutputError,
    );
    expect(fake.create).toHaveBeenCalledTimes(2);
  });

  it("rejects the entire suggestion batch when a later suggestion is invalid", async () => {
    const invalidSecond = wireSuggestion({
      changedFieldKeys: ["budget"],
      fieldValues: { ...emptyFieldValues(), budget: null },
      evidence: emptyEvidence(),
    });
    const output = validOutput({ suggestions: [wireSuggestion(), invalidSecond] });
    const fake = fakeClient(output, output);

    await expect(
      new OpenAIOpportunityAnalyzer(fake.client, "gpt-5-mini").analyze(
        contextFixture(),
      ),
    ).rejects.toBeInstanceOf(AnalyzerOutputError);
  });

  it("retries one transport failure and returns the second valid response", async () => {
    const fake = fakeClient(new Error("temporary transport failure"), validOutput());

    const result = await new OpenAIOpportunityAnalyzer(
      fake.client,
      "gpt-5-mini",
    ).analyze(contextFixture());

    expect(result.detectedDomain).toBe("enterprise_software");
    expect(fake.create).toHaveBeenCalledTimes(2);
  });

  it("retries one invalid output and returns the second valid response", async () => {
    const fake = fakeClient("not-json", validOutput());

    await expect(
      new OpenAIOpportunityAnalyzer(fake.client, "gpt-5-mini").analyze(
        contextFixture(),
      ),
    ).resolves.toMatchObject({ detectedDomain: "enterprise_software" });
    expect(fake.create).toHaveBeenCalledTimes(2);
  });

  it("throws one stable typed error whose cause is the original failure", async () => {
    const first = new Error("first transport failure");
    const fake = fakeClient(first, new Error("second transport failure"));

    const promise = new OpenAIOpportunityAnalyzer(
      fake.client,
      "gpt-5-mini",
    ).analyze(contextFixture());

    await expect(promise).rejects.toMatchObject({
      name: "AnalyzerOutputError",
      message: "Opportunity analysis failed after 2 attempts",
      cause: first,
    });
  });

  it("returns a valid NOOP immediately without retrying", async () => {
    const noop = wireSuggestion({
      operation: "NOOP",
      changedFieldKeys: [],
      fieldValues: emptyFieldValues(),
      evidence: emptyEvidence(),
      reason: "只有销售产品介绍，没有客户采购信号",
    });
    const fake = fakeClient(validOutput({ suggestions: [noop] }));

    const result = await new OpenAIOpportunityAnalyzer(
      fake.client,
      "gpt-5-mini",
    ).analyze(contextFixture());

    expect(result.suggestions).toEqual([
      expect.objectContaining({ operation: "NOOP", fields: {}, evidence: {} }),
    ]);
    expect(fake.create).toHaveBeenCalledOnce();
  });
});
