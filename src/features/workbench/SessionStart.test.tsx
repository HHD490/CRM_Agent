import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SessionStart } from "./SessionStart";

const { pushMock } = vi.hoisted(() => ({ pushMock: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

function ndjsonResponse(lines: unknown[]): Response {
  const body = `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
  return new Response(body, {
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

describe("SessionStart", () => {
  afterEach(() => {
    cleanup();
    pushMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("creates a realtime session from the explicit mode", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ sessionId: "session-live" }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionStart replayMode={false} initialMode="upload" />);

    fireEvent.click(screen.getByRole("button", { name: "实时对话" }));
    expect(screen.getByText(/不声称自动分离说话人/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "创建实时会话" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/sessions/session-live"));
    expect(fetchMock).toHaveBeenCalledWith("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "realtime",
        title: "实时客户沟通",
        domainMode: "auto",
      }),
    });
  });

  it("enters the workbench as soon as the import stream creates a session", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ndjsonResponse([
      { type: "session", session: { sessionId: "session-upload" } },
      { type: "complete", session: { sessionId: "session-upload" } },
    ]));
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionStart replayMode={false} initialMode="upload" />);

    const file = new File([new Uint8Array([1, 2, 3])], "客户沟通.mp3", {
      type: "audio/mpeg",
    });
    fireEvent.change(screen.getByLabelText("选择音频文件"), {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole("button", { name: "导入并识别" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/sessions/session-upload"));
    const request = fetchMock.mock.calls[0];
    expect(request?.[0]).toBe("/api/sessions/import");
    expect(request?.[1]?.body).toBeInstanceOf(FormData);
  });

  it("offers a clearly labeled golden replay through the real import route", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ndjsonResponse([
      { type: "session", session: { sessionId: "session-replay" } },
      { type: "complete", session: { sessionId: "session-replay" } },
    ]));
    vi.stubGlobal("fetch", fetchMock);
    render(<SessionStart replayMode initialMode="upload" />);

    fireEvent.click(screen.getByRole("button", { name: "载入黄金演示" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/sessions/session-replay"));
    const form = fetchMock.mock.calls[0]?.[1]?.body as FormData;
    const replayFile = form.get("file") as File;
    expect(replayFile.name).toBe("黄金演示.wav");
    const bytes = new Uint8Array(await replayFile.arrayBuffer());
    const wav = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(bytes.byteLength).toBeGreaterThan(44);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("RIFF");
    expect(new TextDecoder().decode(bytes.subarray(8, 12))).toBe("WAVE");
    expect(wav.getUint32(40, true) / wav.getUint32(28, true)).toBeGreaterThanOrEqual(8);
    expect(form.get("title")).toBe("华东客户需求沟通");
    expect(form.get("replayScenario")).toBe("enterprise_budget_change");
  });
});
