import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { Opportunity, TranscriptSegment } from "@/lib/domain/types";
import { createRepositories } from "@/server/db/repositories";
import type { OpportunityAnalyzer } from "@/server/providers/analyzer/types";
import {
  createRuntime,
  withRuntime,
} from "@/server/services/runtime";
import { createTestDatabase } from "@/test/support/test-database";

import { DELETE as deleteOpportunity, PATCH as patchOpportunity } from "../opportunities/[opportunityId]/route";
import { GET as listOpportunities } from "../opportunities/route";
import { GET as getSession, PATCH as patchSession } from "./[sessionId]/route";
import { POST as disconnectRealtimeSession } from "./[sessionId]/disconnect/route";
import { POST as finishRealtimeSession } from "./[sessionId]/finish/route";
import { POST as reconcileSession } from "./[sessionId]/reconcile/route";
import { POST as postSegment } from "./[sessionId]/segments/route";
import { POST as createSession } from "./route";

const now = "2026-07-13T10:00:00.000Z";

function request(path: string, method: string, body?: unknown): Request {
  return new Request(`http://test${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function segment(overrides: Partial<TranscriptSegment> = {}): TranscriptSegment {
  return {
    id: "segment-1",
    sessionId: "session-1",
    speaker: "speaker-1",
    role: "unknown",
    startMs: 0,
    endMs: 2_000,
    text: "我们预算 50 万，计划 10 月上线",
    isFinal: true,
    confidence: "high",
    ...overrides,
  };
}

function opportunity(id: string, title = "CRM 商机"): Opportunity {
  return {
    id,
    domain: "general",
    fields: {
      title,
      customerCompany: null,
      contactPerson: null,
      needSummary: null,
      productsServices: null,
      budget: null,
      purchaseTiming: null,
      stage: null,
      purchaseIntent: null,
      decisionMakers: null,
      nextActions: null,
      owner: null,
      enterpriseSoftware: null,
      equipmentProcurement: null,
    },
    fieldConfidence: {
      title: "high",
      customerCompany: null,
      contactPerson: null,
      needSummary: null,
      productsServices: null,
      budget: null,
      purchaseTiming: null,
      stage: null,
      purchaseIntent: null,
      decisionMakers: null,
      nextActions: null,
      owner: null,
      "enterpriseSoftware.deploymentMode": null,
      "enterpriseSoftware.userCount": null,
      "enterpriseSoftware.subscriptionTerm": null,
      "enterpriseSoftware.integrations": null,
      "enterpriseSoftware.migration": null,
      "enterpriseSoftware.pocRequirement": null,
      "equipmentProcurement.model": null,
      "equipmentProcurement.specification": null,
      "equipmentProcurement.quantity": null,
      "equipmentProcurement.delivery": null,
      "equipmentProcurement.installation": null,
      "equipmentProcurement.warranty": null,
    },
    fieldLocks: {},
    needsReviewFields: [],
    createdAt: now,
    updatedAt: now,
  };
}

function testRuntime(analyzer: OpportunityAnalyzer, ids: string[] = []) {
  return createRuntime({
    repositories: createRepositories(createTestDatabase()),
    analyzer,
    now: () => now,
    idFactory: () => ids.shift() ?? crypto.randomUUID(),
  });
}

async function inRuntime<T>(
  runtime: ReturnType<typeof testRuntime>,
  callback: () => Promise<T>,
): Promise<T> {
  return withRuntime(runtime, callback);
}

function params<Key extends string>(key: Key, value: string) {
  return { params: Promise.resolve({ [key]: value }) } as {
    params: Promise<Record<Key, string>>;
  };
}

describe.sequential("session and opportunity API routes", () => {
  it("creates and retrieves a session with strict defaults", async () => {
    const runtime = testRuntime({ analyze: vi.fn() }, ["session-1"]);

    await inRuntime(runtime, async () => {
      const created = await createSession(
        request("/api/sessions", "POST", { sourceType: "upload", title: "客户沟通" }),
      );
      expect(created.status).toBe(201);
      expect(await created.json()).toMatchObject({
        sessionId: "session-1",
        sourceType: "upload",
        title: "客户沟通",
        domain: "general",
        domainMode: "auto",
        status: "active",
        transcript: [],
        opportunities: [],
        events: [],
        suppressedEvidenceSegmentIds: [],
      });

      const fetched = await getSession(
        request("/api/sessions/session-1", "GET"),
        params("sessionId", "session-1"),
      );
      expect(fetched.status).toBe(200);
      expect(await fetched.json()).toMatchObject({ sessionId: "session-1" });
    });
  });

  it("initializes server-owned manual speaker labels for realtime sessions", async () => {
    const runtime = testRuntime({ analyze: vi.fn() }, ["session-live"]);
    await inRuntime(runtime, async () => {
      const created = await createSession(
        request("/api/sessions", "POST", { sourceType: "realtime", title: "现场沟通" }),
      );
      expect(created.status).toBe(201);
      expect(await created.json()).toMatchObject({
        sessionId: "session-live",
        speakerMap: {
          manual_sales: "sales",
          manual_customer: "customer",
        },
      });
    });
  });

  it("finishes a realtime session with server-owned reconciliation and endedAt", async () => {
    const analyze = vi.fn(async () => ({
      detectedDomain: "general" as const,
      rollingSummary: "已收口",
      suggestions: [],
    }));
    const runtime = testRuntime({ analyze }, ["session-live"]);
    runtime.repositories.sessions.create({
      id: "session-live", sourceType: "realtime", title: "现场沟通", domain: "general",
      domainMode: "auto", status: "active",
      speakerMap: { manual_customer: "customer", manual_sales: "sales" },
      rollingSummary: "", reconciliationRequired: false,
      audioPath: "data/audio/session-live.webm", createdAt: now, endedAt: null,
    });
    runtime.repositories.segments.insert(segment({
      id: "realtime:session-live:item-1",
      sessionId: "session-live",
      speaker: "manual_customer",
    }));

    await inRuntime(runtime, async () => {
      const response = await finishRealtimeSession(
        request("/api/sessions/session-live/finish", "POST"),
        params("sessionId", "session-live"),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        sessionId: "session-live",
        status: "ended",
        endedAt: now,
        reconciliationRequired: false,
        audioPath: "data/audio/session-live.webm",
      });
      expect(analyze).toHaveBeenCalledOnce();
    });
  });

  it("keeps a failed realtime finish terminal and returns a retryable pending projection", async () => {
    const runtime = testRuntime({
      analyze: vi.fn(async () => { throw new Error("provider down"); }),
    }, ["session-live"]);
    runtime.repositories.sessions.create({
      id: "session-live", sourceType: "realtime", title: "现场沟通", domain: "general",
      domainMode: "auto", status: "active",
      speakerMap: { manual_customer: "customer", manual_sales: "sales" },
      rollingSummary: "", reconciliationRequired: false,
      audioPath: null, createdAt: now, endedAt: null,
    });
    runtime.repositories.segments.insert(segment({
      id: "realtime:session-live:item-1",
      sessionId: "session-live",
      speaker: "manual_customer",
    }));

    await inRuntime(runtime, async () => {
      const response = await finishRealtimeSession(
        request("/api/sessions/session-live/finish", "POST"),
        params("sessionId", "session-live"),
      );

      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: expect.objectContaining({
          code: "reconciliation_pending",
          message: expect.stringMatching(/会话已结束.*待重试/),
          retryable: true,
        }),
        session: expect.objectContaining({
          sessionId: "session-live",
          status: "ended",
          endedAt: now,
          reconciliationRequired: true,
          transcript: [expect.objectContaining({ text: expect.stringContaining("预算 50 万") })],
        }),
      });
      expect(runtime.repositories.sessions.get("session-live")).toMatchObject({
        status: "ended",
        endedAt: now,
        reconciliationRequired: true,
      });
    });
  });

  it.each(["disconnected", "failed"] as const)(
    "persists realtime transport %s as terminal without deleting completed data",
    async (status) => {
      const runtime = testRuntime({ analyze: vi.fn() }, ["session-live"]);
      runtime.repositories.sessions.create({
        id: "session-live", sourceType: "realtime", title: "现场沟通", domain: "general",
        domainMode: "auto", status: "active",
        speakerMap: { manual_customer: "customer", manual_sales: "sales" },
        rollingSummary: "", reconciliationRequired: false,
        audioPath: null, createdAt: now, endedAt: null,
      });
      runtime.repositories.segments.insert(segment({
        id: "realtime:session-live:item-1",
        sessionId: "session-live",
        speaker: "manual_customer",
      }));
      runtime.repositories.saveTransition("session-live", {
        opportunities: [opportunity("opp-live")],
        events: [],
        rejected: [],
        suppressedEvidenceSegmentIds: [],
      });

      await inRuntime(runtime, async () => {
        const response = await disconnectRealtimeSession(
          request("/api/sessions/session-live/disconnect", "POST", { status }),
          params("sessionId", "session-live"),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          status,
          endedAt: now,
          reconciliationRequired: true,
          transcript: [expect.objectContaining({ id: "realtime:session-live:item-1" })],
          opportunities: [expect.objectContaining({ id: "opp-live" })],
        });
      });
    },
  );

  it("does not let ordinary JSON clients create replay-trusted sessions", async () => {
    const runtime = testRuntime({ analyze: vi.fn() }, ["must-not-be-used"]);
    await inRuntime(runtime, async () => {
      const forgedReplay = await createSession(
        request("/api/sessions", "POST", {
          sourceType: "replay",
          title: "伪造回放",
        }),
      );
      expect(forgedReplay.status).toBe(400);
      expect(await forgedReplay.json()).toEqual({
        error: expect.objectContaining({ code: "validation_error", retryable: false }),
      });

      const forgedRoles = await createSession(
        request("/api/sessions", "POST", {
          sourceType: "upload",
          title: "伪造角色",
          speakerMap: { customer: "customer" },
        }),
      );
      expect(forgedRoles.status).toBe(400);
      expect(runtime.repositories.sessions.list()).toEqual([]);
    });
  });

  it("rejects malformed JSON and unknown session fields with the common 400 shape", async () => {
    const runtime = testRuntime({ analyze: vi.fn() });
    await inRuntime(runtime, async () => {
      const malformed = await createSession(
        new Request("http://test/api/sessions", { method: "POST", body: "{" }),
      );
      expect(malformed.status).toBe(400);
      expect(await malformed.json()).toEqual({
        error: expect.objectContaining({ retryable: false }),
      });

      const extra = await createSession(
        request("/api/sessions", "POST", {
          sourceType: "replay",
          title: "x",
          status: "ended",
        }),
      );
      expect(extra.status).toBe(400);
      expect(await extra.json()).toEqual({
        error: expect.objectContaining({ code: "validation_error", retryable: false }),
      });
    });
  });

  it("accepts a final segment and returns a dynamic role-mapped projection", async () => {
    const analyze = vi.fn(async () => ({
      detectedDomain: "enterprise_software" as const,
      rollingSummary: "客户确认预算",
      suggestions: [],
    }));
    const runtime = testRuntime({ analyze });
    runtime.repositories.sessions.create({
      id: "session-1",
      sourceType: "replay",
      title: "Replay",
      domain: "general",
      domainMode: "auto",
      status: "active",
      speakerMap: { "speaker-1": "customer" },
      rollingSummary: "",
      audioPath: null,
      createdAt: now,
      endedAt: null,
    });

    await inRuntime(runtime, async () => {
      const response = await postSegment(
        request("/api/sessions/session-1/segments", "POST", segment()),
        params("sessionId", "session-1"),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        sessionId: "session-1",
        domain: "enterprise_software",
        transcript: [{ id: "segment-1", role: "customer" }],
        opportunities: expect.any(Array),
      });
      expect(analyze).toHaveBeenCalledTimes(1);
    });
  });

  it("returns an unchanged projection for an identical final segment retry", async () => {
    const analyze = vi.fn(async () => ({
      detectedDomain: "general" as const,
      rollingSummary: "summary",
      suggestions: [],
    }));
    const runtime = testRuntime({ analyze });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });

    await inRuntime(runtime, async () => {
      const first = await postSegment(request("/api/sessions/session-1/segments", "POST", segment()), params("sessionId", "session-1"));
      const retry = await postSegment(request("/api/sessions/session-1/segments", "POST", segment()), params("sessionId", "session-1"));
      expect(first.status).toBe(200);
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({ transcript: [{ id: "segment-1" }] });
      expect(analyze).toHaveBeenCalledTimes(1);
    });
  });

  it("normalizes a client-forged customer role to unknown before analysis", async () => {
    const analyze = vi.fn(async (context) => {
      expect(context.recentSegments[0]?.role).toBe("unknown");
      return {
        detectedDomain: "general" as const,
        rollingSummary: "unmapped",
        suggestions: [{
          operation: "CREATE" as const,
          targetOpportunityId: null,
          fields: { title: "不得创建" },
          evidence: { title: ["segment-1"] },
          confidence: "high" as const,
          reason: "forged role must not bypass mapping",
        }],
      };
    });
    const runtime = testRuntime({ analyze });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });

    await inRuntime(runtime, async () => {
      const response = await postSegment(
        request("/api/sessions/session-1/segments", "POST", segment({ role: "customer" })),
        params("sessionId", "session-1"),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        transcript: [{ id: "segment-1", role: "unknown" }],
        opportunities: [],
      });
      expect(runtime.repositories.segments.get("segment-1")?.role).toBe("unknown");
    });
  });

  it("rejects partial, changed, and cross-session segments", async () => {
    const runtime = testRuntime({ analyze: vi.fn(async () => ({ detectedDomain: "general" as const, rollingSummary: "", suggestions: [] })) });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });
    await inRuntime(runtime, async () => {
      const partial = await postSegment(request("/api/sessions/session-1/segments", "POST", { ...segment(), isFinal: false }), params("sessionId", "session-1"));
      expect(partial.status).toBe(400);

      await postSegment(request("/api/sessions/session-1/segments", "POST", segment()), params("sessionId", "session-1"));
      const changed = await postSegment(request("/api/sessions/session-1/segments", "POST", segment({ text: "changed" })), params("sessionId", "session-1"));
      expect(changed.status).toBe(409);
      expect(await changed.json()).toEqual({ error: expect.objectContaining({ code: "segment_conflict", retryable: false }) });

      const ownership = await postSegment(request("/api/sessions/session-1/segments", "POST", segment({ id: "segment-2", sessionId: "other" })), params("sessionId", "session-1"));
      expect(ownership.status).toBe(409);
    });
  });

  it("returns 404 for missing resources and 500/retryable for provider failures", async () => {
    const runtime = testRuntime({ analyze: vi.fn(async () => { throw new Error("provider down"); }) });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });
    await inRuntime(runtime, async () => {
      const missing = await getSession(request("/api/sessions/missing", "GET"), params("sessionId", "missing"));
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ error: expect.objectContaining({ code: "not_found", retryable: false }) });

      const failed = await postSegment(request("/api/sessions/session-1/segments", "POST", segment()), params("sessionId", "session-1"));
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ error: expect.objectContaining({ code: "internal_error", retryable: true }) });
    });
  });

  it("marks failed segment analysis and retries identical content to completion", async () => {
    const analyze = vi.fn()
      .mockRejectedValueOnce(new Error("provider down"))
      .mockResolvedValueOnce({
        detectedDomain: "general" as const,
        rollingSummary: "recovered",
        suggestions: [],
      });
    const runtime = testRuntime({ analyze });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });

    await inRuntime(runtime, async () => {
      const first = await postSegment(request("/api/sessions/session-1/segments", "POST", segment()), params("sessionId", "session-1"));
      expect(first.status).toBe(500);
      expect(runtime.repositories.segments.get("segment-1")).toMatchObject({ analysisStatus: "failed" });

      const retry = await postSegment(request("/api/sessions/session-1/segments", "POST", segment()), params("sessionId", "session-1"));
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({ transcript: [{ id: "segment-1", analysisStatus: "completed" }] });
      expect(analyze).toHaveBeenCalledTimes(2);
    });
  });

  it("converges concurrent identical segments and conflicts concurrent changed content", async () => {
    let releaseAnalysis!: () => void;
    const analysisGate = new Promise<void>((resolve) => { releaseAnalysis = resolve; });
    const analyze = vi.fn(async () => {
      await analysisGate;
      return { detectedDomain: "general" as const, rollingSummary: "done", suggestions: [] };
    });
    const runtime = testRuntime({ analyze });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });

    await inRuntime(runtime, async () => {
      const first = postSegment(request("/api/sessions/session-1/segments", "POST", segment()), params("sessionId", "session-1"));
      await vi.waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
      const identical = postSegment(request("/api/sessions/session-1/segments", "POST", segment()), params("sessionId", "session-1"));
      const changed = await postSegment(request("/api/sessions/session-1/segments", "POST", segment({ text: "different" })), params("sessionId", "session-1"));
      expect(changed.status).toBe(409);

      releaseAnalysis();
      const responses = await Promise.all([first, identical]);
      expect(responses.map(({ status }) => status)).toEqual([200, 200]);
      for (const response of responses) {
        expect(await response.json()).toMatchObject({
          transcript: [{ id: "segment-1", analysisStatus: "completed" }],
        });
      }
      expect(analyze).toHaveBeenCalledTimes(1);
    });
  });

  it("serializes a manual domain update behind an in-flight segment analysis", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const contexts: Parameters<OpportunityAnalyzer["analyze"]>[0][] = [];
    const analyze = vi.fn(async (context: Parameters<OpportunityAnalyzer["analyze"]>[0]) => {
      contexts.push(context);
      if (contexts.length === 1) await firstGate;
      return {
        detectedDomain: "enterprise_software" as const,
        rollingSummary: contexts.length === 1 ? "first" : "reconciled",
        suggestions: [],
      };
    });
    const runtime = testRuntime({ analyze });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: { "speaker-1": "customer" },
      rollingSummary: "", audioPath: null, createdAt: now, endedAt: null,
    });

    await inRuntime(runtime, async () => {
      const segmentResponse = postSegment(
        request("/api/sessions/session-1/segments", "POST", segment()),
        params("sessionId", "session-1"),
      );
      await vi.waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
      const patchResponse = patchSession(
        request("/api/sessions/session-1", "PATCH", {
          domain: "equipment_procurement",
          domainMode: "manual",
        }),
        params("sessionId", "session-1"),
      );

      for (let index = 0; index < 10; index += 1) await Promise.resolve();
      const domainWhileAnalysisBlocked = runtime.repositories.sessions.get("session-1")?.domain;
      releaseFirst();
      const [segmentResult, patchResult] = await Promise.all([
        segmentResponse,
        patchResponse,
      ]);

      expect(segmentResult.status).toBe(200);
      expect(patchResult.status).toBe(200);
      expect(domainWhileAnalysisBlocked).toBe("general");
      expect(await patchResult.json()).toMatchObject({
        domain: "equipment_procurement",
        domainMode: "manual",
      });
      expect(contexts).toHaveLength(2);
      expect(contexts[1]).toMatchObject({
        domainMode: "manual",
        domainPack: { id: "equipment_procurement" },
        rollingSummary: "first",
      });
    });
  });

  it("reconciles after speaker or effective domain changes and supports explicit reconcile", async () => {
    const analyze = vi.fn(async () => ({ detectedDomain: "general" as const, rollingSummary: "done", suggestions: [] }));
    const runtime = testRuntime({ analyze });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });
    runtime.repositories.segments.insert(segment());

    await inRuntime(runtime, async () => {
      const mapped = await patchSession(request("/api/sessions/session-1", "PATCH", { speakerMap: { "speaker-1": "customer" } }), params("sessionId", "session-1"));
      expect(mapped.status).toBe(200);
      expect((await mapped.json()).transcript[0].role).toBe("customer");

      const domain = await patchSession(request("/api/sessions/session-1", "PATCH", { domain: "enterprise_software", domainMode: "manual" }), params("sessionId", "session-1"));
      expect(domain.status).toBe(200);

      const domainMode = await patchSession(request("/api/sessions/session-1", "PATCH", { domainMode: "auto" }), params("sessionId", "session-1"));
      expect(domainMode.status).toBe(200);

      const explicit = await reconcileSession(request("/api/sessions/session-1/reconcile", "POST"), params("sessionId", "session-1"));
      expect(explicit.status).toBe(200);
      expect(analyze).toHaveBeenCalledTimes(4);
    });
  });

  it("keeps reconciliation required after failure and identical PATCH retries it", async () => {
    const analyze = vi.fn()
      .mockRejectedValueOnce(new Error("provider down"))
      .mockResolvedValueOnce({ detectedDomain: "general" as const, rollingSummary: "recovered", suggestions: [] });
    const runtime = testRuntime({ analyze });
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });
    runtime.repositories.segments.insert(segment());

    await inRuntime(runtime, async () => {
      const body = { speakerMap: { "speaker-1": "customer" as const } };
      const first = await patchSession(request("/api/sessions/session-1", "PATCH", body), params("sessionId", "session-1"));
      expect(first.status).toBe(503);
      expect(await first.json()).toMatchObject({
        error: {
          code: "reconciliation_pending",
          message: "配置已保存，商机收口待重试",
          retryable: true,
        },
        session: {
          speakerMap: { "speaker-1": "customer" },
          reconciliationRequired: true,
          transcript: [{ role: "customer" }],
        },
      });
      expect(runtime.repositories.sessions.get("session-1")).toMatchObject({ reconciliationRequired: true });

      const retry = await patchSession(request("/api/sessions/session-1", "PATCH", body), params("sessionId", "session-1"));
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({ reconciliationRequired: false });
      expect(analyze).toHaveBeenCalledTimes(2);
    });
  });

  it("strictly patches canonical opportunity fields, locks changes, and lists projections", async () => {
    const runtime = testRuntime({ analyze: vi.fn() }, ["manual-event-1", "lock-event-1"]);
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });
    runtime.repositories.saveTransition("session-1", {
      opportunities: [opportunity("opp-1")],
      events: [{ id: "create-1", opportunityId: "opp-1", type: "opportunity_created", evidenceSegmentIds: ["segment-1"], actor: "ai", confidence: "high", timestamp: now }],
      rejected: [], suppressedEvidenceSegmentIds: [],
    });

    await inRuntime(runtime, async () => {
      const patched = await patchOpportunity(request("/api/opportunities/opp-1", "PATCH", { title: "人工标题", enterpriseSoftware: { userCount: 100 } }), params("opportunityId", "opp-1"));
      expect(patched.status).toBe(200);
      expect(await patched.json()).toMatchObject({ fields: { title: "人工标题", enterpriseSoftware: { userCount: 100 } }, fieldLocks: { title: true, "enterpriseSoftware.userCount": true } });

      const protectedField = await patchOpportunity(request("/api/opportunities/opp-1", "PATCH", { fieldLocks: {} }), params("opportunityId", "opp-1"));
      expect(protectedField.status).toBe(400);

      for (const emptyExtension of [{ enterpriseSoftware: {} }, { equipmentProcurement: {} }]) {
        const empty = await patchOpportunity(request("/api/opportunities/opp-1", "PATCH", emptyExtension), params("opportunityId", "opp-1"));
        expect(empty.status).toBe(400);
      }

      const listed = await listOpportunities();
      expect(listed.status).toBe(200);
      expect(await listed.json()).toEqual([expect.objectContaining({ id: "opp-1", sessionId: "session-1", possibleDuplicate: false })]);
    });
  });

  it("only deletes AI-created opportunities and persists suppression evidence", async () => {
    const runtime = testRuntime({ analyze: vi.fn() }, ["undo-event"]);
    runtime.repositories.sessions.create({
      id: "session-1", sourceType: "replay", title: "Replay", domain: "general",
      domainMode: "auto", status: "active", speakerMap: {}, rollingSummary: "",
      audioPath: null, createdAt: now, endedAt: null,
    });
    runtime.repositories.saveTransition("session-1", {
      opportunities: [opportunity("ai-opp"), opportunity("manual-opp")],
      events: [{ id: "create-ai", opportunityId: "ai-opp", type: "opportunity_created", evidenceSegmentIds: ["segment-1"], actor: "ai", confidence: "high", timestamp: now }],
      rejected: [], suppressedEvidenceSegmentIds: [],
    });

    await inRuntime(runtime, async () => {
      const rejected = await deleteOpportunity(request("/api/opportunities/manual-opp", "DELETE"), params("opportunityId", "manual-opp"));
      expect(rejected.status).toBe(409);

      const deleted = await deleteOpportunity(request("/api/opportunities/ai-opp", "DELETE"), params("opportunityId", "ai-opp"));
      expect(deleted.status).toBe(200);
      expect(await deleted.json()).toMatchObject({ deleted: true, opportunityId: "ai-opp" });
      expect(runtime.repositories.opportunities.get("ai-opp")).toBeNull();
      expect(runtime.repositories.suppressedEvidence.listBySession("session-1")).toEqual(["segment-1"]);
      expect(runtime.repositories.events.listByOpportunity("ai-opp")).toEqual(expect.arrayContaining([expect.objectContaining({ type: "ai_create_undone" })]));
    });
  });

  it("keeps production runtime composition independent of src/test", () => {
    const runtimeSource = readFileSync(path.join(process.cwd(), "src/server/services/runtime.ts"), "utf8");
    expect(runtimeSource).not.toMatch(/(?:@\/|src\/)test(?:\/|\b)/);
  });
});
