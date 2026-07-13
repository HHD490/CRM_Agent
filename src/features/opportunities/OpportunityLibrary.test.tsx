import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OpportunityEvent, OpportunityFieldConfidence, OpportunityFields } from "@/lib/domain/types";

import { OpportunityLibrary, type OpportunityLibraryItem } from "./OpportunityLibrary";

const now = "2026-07-13T10:00:00.000Z";

const emptyFields: OpportunityFields = {
  title: null,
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
};

const emptyConfidence: OpportunityFieldConfidence = {
  title: null,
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
};

function item(overrides: Partial<OpportunityLibraryItem> = {}): OpportunityLibraryItem {
  const history: OpportunityEvent[] = [{
    id: "event-create",
    opportunityId: overrides.id ?? "opp-main",
    type: "opportunity_created",
    evidenceSegmentIds: ["segment-budget"],
    actor: "ai",
    confidence: "high",
    timestamp: now,
  }];
  return {
    id: "opp-main",
    sessionId: "session-main",
    domain: "enterprise_software",
    possibleDuplicate: false,
    fields: {
      ...emptyFields,
      title: "华东 CRM 升级项目",
      customerCompany: "示例科技",
      needSummary: "200 名用户升级 CRM",
      productsServices: ["CRM, 企业版", "数据迁移"],
      budget: { raw: "50 万", amountMin: 500_000, amountMax: null, currency: "CNY" },
      purchaseTiming: "10 月\n第一周",
      stage: "needs_confirmed",
      nextActions: ["安排演示", "邀请\"技术负责人\""],
      enterpriseSoftware: {
        deploymentMode: "私有云",
        userCount: 200,
        subscriptionTerm: null,
        integrations: ["ERP"],
        migration: "需要",
        pocRequirement: "两周验证",
      },
    },
    fieldConfidence: { ...emptyConfidence, title: "high", budget: "low" },
    fieldLocks: { title: true },
    needsReviewFields: ["budget"],
    createdAt: now,
    updatedAt: now,
    source: {
      sessionId: "session-main",
      title: "黄金演示回放",
      sourceType: "replay",
      createdAt: now,
    },
    evidence: {
      all: [{
        id: "segment-budget",
        speaker: "speaker-1",
        role: "customer",
        startMs: 79_000,
        endMs: 86_000,
        text: "预算调整到 50 万",
        confidence: "high",
      }],
      direct: [{
        id: "segment-budget",
        speaker: "speaker-1",
        role: "customer",
        startMs: 79_000,
        endMs: 86_000,
        text: "预算调整到 50 万",
        confidence: "high",
      }],
      inherited: [],
      byField: {
        budget: [{
          id: "segment-budget",
          speaker: "speaker-1",
          role: "customer",
          startMs: 79_000,
          endMs: 86_000,
          text: "预算调整到 50 万",
          confidence: "high",
        }],
      },
    },
    history,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("OpportunityLibrary", () => {
  it("filters persisted opportunities and exposes source, evidence, confidence, locks, domain fields and full history", () => {
    render(<OpportunityLibrary initialItems={[
      item(),
      item({ id: "opp-duplicate", possibleDuplicate: true, fields: { ...emptyFields, title: "可能重复项目" }, fieldLocks: {}, needsReviewFields: [] }),
      item({ id: "opp-clear", fields: { ...emptyFields, title: "已确认项目" }, fieldLocks: {}, needsReviewFields: [] }),
    ]} />);

    expect(screen.getByRole("heading", { name: "华东 CRM 升级项目" })).toBeVisible();
    expect(screen.getByText(/来源会话.*黄金演示回放/)).toBeVisible();
    expect(screen.getByText("预算调整到 50 万")).toBeVisible();
    expect(screen.getByText(/50 万.*500000.*CNY/)).toBeVisible();
    expect(screen.getByText("低置信度")).toBeVisible();
    expect(screen.getByText("人工保护")).toBeVisible();
    const userCount = screen.getByText("用户数").closest("div");
    expect(userCount).not.toBeNull();
    expect(within(userCount!).getByText("200")).toBeVisible();
    expect(screen.getByText("AI 根据客户原话新建商机")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "可能重复" }));
    expect(screen.getByRole("heading", { name: "可能重复项目" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "华东 CRM 升级项目" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "待核对" }));
    expect(screen.getByRole("heading", { name: "华东 CRM 升级项目" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "已确认项目" })).not.toBeInTheDocument();
  });

  it("PATCHes only changed manual fields and renders their returned protection state", async () => {
    const updated = item({
      fields: { ...item().fields, title: "人工标题" },
      fieldLocks: { title: true },
      history: [
        ...item().history,
        {
          id: "manual-event",
          opportunityId: "opp-main",
          type: "manual_edit",
          field: "title",
          evidenceSegmentIds: [],
          actor: "user",
          confidence: null,
          timestamp: now,
          oldValue: "华东 CRM 升级项目",
          newValue: "人工标题",
        },
      ],
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") return Response.json({ ok: true });
      return Response.json([updated]);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<OpportunityLibrary initialItems={[item()]} initialOpportunityId="opp-main" initialAction="edit" />);

    fireEvent.change(screen.getByLabelText("商机名称"), { target: { value: "人工标题" } });
    fireEvent.click(screen.getByRole("button", { name: "保存人工修改" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "人工标题" })).toBeVisible());
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/opportunities/opp-main", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "人工标题" }),
    });
    expect(screen.getByText("人工修改：商机名称")).toBeVisible();
    expect(screen.getByText("人工保护")).toBeVisible();
  });

  it("requires title, selected fields, and same-record evidence before splitting", async () => {
    const fetchMock = vi.fn(async () => Response.json([item()]));
    vi.stubGlobal("fetch", fetchMock);
    render(<OpportunityLibrary initialItems={[item()]} initialOpportunityId="opp-main" initialAction="split" />);

    const splitRegion = screen.getByRole("group", { name: "拆分商机" });
    const submit = within(splitRegion).getByRole("button", { name: "确认拆分" });
    expect(submit).toBeDisabled();

    fireEvent.change(within(splitRegion).getByLabelText("新商机名称"), { target: { value: "数据迁移项目" } });
    fireEvent.click(within(splitRegion).getByRole("checkbox", { name: /产品.*服务/ }));
    expect(submit).toBeDisabled();
    fireEvent.click(within(splitRegion).getByRole("checkbox", { name: /预算调整到 50 万/ }));
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]).toEqual([
      "/api/opportunities/opp-main/split",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "数据迁移项目",
          fields: ["productsServices"],
          evidenceSegmentIds: ["segment-budget"],
        }),
      },
    ]);
  });

  it("does not offer whitespace, empty arrays, or empty domain leaves as split fields", () => {
    const emptyShell = item({
      fields: {
        ...item().fields,
        needSummary: "   ",
        productsServices: [],
        enterpriseSoftware: {
          deploymentMode: null, userCount: null, subscriptionTerm: null,
          integrations: [], migration: null, pocRequirement: null,
        },
      },
    });
    render(<OpportunityLibrary initialItems={[emptyShell]} initialOpportunityId="opp-main" initialAction="split" />);
    const splitRegion = screen.getByRole("group", { name: "拆分商机" });
    expect(within(splitRegion).queryByRole("checkbox", { name: /需求摘要/ })).not.toBeInTheDocument();
    expect(within(splitRegion).queryByRole("checkbox", { name: /产品.*服务/ })).not.toBeInTheDocument();
    expect(within(splitRegion).queryByRole("checkbox", { name: /集成系统/ })).not.toBeInTheDocument();
  });

  it("removes an undone active card after the server persists the undo", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "DELETE" ? Response.json({ deleted: true }) : Response.json([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<OpportunityLibrary initialItems={[item()]} />);

    fireEvent.click(screen.getByRole("button", { name: "撤销 AI 新建" }));
    await waitFor(() => expect(screen.getByText("暂无符合条件的商机")).toBeVisible());
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/opportunities/opp-main", { method: "DELETE" });
  });
});
