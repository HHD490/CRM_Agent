import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { WorkbenchProjection } from "./types";
import { SessionControls } from "./SessionControls";

function realtimeProjection(): WorkbenchProjection {
  return {
    id: "session-live",
    sessionId: "session-live",
    sourceType: "realtime",
    title: "实时客户沟通",
    status: "active",
    domain: "general",
    domainMode: "auto",
    speakerMap: { manual_sales: "sales", manual_customer: "customer" },
    rollingSummary: "",
    reconciliationRequired: false,
    audioPath: null,
    createdAt: "2026-07-13T10:00:00.000Z",
    endedAt: null,
    transcript: [],
    opportunities: [],
    events: [],
    suppressedEvidenceSegmentIds: [],
  };
}

describe("SessionControls", () => {
  afterEach(cleanup);

  it("keeps realtime start unavailable while the previous connection is stopping", () => {
    const start = vi.fn();
    render(
      <SessionControls
        projection={realtimeProjection()}
        replayMode={false}
        realtimeStatus="stopping"
        realtimeError={null}
        activeSpeaker="customer"
        timingNote="实时时间戳为浏览器侧估算值"
        busy={false}
        mutationError={null}
        onDomainChange={vi.fn()}
        onSpeakerRoleChange={vi.fn()}
        onActiveSpeakerChange={vi.fn()}
        onStartRealtime={start}
        onStopRealtime={vi.fn()}
      />,
    );

    const closing = screen.getByRole("button", { name: "正在收口" });
    expect(closing).toBeDisabled();
    fireEvent.click(closing);
    expect(start).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /开始实时转写|重新连接/ })).not.toBeInTheDocument();
  });

  it.each(["ended", "disconnected", "failed"])(
    "does not offer a second realtime start after reload in terminal status %s",
    (status) => {
      const start = vi.fn();
      render(
        <SessionControls
          projection={{ ...realtimeProjection(), status }}
          replayMode={false}
          realtimeStatus="idle"
          realtimeError={null}
          activeSpeaker="customer"
          timingNote="实时时间戳为浏览器侧估算值"
          busy={false}
          mutationError={null}
          onDomainChange={vi.fn()}
          onSpeakerRoleChange={vi.fn()}
          onActiveSpeakerChange={vi.fn()}
          onStartRealtime={start}
          onStopRealtime={vi.fn()}
        />,
      );

      const terminal = screen.getByRole("button", { name: "会话已终止" });
      expect(terminal).toBeDisabled();
      expect(screen.queryByRole("button", { name: /开始实时转写|重新连接/ }))
        .not.toBeInTheDocument();
      fireEvent.click(terminal);
      expect(start).not.toHaveBeenCalled();
    },
  );
});
