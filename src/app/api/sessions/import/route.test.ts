import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TranscriptSegment } from "@/lib/domain/types";
import { GET as listOpportunities } from "@/app/api/opportunities/route";
import {
  GET as getSession,
  PATCH as updateSession,
} from "@/app/api/sessions/[sessionId]/route";
import { POST as reconcileSession } from "@/app/api/sessions/[sessionId]/reconcile/route";
import {
  GET as getAudio,
  PUT as putAudio,
} from "@/app/api/sessions/[sessionId]/audio/route";
import { createRepositories } from "@/server/db/repositories";
import { ReplayOpportunityAnalyzer } from "@/server/providers/analyzer/replay-analyzer";
import type { OpportunityAnalyzer } from "@/server/providers/analyzer/types";
import { ReplaySttProvider } from "@/server/providers/stt/replay-stt";
import type { SttProvider, TranscriptEvent } from "@/server/providers/stt/types";
import type { SpeakerRoleClassifier } from "@/server/providers/speaker-role/types";
import { REPLAY_CATALOG } from "@/server/providers/replay/catalog";
import { LocalAudioStore } from "@/server/storage/audio-store";
import { createProviders } from "@/server/services/provider-factory";
import { createRuntime, withRuntime } from "@/server/services/runtime";
import { goldenScenarios } from "@/test/fixtures/golden-scenarios";
import { createTestDatabase } from "@/test/support/test-database";

import { POST as importRecording } from "./route";

const roots: string[] = [];
const now = "2026-07-13T10:00:00.000Z";

function params(sessionId: string) {
  return { params: Promise.resolve({ sessionId }) };
}

function audioFile(
  name = "客户沟通.mp3",
  type = "audio/mpeg",
  bytes = new Uint8Array([1, 2, 3, 4, 5, 6]),
) {
  return new File([bytes], name, { type });
}

function wavWithDeclaredDuration(seconds: number): File {
  const dataLength = Math.ceil(seconds);
  const bytes = new Uint8Array(44 + dataLength);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      bytes[offset + index] = value.charCodeAt(index);
    }
  };
  writeText(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 1, true);
  view.setUint32(28, 1, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeText(36, "data");
  view.setUint32(40, dataLength, true);
  return audioFile("too-long.wav", "audio/wav", bytes);
}

