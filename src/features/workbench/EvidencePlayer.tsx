"use client";

import { forwardRef, useImperativeHandle, useRef, useState } from "react";

import type { WorkbenchTranscriptSegment } from "./types";

export interface EvidencePlayerHandle {
  seekTo: (segment: WorkbenchTranscriptSegment) => void;
}

interface EvidencePlayerProps {
  sessionId: string;
  hasAudio: boolean;
  onUnavailable: () => void;
}

export const EvidencePlayer = forwardRef<EvidencePlayerHandle, EvidencePlayerProps>(
  function EvidencePlayer({ sessionId, hasAudio, onUnavailable }, ref) {
    const audioRef = useRef<HTMLAudioElement>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const unavailable = !hasAudio || loadFailed;

    useImperativeHandle(ref, () => ({
      seekTo(segment) {
        const audio = audioRef.current;
        if (!audio || unavailable) {
          onUnavailable();
          return;
        }
        audio.currentTime = segment.startMs / 1_000;
        void audio.play().catch(() => {
          setLoadFailed(true);
          onUnavailable();
        });
      },
    }), [onUnavailable, unavailable]);

    return (
      <div className="evidence-player">
        <audio
          ref={audioRef}
          data-testid="evidence-audio"
          src={`/api/sessions/${encodeURIComponent(sessionId)}/audio`}
          controls
          preload="metadata"
          aria-label="会话音频证据"
          onError={() => {
            setLoadFailed(true);
            onUnavailable();
          }}
        />
        {unavailable ? (
          <p className="inline-warning" role="status">音频证据不可用</p>
        ) : null}
      </div>
    );
  },
);
