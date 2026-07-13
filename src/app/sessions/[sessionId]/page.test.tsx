import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import SessionPage from "./page";

const { projectionMock } = vi.hoisted(() => ({ projectionMock: vi.fn() }));

vi.mock("@/server/services/runtime", () => ({ getRuntime: vi.fn(() => ({})) }));
vi.mock("@/server/services/api", () => ({ sessionProjection: projectionMock }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(() => { throw new Error("not found"); }) }));
vi.mock("@/features/workbench/Workbench", () => ({
  Workbench: ({ replayMode }: { replayMode?: boolean }) => (
    <div>{replayMode ? "演示回放" : "普通会话"}</div>
  ),
}));

describe("session page replay identity", () => {
  afterEach(() => {
    cleanup();
    projectionMock.mockReset();
    vi.unstubAllEnvs();
  });

  it("does not label an ordinary realtime session as replay just because the app runs in replay mode", async () => {
    vi.stubEnv("AI_MODE", "replay");
    projectionMock.mockReturnValue({ sourceType: "realtime" });

    render(await SessionPage({
      params: Promise.resolve({ sessionId: "session-live" }),
      searchParams: Promise.resolve({ replay: "1" }),
    }));

    expect(screen.getByText("普通会话")).toBeVisible();
    expect(screen.queryByText("演示回放")).not.toBeInTheDocument();
  });

  it("labels only a server-projected replay source as replay", async () => {
    projectionMock.mockReturnValue({ sourceType: "replay" });

    render(await SessionPage({
      params: Promise.resolve({ sessionId: "session-replay" }),
      searchParams: Promise.resolve({}),
    }));

    expect(screen.getByText("演示回放")).toBeVisible();
  });
});