async function importRequest(
  file: File,
  fields: Record<string, string> = {},
): Promise<Request> {
  const boundary = "crm-agent-test-boundary";
  const encoder = new TextEncoder();
  const prefix = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
  );
  const extraFields = Object.entries(fields)
    .map(([name, value]) =>
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}`,
    )
    .join("");
  const suffix = encoder.encode(
    `\r\n--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\n客户录音${extraFields}\r\n--${boundary}--\r\n`,
  );
  const fileBytes = new Uint8Array(await file.arrayBuffer());
  const body = new Uint8Array(prefix.byteLength + fileBytes.byteLength + suffix.byteLength);
  body.set(prefix, 0);
  body.set(fileBytes, prefix.byteLength);
  body.set(suffix, prefix.byteLength + fileBytes.byteLength);
  return new Request("http://test/api/sessions/import", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    body,
  });
}

function finalSegment(id = "provider-segment-1"): TranscriptSegment {
  return {
    id,
    sessionId: "ignored-by-route",
    speaker: "A",
    role: "customer",
    startMs: 100,
    endMs: 1_100,
    text: "我们想采购 CRM，预算五十万",
    isFinal: true,
    confidence: null,
  };
}

class FixtureStt implements SttProvider {
  constructor(
    private readonly events: readonly TranscriptEvent[],
    private readonly failure?: Error,
    private readonly onReturn?: () => void,
  ) {}

  async *transcribeFile(input: { sessionId: string; file: File }) {
    try {
      void input.file;
      for (const event of this.events) {
        if (event.type === "final") {
          yield {
            type: "final" as const,
            segment: { ...event.segment, sessionId: input.sessionId },
          };
        } else {
          yield event;
        }
      }
      if (this.failure) throw this.failure;
    } finally {
      this.onReturn?.();
    }
  }
}

async function testRuntime(input: {
  stt: SttProvider;
  analyzer?: OpportunityAnalyzer;
  speakerClassifier?: SpeakerRoleClassifier;
  ids?: string[];
}) {
  const root = await mkdtemp(path.join(tmpdir(), "crm-import-"));
  roots.push(root);
  const ids = [...(input.ids ?? ["session-import-1"])];
  return createRuntime({
    repositories: createRepositories(createTestDatabase()),
    analyzer:
      input.analyzer ??
      ({
        analyze: vi.fn(async () => ({
          detectedDomain: "general" as const,
          rollingSummary: "",
          suggestions: [],
        })),
      } satisfies OpportunityAnalyzer),
    stt: input.stt,
    speakerClassifier: input.speakerClassifier,
    audioStore: new LocalAudioStore(root),
    now: () => now,
    idFactory: () => ids.shift() ?? crypto.randomUUID(),
  });
}

async function lines(response: Response): Promise<Array<Record<string, unknown>>> {
  const text = await response.text();
  expect(text.endsWith("\n")).toBe(true);
  return text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe.sequential("recording import route", () => {
  beforeEach(() => {
    vi.stubEnv("AI_MODE", "live");
  });

  it("stores server-owned audio and waits for speaker mapping before analysis", async () => {
    const analyzer = {
      analyze: vi.fn(async () => ({
        detectedDomain: "general" as const,
        rollingSummary: "",
        suggestions: [],
      })),
    };
    const runtime = await testRuntime({
      stt: new FixtureStt([
        { type: "partial", text: "我们想采购", segmentId: "p1" },
        { type: "final", segment: finalSegment() },
      ]),
      analyzer,
    });

    const request = await importRequest(audioFile());
    const response = await withRuntime(runtime, () => importRecording(request));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/x-ndjson");
    const events = await lines(response);

    expect(events.map(({ type }) => type)).toEqual([
      "session",
      "partial",
      "final",
      "opportunities",
      "complete",
    ]);
    expect(events.filter(({ type }) => type === "complete" || type === "error")).toHaveLength(1);
    expect(analyzer.analyze).not.toHaveBeenCalled();
    const session = runtime.repositories.sessions.get("session-import-1");
    expect(session).toMatchObject({
      id: "session-import-1",
      sourceType: "upload",
      status: "ended",
      reconciliationRequired: true,
      audioPath: "data/audio/session-import-1.mp3",
    });
    expect(runtime.repositories.segments.listBySession("session-import-1")).toEqual([
      expect.objectContaining({
        sessionId: "session-import-1",
        role: "unknown",
        analysisStatus: "pending",
      }),
    ]);
  });

  it("automatically maps high-confidence speaker roles and reconciles opportunities", async () => {
    const analyzer = {
      analyze: vi.fn(async () => ({
        detectedDomain: "general" as const,
        rollingSummary: "客户计划采购 CRM。",
        suggestions: [],
      })),
    };
    const speakerClassifier = {
      classify: vi.fn(async () => [
        {
          speaker: "speaker_0",
          role: "sales" as const,
          confidence: "high" as const,
          evidenceSegmentIds: ["session-import-1:provider-sales"],
          reason: "主动询问客户需求",
        },
        {
          speaker: "speaker_1",
          role: "customer" as const,
          confidence: "high" as const,
          evidenceSegmentIds: ["session-import-1:provider-customer"],
          reason: "表达采购计划和预算",
        },
      ]),
    } satisfies SpeakerRoleClassifier;
    const runtime = await testRuntime({
      stt: new FixtureStt([
        {
          type: "final",
          segment: {
            ...finalSegment("provider-sales"),
            speaker: "speaker_0",
            text: "我先了解一下贵司的采购需求。",
          },
        },
        {
          type: "final",
          segment: {
            ...finalSegment("provider-customer"),
            speaker: "speaker_1",
          },
        },
      ]),
      analyzer,
      speakerClassifier,
    });

    const request = await importRequest(audioFile());
    const response = await withRuntime(runtime, () => importRecording(request));
    expect(response.status).toBe(200);
    await lines(response);

    expect(speakerClassifier.classify).toHaveBeenCalledOnce();
    expect(analyzer.analyze).toHaveBeenCalledOnce();
    expect(runtime.repositories.sessions.get("session-import-1")).toMatchObject({
      speakerMap: {
        speaker_0: "sales",
        speaker_1: "customer",
      },
      reconciliationRequired: false,
      rollingSummary: "客户计划采购 CRM。",
    });
  });

  it("emits one retryable terminal error and leaves a retrievable consistent projection", async () => {
    const runtime = await testRuntime({
      stt: new FixtureStt(
        [{ type: "final", segment: finalSegment() }],
        new Error("STT disconnected"),
      ),
    });

    const request = await importRequest(audioFile());
    const response = await withRuntime(runtime, () => importRecording(request));
    const events = await lines(response);
    expect(events.filter(({ type }) => type === "error")).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      type: "error",
      error: { retryable: true },
      session: {
        sessionId: "session-import-1",
        status: "failed",
        transcript: [expect.objectContaining({ role: "unknown" })],
      },
    });

    const fetched = await withRuntime(runtime, () =>
      getSession(
        new Request("http://test/api/sessions/session-import-1"),
        params("session-import-1"),
      ),
    );
    expect(await fetched.json()).toEqual((events.at(-1) as { session: unknown }).session);
  });

  it("returns a single non-retryable NDJSON error before creating state for invalid uploads", async () => {
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    const request = await importRequest(audioFile("wrong.wav", "audio/mpeg"));
    const response = await withRuntime(runtime, () => importRecording(request));

    expect(response.status).toBe(400);
    expect(await lines(response)).toEqual([
      {
        type: "error",
        error: expect.objectContaining({ retryable: false }),
      },
    ]);
    expect(runtime.repositories.sessions.list()).toEqual([]);
  });

  it("keeps browser evidence MIME types out of the file-import contract", async () => {
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    const request = await importRequest(audioFile("browser.webm", "audio/webm"));
    const response = await withRuntime(runtime, () => importRecording(request));

    expect(response.status).toBe(400);
    expect(await lines(response)).toEqual([
      { type: "error", error: expect.objectContaining({ retryable: false }) },
    ]);
    expect(runtime.repositories.sessions.list()).toEqual([]);
  });

  it("rejects a parsed WAV duration over ten minutes before durable state", async () => {
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    const request = await importRequest(wavWithDeclaredDuration(601));
    const response = await withRuntime(runtime, () => importRecording(request));

    expect(response.status).toBe(400);
    expect(await lines(response)).toEqual([
      {
        type: "error",
        error: expect.objectContaining({
          message: expect.stringMatching(/10 minutes/),
          retryable: false,
        }),
      },
    ]);
    expect(runtime.repositories.sessions.list()).toEqual([]);
  });

  it("imports replay fixtures without touching the network", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const scenario = goldenScenarios.enterpriseBudgetChange;
    const runtime = await testRuntime({
      stt: new ReplaySttProvider(scenario.transcriptEvents),
      analyzer: new ReplayOpportunityAnalyzer(scenario.analysisBySegmentId),
      ids: ["session-import-1", ...scenario.generatedIds],
    });

    const request = await importRequest(audioFile());
    const response = await withRuntime(runtime, () => importRecording(request));
    const events = await lines(response);
    expect(events.at(-1)).toMatchObject({ type: "complete" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("creates an allowlisted replay with trusted roles and a final opportunity in one import", async () => {
    vi.stubEnv("AI_MODE", "replay");
    vi.stubEnv("REPLAY_SCENARIO", "enterprise_budget_change");
    const scenario = goldenScenarios.enterpriseBudgetChange;
    const runtime = await testRuntime({
      stt: new ReplaySttProvider(scenario.transcriptEvents),
      analyzer: new ReplayOpportunityAnalyzer(scenario.analysisBySegmentId),
      ids: ["session-replay", ...scenario.generatedIds],
    });

    const request = await importRequest(wavWithDeclaredDuration(9), {
      replayScenario: "enterprise_budget_change",
    });
    const response = await withRuntime(runtime, () => importRecording(request));
    const events = await lines(response);

    expect(response.status).toBe(200);
    expect(events.at(-1)).toMatchObject({
      type: "complete",
      session: {
        sessionId: "session-replay",
        sourceType: "replay",
        speakerMap: { customer: "customer" },
        transcript: [
          expect.objectContaining({ speaker: "customer", role: "customer" }),
          expect.objectContaining({ speaker: "customer", role: "customer" }),
          expect.objectContaining({ speaker: "customer", role: "customer" }),
        ],
        opportunities: [expect.objectContaining({
          id: "enterprise-budget-opportunity",
          fields: expect.objectContaining({ nextActions: ["安排产品演示"] }),
        })],
      },
    });
  });

  it("runs a selected frozen replay independently of the default configured scenario", async () => {
    vi.stubEnv("AI_MODE", "replay");
    vi.stubEnv("REPLAY_SCENARIO", "enterprise_budget_change");
    const defaultProviders = createProviders({
      aiMode: "replay",
      replayScenario: goldenScenarios.enterpriseBudgetChange,
    });
    const equipment = goldenScenarios.equipmentProcurement;
    const runtime = await testRuntime({
      stt: defaultProviders.stt,
      analyzer: defaultProviders.analyzer,
      ids: ["session-equipment", ...equipment.generatedIds],
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const request = await importRequest(wavWithDeclaredDuration(9), {
      replayScenario: "equipment_procurement",
    });
    const response = await withRuntime(runtime, () => importRecording(request));
    const events = await lines(response);

    expect(response.status).toBe(200);
    expect(events.at(-1)).toMatchObject({
      type: "complete",
      session: {
        sessionId: "session-equipment",
        sourceType: "replay",
        speakerMap: { buyer: "customer" },
        opportunities: [expect.objectContaining({
          fields: expect.objectContaining({ title: "边缘服务器采购" }),
        })],
      },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps a non-default replay compatible through public PATCH and reconcile routes", async () => {
    vi.stubEnv("AI_MODE", "replay");
    vi.stubEnv("REPLAY_SCENARIO", "enterprise_budget_change");
    const defaultProviders = createProviders({
      aiMode: "replay",
      replayScenario: goldenScenarios.enterpriseBudgetChange,
      replayAnalyzerScenarios: Object.values(REPLAY_CATALOG),
    });
    const equipment = goldenScenarios.equipmentProcurement;
    const runtime = await testRuntime({
      stt: defaultProviders.stt,
      analyzer: defaultProviders.analyzer,
      ids: ["session-equipment-patch", ...equipment.generatedIds],
    });

    const request = await importRequest(wavWithDeclaredDuration(9), {
      replayScenario: "equipment_procurement",
    });
    const importResponse = await withRuntime(runtime, () => importRecording(request));
    expect(importResponse.status).toBe(200);
    expect((await lines(importResponse)).at(-1)).toMatchObject({ type: "complete" });

    const patchResponse = await withRuntime(runtime, () => updateSession(
      new Request("http://test/api/sessions/session-equipment-patch", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "equipment_procurement",
          domainMode: "manual",
        }),
      }),
      params("session-equipment-patch"),
    ));
    expect(patchResponse.status).toBe(200);

    const reconcileResponse = await withRuntime(runtime, () => reconcileSession(
      new Request("http://test/api/sessions/session-equipment-patch/reconcile", {
        method: "POST",
      }),
      params("session-equipment-patch"),
    ));
    expect(reconcileResponse.status).toBe(200);
    expect(await reconcileResponse.json()).toMatchObject({
      opportunities: [expect.objectContaining({
        fields: expect.objectContaining({ title: "边缘服务器采购" }),
      })],
    });
  });

  it("finishes a full replay import when runtime opportunity ids are not fixture ids", async () => {
    vi.stubEnv("AI_MODE", "replay");
    vi.stubEnv("REPLAY_SCENARIO", "enterprise_budget_change");
    const scenario = goldenScenarios.enterpriseBudgetChange;
    const providers = createProviders({
      aiMode: "replay",
      replayScenario: scenario,
    });
    const runtime = await testRuntime({
      stt: providers.stt,
      analyzer: providers.analyzer,
      ids: [],
    });

    const request = await importRequest(wavWithDeclaredDuration(9), {
      replayScenario: "enterprise_budget_change",
    });
    const response = await withRuntime(runtime, () => importRecording(request));
    const events = await lines(response);

    expect(response.status).toBe(200);
    expect(events.at(-1)).toMatchObject({
      type: "complete",
      session: {
        sourceType: "replay",
        status: "ended",
        transcript: [
          expect.objectContaining({ analysisStatus: "completed" }),
          expect.objectContaining({ analysisStatus: "completed" }),
          expect.objectContaining({ analysisStatus: "completed" }),
        ],
        opportunities: [
          expect.objectContaining({
            fields: expect.objectContaining({
              budget: expect.objectContaining({ raw: "50 万", amountMin: 500_000 }),
            }),
          }),
        ],
        events: expect.arrayContaining([
          expect.objectContaining({ type: "opportunity_created" }),
          expect.objectContaining({
            type: "field_updated",
            field: "budget",
            oldValue: expect.objectContaining({ amountMin: 300_000 }),
            newValue: expect.objectContaining({ amountMin: 500_000 }),
          }),
          expect.objectContaining({
            type: "field_updated",
            field: "nextActions",
            oldValue: null,
            newValue: ["安排产品演示"],
          }),
        ]),
      },
    });
    const complete = events.at(-1) as {
      session: { opportunities: Array<{ id: string }> };
    };
    expect(complete.session.opportunities).toHaveLength(1);
    expect(complete.session.opportunities[0]?.id).not.toBe(
      "enterprise-budget-opportunity",
    );

    const library = await withRuntime(runtime, () => listOpportunities());
    expect(library.status).toBe(200);
    expect(await library.json()).toEqual([
      expect.objectContaining({
        id: complete.session.opportunities[0]?.id,
        source: expect.objectContaining({ sourceType: "replay" }),
        fields: expect.objectContaining({
          budget: expect.objectContaining({ raw: "50 万", amountMin: 500_000 }),
        }),
        history: expect.arrayContaining([
          expect.objectContaining({ type: "opportunity_created" }),
          expect.objectContaining({ type: "field_updated", field: "budget" }),
        ]),
      }),
    ]);
  });

  it("rejects replay trust markers outside replay mode before durable state", async () => {
    vi.stubEnv("AI_MODE", "live");
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    const request = await importRequest(wavWithDeclaredDuration(9), {
      replayScenario: "enterprise_budget_change",
    });

    const response = await withRuntime(runtime, () => importRecording(request));

    expect(response.status).toBe(400);
    expect(await lines(response)).toEqual([
      {
        type: "error",
        error: expect.objectContaining({ code: "validation_error", retryable: false }),
      },
    ]);
    expect(runtime.repositories.sessions.list()).toEqual([]);
  });

  it("rejects an ordinary recording in replay mode before durable state", async () => {
    vi.stubEnv("AI_MODE", "replay");
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    const request = await importRequest(wavWithDeclaredDuration(9));

    const response = await withRuntime(runtime, () => importRecording(request));

    expect(response.status).toBe(400);
    expect(await lines(response)).toEqual([
      {
        type: "error",
        error: expect.objectContaining({
          code: "validation_error",
          message: expect.stringMatching(/回放模式.*普通录音/),
          retryable: false,
        }),
      },
    ]);
    expect(runtime.repositories.sessions.list()).toEqual([]);
  });

  it("namespaces replay segment ids so the same fixture can be imported twice", async () => {
    const scenario = goldenScenarios.enterpriseBudgetChange;
    const runtime = await testRuntime({
      stt: new ReplaySttProvider(scenario.transcriptEvents),
      analyzer: new ReplayOpportunityAnalyzer(scenario.analysisBySegmentId),
      ids: ["session-one", "session-two"],
    });

    for (const expectedSessionId of ["session-one", "session-two"]) {
      const request = await importRequest(audioFile());
      const response = await withRuntime(runtime, () => importRecording(request));
      expect((await lines(response)).at(-1)).toMatchObject({ type: "complete" });
      expect(runtime.repositories.segments.listBySession(expectedSessionId)).toHaveLength(3);
    }
    const firstIds = runtime.repositories.segments
      .listBySession("session-one")
      .map(({ id }) => id);
    const secondIds = runtime.repositories.segments
      .listBySession("session-two")
      .map(({ id }) => id);
    expect(new Set([...firstIds, ...secondIds]).size).toBe(6);
  });

  it("persists a final before yielding it and safely disconnects when the consumer cancels", async () => {
    const analyze = vi.fn(async () => ({
      detectedDomain: "general" as const,
      rollingSummary: "",
      suggestions: [],
    }));
    const upstreamReturned = vi.fn();
    const runtime = await testRuntime({
      stt: new FixtureStt(
        [{ type: "final", segment: finalSegment() }],
        undefined,
        upstreamReturned,
      ),
      analyzer: { analyze },
    });
    const request = await importRequest(audioFile());
    const response = await withRuntime(runtime, () => importRecording(request));
    const reader = response.body!.getReader();
    const sessionLine = await reader.read();
    expect(JSON.parse(new TextDecoder().decode(sessionLine.value))).toMatchObject({
      type: "session",
    });
    const finalLine = await reader.read();
    expect(JSON.parse(new TextDecoder().decode(finalLine.value))).toMatchObject({
      type: "final",
    });
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(runtime.repositories.segments.listBySession("session-import-1")).toEqual([
      expect.objectContaining({ analysisStatus: "pending", role: "unknown" }),
    ]);
    expect(runtime.repositories.sessions.get("session-import-1")).toMatchObject({
      status: "disconnected",
      endedAt: now,
    });
    expect(analyze).not.toHaveBeenCalled();
    expect(upstreamReturned).toHaveBeenCalledTimes(1);
  });
});

describe.sequential("session audio route", () => {
  it("accepts webm only for realtime evidence tracks", async () => {
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    for (const [id, sourceType] of [
      ["realtime-evidence", "realtime"],
      ["upload-evidence", "upload"],
    ] as const) {
      runtime.repositories.sessions.create({
        id,
        sourceType,
        title: sourceType,
        domain: "general",
        domainMode: "auto",
        status: "active",
        speakerMap: {},
        rollingSummary: "",
        reconciliationRequired: false,
        audioPath: null,
        createdAt: now,
        endedAt: null,
      });
    }

    const realtime = await withRuntime(runtime, () =>
      putAudio(
        new Request("http://test/api/sessions/realtime-evidence/audio", {
          method: "PUT",
          headers: { "content-type": "audio/webm;codecs=opus" },
          body: new Uint8Array([1, 2, 3]),
        }),
        params("realtime-evidence"),
      ),
    );
    expect(realtime.status).toBe(200);
    expect(await realtime.json()).toMatchObject({
      audioPath: "data/audio/realtime-evidence.webm",
      mimeType: "audio/webm",
    });

    const upload = await withRuntime(runtime, () =>
      putAudio(
        new Request("http://test/api/sessions/upload-evidence/audio", {
          method: "PUT",
          headers: { "content-type": "audio/webm" },
          body: new Uint8Array([1, 2, 3]),
        }),
        params("upload-evidence"),
      ),
    );
    expect(upload.status).toBe(400);
    expect(runtime.repositories.sessions.get("upload-evidence")?.audioPath).toBeNull();
  });

  it("accepts validated PUT bytes and serves exact 200/206/416 responses", async () => {
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    runtime.repositories.sessions.create({
      id: "session-import-1",
      sourceType: "realtime",
      title: "Realtime",
      domain: "general",
      domainMode: "auto",
      status: "active",
      speakerMap: {},
      rollingSummary: "",
      reconciliationRequired: false,
      audioPath: null,
      createdAt: now,
      endedAt: null,
    });

    const put = await withRuntime(runtime, () =>
      putAudio(
        new Request("http://test/api/sessions/session-import-1/audio", {
          method: "PUT",
          headers: { "content-type": "audio/wav" },
          body: new Uint8Array([0, 1, 2, 3, 4]),
        }),
        params("session-import-1"),
      ),
    );
    expect(put.status).toBe(200);

    const full = await withRuntime(runtime, () =>
      getAudio(
        new Request("http://test/api/sessions/session-import-1/audio"),
        params("session-import-1"),
      ),
    );
    expect(full.status).toBe(200);
    expect(full.headers.get("content-length")).toBe("5");

    const partial = await withRuntime(runtime, () =>
      getAudio(
        new Request("http://test/api/sessions/session-import-1/audio", {
          headers: { range: "bytes=1-3" },
        }),
        params("session-import-1"),
      ),
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe("bytes 1-3/5");
    expect(Array.from(new Uint8Array(await partial.arrayBuffer()))).toEqual([1, 2, 3]);

    const invalid = await withRuntime(runtime, () =>
      getAudio(
        new Request("http://test/api/sessions/session-import-1/audio", {
          headers: { range: "bytes=99-100" },
        }),
        params("session-import-1"),
      ),
    );
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get("content-range")).toBe("bytes */5");
  });

  it("rejects a PUT WAV whose parsed duration exceeds ten minutes", async () => {
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    runtime.repositories.sessions.create({
      id: "session-import-1",
      sourceType: "realtime",
      title: "Realtime",
      domain: "general",
      domainMode: "auto",
      status: "active",
      speakerMap: {},
      rollingSummary: "",
      reconciliationRequired: false,
      audioPath: null,
      createdAt: now,
      endedAt: null,
    });
    const wav = wavWithDeclaredDuration(601);
    const response = await withRuntime(runtime, async () =>
      putAudio(
        new Request("http://test/api/sessions/session-import-1/audio", {
          method: "PUT",
          headers: { "content-type": "audio/wav" },
          body: new Uint8Array(await wav.arrayBuffer()),
        }),
        params("session-import-1"),
      ),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: expect.objectContaining({
        code: "validation_error",
        message: expect.stringMatching(/10 minutes/),
        retryable: false,
      }),
    });
    expect(runtime.repositories.sessions.get("session-import-1")?.audioPath).toBeNull();
  });

  it("rejects traversal ids and unsupported PUT MIME before storage", async () => {
    const runtime = await testRuntime({ stt: new FixtureStt([]) });
    const unsupported = await withRuntime(runtime, () =>
      putAudio(
        new Request("http://test/api/sessions/missing/audio", {
          method: "PUT",
          headers: { "content-type": "text/plain" },
          body: "bad",
        }),
        params("../missing"),
      ),
    );
    expect([400, 404]).toContain(unsupported.status);
  });
});
