"use client";

import Link from "next/link";

import type { ActiveSpeaker, RealtimeStatus } from "@/features/realtime/useRealtimeTranscription";

import type { WorkbenchProjection } from "./types";
import { speakerTone } from "./speaker-presentation";

interface SessionControlsProps {
  projection: WorkbenchProjection;
  replayMode: boolean;
  realtimeStatus: RealtimeStatus;
  realtimeError: string | null;
  activeSpeaker: ActiveSpeaker;
  timingNote: string;
  busy: boolean;
  mutationError: string | null;
  onDomainChange: (value: string) => void;
  onSpeakerRoleChange: (speaker: string, role: "sales" | "customer" | "unknown") => void;
  onActiveSpeakerChange: (speaker: ActiveSpeaker) => void;
  onStartRealtime: () => void;
  onStopRealtime: () => void;
}

const statusLabels: Record<string, string> = {
  active: "处理中",
  ended: "已结束",
  failed: "处理失败",
  disconnected: "连接中断",
  idle: "待连接",
  connecting: "连接中",
  connected: "实时连接",
  stopping: "正在收口",
  stopped: "已结束",
};

export function SessionControls({
  projection,
  replayMode,
  realtimeStatus,
  realtimeError,
  activeSpeaker,
  timingNote,
  busy,
  mutationError,
  onDomainChange,
  onSpeakerRoleChange,
  onActiveSpeakerChange,
  onStartRealtime,
  onStopRealtime,
}: SessionControlsProps) {
  const isRealtime = projection.sourceType === "realtime";
  const sessionTerminal = isRealtime
    && ["ended", "disconnected", "failed"].includes(projection.status);
  const visibleStatus = isRealtime && realtimeStatus !== "idle"
    ? realtimeStatus
    : projection.status;
  const speakers = [...new Set([
    ...Object.keys(projection.speakerMap),
    ...projection.transcript.map((segment) => segment.speaker),
  ])].sort();
  const speakerSamples = new Map(
    speakers.map((speaker) => [
      speaker,
      projection.transcript
        .filter((segment) => segment.speaker === speaker)
        .slice(0, 2)
        .map(({ text }) => text.trim())
        .filter(Boolean),
    ]),
  );
  const domainValue = projection.domainMode === "auto" ? "auto" : projection.domain;

  return (
    <section className="session-controls" aria-label="会话控制">
      <div className="mode-switch" aria-label="输入模式">
        <Link
          href="/sessions/new?mode=upload"
          aria-current={!isRealtime ? "page" : undefined}
          className={!isRealtime ? "is-active" : undefined}
        >
          录音导入
        </Link>
        <Link
          href="/sessions/new?mode=realtime"
          aria-current={isRealtime ? "page" : undefined}
          className={isRealtime ? "is-active" : undefined}
        >
          实时对话
        </Link>
      </div>

      <div className="session-status-line">
        <span className={`status-dot status-dot--${visibleStatus}`} aria-hidden="true" />
        <span>{statusLabels[visibleStatus] ?? visibleStatus}</span>
        {replayMode ? <strong className="replay-label">演示回放</strong> : null}
      </div>

      <label className="control-field">
        <span>领域识别</span>
        <select
          value={domainValue}
          disabled={busy}
          onChange={(event) => onDomainChange(event.target.value)}
        >
          <option value="auto">自动识别（当前：{
            projection.domain === "enterprise_software"
              ? "企业软件"
              : projection.domain === "equipment_procurement"
                ? "设备采购"
                : "通用"
          }）</option>
          <option value="general">通用（手动）</option>
          <option value="enterprise_software">企业软件（手动）</option>
          <option value="equipment_procurement">设备采购（手动）</option>
        </select>
      </label>

      {isRealtime ? (
        <div className="realtime-controls">
          <div>
            <span className="control-label">当前说话人</span>
            <div className="speaker-toggle" role="group" aria-label="当前说话人">
              <button
                type="button"
                aria-label="销售正在说话"
                aria-pressed={activeSpeaker === "sales"}
                onClick={() => onActiveSpeakerChange("sales")}
              >
                销售
              </button>
              <button
                type="button"
                aria-label="客户正在说话"
                aria-pressed={activeSpeaker === "customer"}
                onClick={() => onActiveSpeakerChange("customer")}
              >
                客户
              </button>
            </div>
          </div>
          <p className="timing-note">{timingNote}</p>
          <div className="realtime-actions">
            {sessionTerminal ? (
              <button type="button" className="secondary-action" disabled>
                会话已终止
              </button>
            ) : realtimeStatus === "stopping" ? (
              <button type="button" className="secondary-action" disabled>
                正在收口
              </button>
            ) : realtimeStatus === "connected" || realtimeStatus === "connecting" ? (
              <button type="button" className="danger-action" onClick={onStopRealtime}>
                结束并收口
              </button>
            ) : (
              <button type="button" className="primary-action" onClick={onStartRealtime}>
                {visibleStatus === "disconnected" ? "重新连接" : "开始实时转写"}
              </button>
            )}
          </div>
        </div>
      ) : speakers.length > 0 ? (
        <fieldset className="speaker-mapping" disabled={busy}>
          <legend>说话人映射（AI 自动判断，可手动调整）</legend>
          {speakers.map((speaker) => (
            <label key={speaker}>
              <span className="speaker-mapping-identity">
                <strong className={`speaker-badge speaker-tone-${speakerTone(speaker)}`}>
                  {speaker}
                </strong>
                {(speakerSamples.get(speaker) ?? []).map((sample, index) => (
                  <small key={`${speaker}-${index}`} title={sample}>
                    示例：{sample.length > 32 ? `${sample.slice(0, 32)}…` : sample}
                  </small>
                ))}
              </span>
              <select
                aria-label={`${speaker} 角色`}
                value={projection.speakerMap[speaker] ?? "unknown"}
                onChange={(event) => onSpeakerRoleChange(
                  speaker,
                  event.target.value as "sales" | "customer" | "unknown",
                )}
              >
                <option value="unknown">未映射</option>
                <option value="sales">销售</option>
                <option value="customer">客户</option>
              </select>
            </label>
          ))}
        </fieldset>
      ) : null}

      {mutationError ? <p className="inline-error" role="alert">{mutationError}</p> : null}
      {realtimeError ? <p className="inline-error" role="alert">{realtimeError}</p> : null}
    </section>
  );
}
