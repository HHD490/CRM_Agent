"use client";

import { forwardRef, useImperativeHandle, useRef } from "react";

import type { WorkbenchTranscriptSegment } from "./types";
import { speakerTone } from "./speaker-presentation";

export interface TranscriptPaneHandle {
  scrollToSegment: (segmentId: string) => void;
}

interface TranscriptPaneProps {
  transcript: WorkbenchTranscriptSegment[];
  highlightedSegmentId: string | null;
  partialText?: string;
  partialRole?: "sales" | "customer";
}

const roleLabels = {
  sales: "销售",
  customer: "客户",
  unknown: "未映射",
} as const;

function timestamp(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1_000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export const TranscriptPane = forwardRef<TranscriptPaneHandle, TranscriptPaneProps>(
  function TranscriptPane(
    { transcript, highlightedSegmentId, partialText, partialRole = "customer" },
    ref,
  ) {
    const rowsRef = useRef(new Map<string, HTMLLIElement>());

    useImperativeHandle(ref, () => ({
      scrollToSegment(segmentId) {
        rowsRef.current.get(segmentId)?.scrollIntoView?.({
          behavior: "smooth",
          block: "center",
        });
      },
    }), []);

    return (
      <section className="transcript-pane" aria-labelledby="transcript-title">
        <div className="pane-heading">
          <div>
            <p className="pane-kicker">会话原文</p>
            <h2 id="transcript-title">转写记录</h2>
          </div>
          <span className="pane-count">{transcript.length} 条稳定片段</span>
        </div>

        <ol className="transcript-list" aria-live="polite">
          {transcript.length === 0 && !partialText ? (
            <li className="empty-row">稳定片段将在这里按时间出现。</li>
          ) : null}
          {transcript.map((segment) => {
            const highlighted = highlightedSegmentId === segment.id;
            return (
              <li
                className={`transcript-row transcript-row--${segment.role}`}
                key={segment.id}
                ref={(node) => {
                  if (node) rowsRef.current.set(segment.id, node);
                  else rowsRef.current.delete(segment.id);
                }}
              >
                <div className="transcript-meta">
                  <span className="transcript-role">{roleLabels[segment.role]}</span>
                  <span className={`speaker-badge speaker-tone-${speakerTone(segment.speaker)}`}>
                    {segment.speaker}
                  </span>
                  <time>{timestamp(segment.startMs)}</time>
                  <span>{segment.analysisStatus === "failed" ? "分析待重试" : "稳定"}</span>
                  {segment.confidence === "low" ? (
                    <span className="text-warning">低置信度</span>
                  ) : null}
                </div>
                <p
                  className={highlighted ? "transcript-copy is-highlighted" : "transcript-copy"}
                  data-highlighted={highlighted ? "true" : "false"}
                >
                  {segment.text}
                </p>
              </li>
            );
          })}
          {partialText ? (
            <li className={`transcript-row transcript-row--${partialRole} is-partial`}>
              <div className="transcript-meta">
                <span className="transcript-role">{roleLabels[partialRole]}</span>
                <span>临时字幕</span>
              </div>
              <p className="transcript-copy">{partialText}</p>
            </li>
          ) : null}
        </ol>
      </section>
    );
  },
);
