import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SyncPanel } from "./SyncPanel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SyncPanel", () => {
  it("uses truthful simulated-sync copy and renders the persisted local result", async () => {
    const fetchMock = vi.fn(async () => Response.json({
      label: "模拟 CRM 同步", status: "synced", externalId: "CRM-OPP-10021",
      syncedAt: "2026-07-13T10:00:00.000Z", error: null,
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(<SyncPanel opportunities={[{ id: "opp-sync", title: "CRM 项目", customerCompany: "示例科技" }]} initialRecords={[]} />);

    expect(screen.getByRole("heading", { name: "模拟 CRM 同步" })).toBeVisible();
    expect(screen.getByText("内部字段 → 模拟 CRM 字段")).toBeVisible();
    expect(screen.queryByText(/Salesforce|Dynamics|真实写入/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "执行模拟 CRM 同步" }));

    await waitFor(() => expect(screen.getByText("模拟 CRM 同步成功")).toBeVisible());
    expect(screen.getByText("CRM-OPP-10021")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opportunityId: "opp-sync" }),
    });
  });
});
