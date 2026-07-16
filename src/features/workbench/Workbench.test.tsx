import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Workbench, type WorkbenchProjection } from "./Workbench";

function budgetChangeProjection(
  overrides: Partial<WorkbenchProjection> = {},
): WorkbenchProjection {
  return {
    id: "session-1",
    sessionId: "session-1",
    sourceType: "upload",
    title: "华东客户需求沟通",
    domain: "enterprise_software",
    domainMode: "auto",
    status: "ended",
    speakerMap: { speaker_0: "sales", speaker_1: "customer" },
    rollingSummary: "客户计划升级 CRM。",
    reconciliationRequired: false,
    audioPath: "data/audio/session-1.wav",
    createdAt: "2026-07-13T01:00:00.000Z",
    endedAt: "2026-07-13T01:04:00.000Z",
    suppressedEvidenceSegmentIds: [],
    transcript: [
      {
        id: "segment-users",
        sessionId: "session-1",
        speaker: "speaker_1",
        role: "customer",
        startMs: 32_000,
        endMs: 38_000,
        text: "我们大约有 200 个用户，需要升级 CRM。",
        isFinal: true,
        confidence: "high",
        analysisStatus: "completed",
      },
      {
        id: "segment-budget",
        sessionId: "session-1",
        speaker: "speaker_1",
        role: "customer",
        startMs: 79_000,
        endMs: 86_000,
        text: "原预算按 30 万，现在调整到 50 万",
        isFinal: true,
        confidence: "low",
        analysisStatus: "completed",
      },
      {
        id: "segment-next",
        sessionId: "session-1",
        speaker: "speaker_1",
        role: "customer",
        startMs: 112_000,
        endMs: 120_000,
        text: "下周安排演示，把技术负责人也邀请上。",
        isFinal: true,
        confidence: "high",
        analysisStatus: "completed",
      },
    ],
    opportunities: [
      {
        id: "opportunity-1",
        domain: "enterprise_software",
        possibleDuplicate: false,
        fields: {
          title: "华东 CRM 升级项目",
          customerCompany: "示例科技",
          contactPerson: null,
          needSummary: "约 200 名用户需要升级 CRM。",
          productsServices: ["CRM"],
          budget: {
            raw: "50 万",
            amountMin: 500_000,
            amountMax: null,
            currency: "CNY",
          },
          purchaseTiming: "10 月",
          stage: "needs_confirmed",
          purchaseIntent: "high",
          decisionMakers: ["技术负责人"],
          nextActions: ["下周安排演示并邀请技术负责人"],
          owner: "演示销售",
          enterpriseSoftware: {
            deploymentMode: null,
            userCount: 200,
            subscriptionTerm: null,
            integrations: null,
            migration: null,
            pocRequirement: null,
          },
          equipmentProcurement: null,
        },
        fieldConfidence: {
          title: "high",
          customerCompany: "high",
          contactPerson: null,
          needSummary: "high",
          productsServices: "high",
          budget: "low",
          purchaseTiming: "high",
          stage: "high",
          purchaseIntent: "high",
          decisionMakers: "high",
          nextActions: "high",
          owner: "high",
          "enterpriseSoftware.deploymentMode": null,
          "enterpriseSoftware.userCount": "high",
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
        needsReviewFields: ["budget"],
        createdAt: "2026-07-13T01:01:00.000Z",
        updatedAt: "2026-07-13T01:03:00.000Z",
      },
    ],
    events: [
      {
        id: "event-created",
        type: "opportunity_created",
        opportunityId: "opportunity-1",
        evidenceSegmentIds: ["segment-users"],
        actor: "ai",
        confidence: "high",
        timestamp: "2026-07-13T01:01:00.000Z",
      },
      {
        id: "event-budget",
        type: "field_updated",
        field: "budget",
        opportunityId: "opportunity-1",
        evidenceSegmentIds: ["segment-budget"],
        actor: "ai",
        confidence: "low",
        oldValue: {
          raw: "30 万",
          amountMin: 300_000,
          amountMax: null,
          currency: "CNY",
        },
        newValue: {
          raw: "50 万",
          amountMin: 500_000,
          amountMax: null,
          currency: "CNY",
        },
        timestamp: "2026-07-13T01:03:00.000Z",
      },
    ],
    ...overrides,
  };
}

describe("Workbench", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("links an updated budget to its earliest transcript evidence", () => {
    render(<Workbench initialProjection={budgetChangeProjection()} />);

    const evidence = screen.getByRole("button", { name: /预算 50 万/ });
    evidence.focus();
    expect(evidence).toHaveFocus();
    fireEvent.click(evidence);

    expect(
      screen.getByText("原预算按 30 万，现在调整到 50 万"),
    ).toHaveAttribute("data-highlighted", "true");
    expect(screen.getByTestId("evidence-audio")).toHaveProperty("currentTime", 79);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
  });

  it("shows the accepted opportunity state, review and changed-field signals", () => {
    render(<Workbench initialProjection={budgetChangeProjection()} />);

    expect(screen.getByRole("heading", { name: "商机工作台 · 华东客户需求沟通" })).toBeVisible();
    expect(screen.getByText("华东 CRM 升级项目")).toBeVisible();
    expect(screen.getByText("示例科技")).toBeVisible();
    expect(screen.getByText("AI 新建")).toBeVisible();
    expect(screen.getByText("待核对")).toBeVisible();
    expect(screen.getByText("30 万 → 50 万")).toBeVisible();
    expect(screen.getByText("200 用户")).toBeVisible();
    expect(screen.getByText("下周安排演示并邀请技术负责人")).toBeVisible();
    expect(screen.getByRole("link", { name: "编辑" })).toHaveAttribute(
      "href",
      "/opportunities?opportunityId=opportunity-1&action=edit",
    );
    expect(screen.getByRole("link", { name: "合并" })).toHaveAttribute(
      "href",
      "/opportunities?opportunityId=opportunity-1&action=merge",
    );
  });

  it("navigates creation fields only to their explicit per-field evidence", () => {
    const projection = budgetChangeProjection({
      transcript: [
        ...budgetChangeProjection().transcript,
        {
          id: "segment-title",
          sessionId: "session-1",
          speaker: "speaker_1",
          role: "customer",
          startMs: 10_000,
          endMs: 15_000,
          text: "这是华东 CRM 升级项目。",
          isFinal: true,
          confidence: "high",
          analysisStatus: "completed",
        },
        {
          id: "segment-customer",
          sessionId: "session-1",
          speaker: "speaker_1",
          role: "customer",
          startMs: 20_000,
          endMs: 25_000,
          text: "客户是示例科技。",
          isFinal: true,
          confidence: "high",
          analysisStatus: "completed",
        },
      ],
      events: [{
        id: "event-created",
        type: "opportunity_created",
        opportunityId: "opportunity-1",
        evidenceSegmentIds: ["segment-title", "segment-customer", "segment-budget"],
        fieldEvidence: {
          title: ["segment-title"],
          customerCompany: ["segment-customer"],
          budget: ["segment-budget"],
        },
        actor: "ai",
        confidence: "high",
        timestamp: "2026-07-13T01:01:00.000Z",
      }],
    });
    render(<Workbench initialProjection={projection} />);

    fireEvent.click(screen.getByRole("button", { name: "商机名称 华东 CRM 升级项目" }));
    expect(screen.getByText("这是华东 CRM 升级项目。")).toHaveAttribute("data-highlighted", "true");

    fireEvent.click(screen.getByRole("button", { name: "客户 示例科技" }));
    expect(screen.getByText("客户是示例科技。")).toHaveAttribute("data-highlighted", "true");

    fireEvent.click(screen.getByRole("button", { name: "预算 50 万" }));
    expect(screen.getByText("原预算按 30 万，现在调整到 50 万")).toHaveAttribute("data-highlighted", "true");
  });

  it("does not assign a legacy creation evidence union to every field", () => {
    render(<Workbench initialProjection={budgetChangeProjection()} />);

    expect(screen.queryByRole("button", { name: "客户 示例科技" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预算 50 万" })).toBeVisible();
  });

  it("labels replay and disconnected states without hiding retained results", () => {
    render(
      <Workbench
        initialProjection={budgetChangeProjection({ status: "disconnected" })}
        replayMode
      />,
    );

    expect(screen.getByText("演示回放")).toBeVisible();
    expect(screen.getByText("连接已中断，已保留稳定转写与商机结果")).toBeVisible();
    expect(screen.getByText("华东 CRM 升级项目")).toBeVisible();
  });

  it("updates the domain override with the existing session PATCH projection", async () => {
    const updated = budgetChangeProjection({
      domain: "equipment_procurement",
      domainMode: "manual",
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => updated,
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Workbench initialProjection={budgetChangeProjection()} />);

    fireEvent.change(screen.getByLabelText("领域识别"), {
      target: { value: "equipment_procurement" },
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith("/api/sessions/session-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        domain: "equipment_procurement",
        domainMode: "manual",
      }),
    });
    expect(screen.getByDisplayValue("设备采购（手动）")).toBeVisible();
  });

  it("keeps a persisted domain update when reconciliation is pending", async () => {
    const persisted = budgetChangeProjection({
      domain: "equipment_procurement",
      domainMode: "manual",
      reconciliationRequired: true,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        error: {
          code: "reconciliation_pending",
          message: "配置已保存，商机收口待重试",
          retryable: true,
        },
        session: persisted,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Workbench initialProjection={budgetChangeProjection()} />);

    fireEvent.change(screen.getByLabelText("领域识别"), {
      target: { value: "equipment_procurement" },
    });

    expect(await screen.findByDisplayValue("设备采购（手动）")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("配置已保存，商机收口待重试");
    expect(screen.getByRole("alert")).not.toHaveTextContent("当前结果未改变");
  });

  it("maps imported speakers and exposes realtime current-speaker selection", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => budgetChangeProjection({
        speakerMap: { speaker_0: "customer", speaker_1: "customer" },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(
      <Workbench initialProjection={budgetChangeProjection()} />,
    );

    fireEvent.change(screen.getByLabelText("speaker_0 角色"), {
      target: { value: "customer" },
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      speakerMap: { speaker_0: "customer", speaker_1: "customer" },
    });
    unmount();

    render(
      <Workbench
        initialProjection={budgetChangeProjection({
          sourceType: "realtime",
          status: "active",
          speakerMap: {
            manual_sales: "sales",
            manual_customer: "customer",
          },
        })}
      />,
    );
    const sales = screen.getByRole("button", { name: "销售正在说话" });
    fireEvent.click(sales);
    expect(sales).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("实时时间戳为浏览器侧估算值")).toBeVisible();
  });

  it("shows raw speaker ids beside transcript rows and mapping samples", () => {
    render(<Workbench initialProjection={budgetChangeProjection()} />);

    expect(screen.getAllByText("speaker_1")).toHaveLength(4);
    expect(
      screen.getByTitle("我们大约有 200 个用户，需要升级 CRM。"),
    ).toBeVisible();
    expect(
      screen.getByText("说话人映射（AI 自动判断，可手动调整）"),
    ).toBeVisible();
  });

  it("keeps transcript evidence available when audio is missing", () => {
    render(
      <Workbench
        initialProjection={budgetChangeProjection({ audioPath: null })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /预算 50 万/ }));
    expect(
      screen.getByText("原预算按 30 万，现在调整到 50 万"),
    ).toHaveAttribute("data-highlighted", "true");
    expect(screen.getByText("音频证据不可用")).toBeVisible();
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });

  it("keeps the transcript highlighted when browser audio playback rejects", async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(
      new Error("autoplay denied"),
    );
    render(<Workbench initialProjection={budgetChangeProjection()} />);

    fireEvent.click(screen.getByRole("button", { name: /预算 50 万/ }));

    expect(
      screen.getByText("原预算按 30 万，现在调整到 50 万"),
    ).toHaveAttribute("data-highlighted", "true");
    expect(await screen.findByText("音频证据不可用")).toBeVisible();
  });
});
