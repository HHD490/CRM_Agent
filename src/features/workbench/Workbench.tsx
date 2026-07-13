"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { OpportunityCard } from "@/features/opportunities/OpportunityCard";
import { useRealtimeTranscription } from "@/features/realtime/useRealtimeTranscription";
import type { DomainId } from "@/lib/domain/types";

import { EvidencePlayer, type EvidencePlayerHandle } from "./EvidencePlayer";
import { SessionControls } from "./SessionControls";
import { TranscriptPane, type TranscriptPaneHandle } from "./TranscriptPane";
import { isWorkbenchProjection, type WorkbenchProjection } from "./types";

export type { WorkbenchProjection } from "./types";

interface WorkbenchProps {
  initialProjection: WorkbenchProjection;
  replayMode?: boolean;
}

async function responseProjection(response: Response): Promise<WorkbenchProjection> {
  if (!response.ok) throw new Error("request failed");
  const body: unknown = await response.json();
  if (!isWorkbenchProjection(body)) throw new Error("invalid projection");
  return body;
}

interface SessionMutationResult {
  projection: WorkbenchProjection;
  warning: string | null;
}

async function sessionMutationResult(response: Response): Promise<SessionMutationResult> {
  const body: unknown = await response.json();
  if (response.ok) {
    if (!isWorkbenchProjection(body)) throw new Error("invalid projection");
    return { projection: body, warning: null };
  }
  if (typeof body !== "object" || body === null) throw new Error("request failed");
  const result = body as { error?: unknown; session?: unknown };
  if (!isWorkbenchProjection(result.session)) throw new Error("request failed");
  if (typeof result.error !== "object" || result.error === null) throw new Error("request failed");
  const error = result.error as { code?: unknown; message?: unknown };
  if (error.code !== "reconciliation_pending") throw new Error("request failed");
  return {
    projection: result.session,
    warning: typeof error.message === "string"
      ? error.message
      : "配置已保存，商机收口待重试",
  };
}

export function Workbench({ initialProjection, replayMode = false }: WorkbenchProps) {
  const [projection, setProjection] = useState(initialProjection);
  const [highlightedSegmentId, setHighlightedSegmentId] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const evidencePlayerRef = useRef<EvidencePlayerHandle>(null);
  const transcriptPaneRef = useRef<TranscriptPaneHandle>(null);

  const applyRealtimeProjection = useCallback((update: { projection: unknown }) => {
    if (isWorkbenchProjection(update.projection)) setProjection(update.projection);
  }, []);
  const noteUnavailableAudio = useCallback(() => undefined, []);

  const realtime = useRealtimeTranscription({
    sessionId: projection.sessionId,
    sessionStatus: projection.status,
    speakerMap: projection.speakerMap,
    onProjection: applyRealtimeProjection,
  });

  const transcriptById = useMemo(
    () => new Map(projection.transcript.map((segment) => [segment.id, segment])),
    [projection.transcript],
  );

  useEffect(() => {
    if (projection.sourceType === "realtime" || projection.status !== "active") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const refresh = async () => {
      try {
        const response = await fetch(`/api/sessions/${encodeURIComponent(projection.sessionId)}`);
        const next = await responseProjection(response);
        if (cancelled) return;
        setProjection(next);
        if (next.status === "active") timer = setTimeout(refresh, 1_000);
      } catch {
        if (!cancelled) timer = setTimeout(refresh, 1_500);
      }
    };

    timer = setTimeout(refresh, 400);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [projection.sessionId, projection.sourceType, projection.status]);

  const handleEvidence = useCallback((segmentIds: string[]) => {
    let earliest = null as WorkbenchProjection["transcript"][number] | null;
    for (const segmentId of segmentIds) {
      const segment = transcriptById.get(segmentId);
      if (segment && (!earliest || segment.startMs < earliest.startMs)) earliest = segment;
    }
    if (!earliest) return;
    setHighlightedSegmentId(earliest.id);
    transcriptPaneRef.current?.scrollToSegment(earliest.id);
    evidencePlayerRef.current?.seekTo(earliest);
  }, [transcriptById]);

  const handleDomainChange = useCallback(async (value: string) => {
    setBusy(true);
    setMutationError(null);
    const body = value === "auto"
      ? { domainMode: "auto" as const }
      : { domain: value as DomainId, domainMode: "manual" as const };
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(projection.sessionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await sessionMutationResult(response);
      setProjection(result.projection);
      if (result.warning) setMutationError(result.warning);
    } catch {
      setMutationError("领域设置更新失败，当前结果未改变");
    } finally {
      setBusy(false);
    }
  }, [projection.sessionId]);

  const handleSpeakerRoleChange = useCallback(async (
    speaker: string,
    role: "sales" | "customer" | "unknown",
  ) => {
    const next = { ...projection.speakerMap, [speaker]: role };
    setBusy(true);
    setMutationError(null);
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(projection.sessionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ speakerMap: next }),
      });
      const result = await sessionMutationResult(response);
      setProjection(result.projection);
      if (result.warning) setMutationError(result.warning);
    } catch {
      setMutationError("说话人映射更新失败，当前结果未改变");
    } finally {
      setBusy(false);
    }
  }, [projection.sessionId, projection.speakerMap]);

  const connectionInterrupted = projection.status === "disconnected" || realtime.status === "disconnected";

  return (
    <main className="workbench-page">
      <header className="workbench-heading">
        <div>
          <p className="page-context">商机识别会话</p>
          <h1>商机工作台 · {projection.title}</h1>
        </div>
        <span className="session-id">会话 {projection.sessionId}</span>
      </header>

      <SessionControls
        projection={projection}
        replayMode={replayMode || projection.sourceType === "replay"}
        realtimeStatus={realtime.status}
        realtimeError={realtime.error}
        activeSpeaker={realtime.activeSpeaker}
        timingNote={realtime.timingNote}
        busy={busy}
        mutationError={mutationError}
        onDomainChange={handleDomainChange}
        onSpeakerRoleChange={handleSpeakerRoleChange}
        onActiveSpeakerChange={realtime.setActiveSpeaker}
        onStartRealtime={realtime.start}
        onStopRealtime={realtime.stop}
      />

      {connectionInterrupted ? (
        <p className="connection-warning" role="status">
          连接已中断，已保留稳定转写与商机结果
        </p>
      ) : null}

      <div className="workbench-grid">
        <TranscriptPane
          ref={transcriptPaneRef}
          transcript={projection.transcript}
          highlightedSegmentId={highlightedSegmentId}
          partialText={projection.sourceType === "realtime" ? realtime.partialText : undefined}
          partialRole={realtime.activeSpeaker}
        />

        <section className="opportunity-pane" aria-labelledby="opportunities-title">
          <div className="pane-heading">
            <div>
              <p className="pane-kicker">持续更新</p>
              <h2 id="opportunities-title">识别到的商机</h2>
            </div>
            <span className="pane-count">{projection.opportunities.length} 条</span>
          </div>

          <EvidencePlayer
            key={projection.audioPath ?? "no-audio"}
            ref={evidencePlayerRef}
            sessionId={projection.sessionId}
            hasAudio={projection.audioPath !== null}
            onUnavailable={noteUnavailableAudio}
          />

          <div className="opportunity-list" aria-live="polite">
            {projection.opportunities.length === 0 ? (
              <p className="empty-row">客户表达明确需求与推进意向后，商机将在这里出现。</p>
            ) : projection.opportunities.map((opportunity) => (
              <OpportunityCard
                key={opportunity.id}
                opportunity={opportunity}
                events={projection.events}
                transcriptById={transcriptById}
                onEvidence={handleEvidence}
              />
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
