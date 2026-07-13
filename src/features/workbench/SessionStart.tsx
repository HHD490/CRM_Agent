"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

interface SessionStartProps {
  replayMode: boolean;
  initialMode: "upload" | "realtime";
}

interface ImportEvent {
  type: string;
  session?: { sessionId?: string };
  error?: { message?: string };
}

interface ImportRecordingOptions {
  title: string;
  replayScenario?: "equipment_procurement" | "enterprise_budget_change";
  navigateOnSession: boolean;
}

function replayWavFile(): File {
  const sampleRate = 8_000;
  const channelCount = 1;
  const bitsPerSample = 16;
  const durationSeconds = 14;
  const bytesPerSample = bitsPerSample / 8;
  const dataLength = sampleRate * durationSeconds * channelCount * bytesPerSample;
  const bytes = new Uint8Array(44 + dataLength);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      bytes[offset + index] = value.charCodeAt(index);
    }
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * bytesPerSample, true);
  view.setUint16(32, channelCount * bytesPerSample, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataLength, true);
  return new File([bytes], "黄金演示.wav", { type: "audio/wav" });
}

export function SessionStart({ replayMode, initialMode }: SessionStartProps) {
  const router = useRouter();
  const mountedRef = useRef(true);
  const [selectedMode, setSelectedMode] = useState(initialMode);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function importRecording(
    recording: File,
    options: ImportRecordingOptions,
  ) {
    const form = new FormData();
    form.set("file", recording);
    form.set("title", options.title);
    if (options.replayScenario) {
      form.set("replayScenario", options.replayScenario);
    }

    const response = await fetch("/api/sessions/import", { method: "POST", body: form });
    if (!response.body) throw new Error("浏览器无法读取流式转写结果");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let sessionCreated = false;

    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as ImportEvent;
        if (event.type === "session" && event.session?.sessionId) {
          sessionCreated = true;
          if (options.navigateOnSession) {
            router.push(`/sessions/${encodeURIComponent(event.session.sessionId)}`);
          }
        }
        if (event.type === "error") {
          throw new Error(event.error?.message ?? "录音处理失败");
        }
      }
      if (done) break;
    }
    if (!sessionCreated) throw new Error("录音处理未创建会话");
  }

  async function runImport(recording: File) {
    setBusy(true);
    setError(null);
    try {
      await importRecording(recording, {
        title: recording.name.replace(/\.[^.]+$/, ""),
        navigateOnSession: true,
      });
    } catch (reason) {
      if (mountedRef.current) {
        setError(reason instanceof Error ? reason.message : "录音导入失败");
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }

  async function loadGoldenDataset() {
    setBusy(true);
    setError(null);
    try {
      await importRecording(replayWavFile(), {
        title: "黄金演示数据集 · 设备采购回放",
        replayScenario: "equipment_procurement",
        navigateOnSession: false,
      });
      await importRecording(replayWavFile(), {
        title: "黄金演示数据集 · 华东 CRM 回放",
        replayScenario: "enterprise_budget_change",
        navigateOnSession: true,
      });
    } catch (reason) {
      if (mountedRef.current) {
        setError(reason instanceof Error ? reason.message : "黄金演示数据集载入失败");
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }

  async function startRealtime() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: "realtime",
          title: "实时客户沟通",
          domainMode: "auto",
        }),
      });
      if (!response.ok) throw new Error("实时会话创建失败");
      const body = await response.json() as { sessionId?: string };
      if (!body.sessionId) throw new Error("实时会话缺少标识");
      router.push(`/sessions/${encodeURIComponent(body.sessionId)}`);
    } catch (reason) {
      if (mountedRef.current) {
        setError(reason instanceof Error ? reason.message : "实时会话创建失败");
        setBusy(false);
      }
    }
  }

  return (
    <main className="session-start-page">
      <header className="session-start-heading">
        <p className="page-context">新会话</p>
        <h1>开始商机识别</h1>
        <p>选择一条真实输入链路。录音会流式进入工作台；实时对话由你明确标记当前说话人。</p>
      </header>

      <div className="start-mode-tabs" role="group" aria-label="输入方式">
        <button type="button" aria-pressed={selectedMode === "upload"} onClick={() => setSelectedMode("upload")}>录音导入</button>
        <button type="button" aria-pressed={selectedMode === "realtime"} onClick={() => setSelectedMode("realtime")}>实时对话</button>
      </div>

      {selectedMode === "upload" ? (
        <section className="start-panel" aria-labelledby="upload-title">
          <div>
            <h2 id="upload-title">导入客户沟通录音</h2>
            <p>支持 MP3、WAV、M4A；PoC 演示材料不超过 10 分钟、25 MB。</p>
            {replayMode ? (
              <p className="inline-warning">
                回放模式不接受普通录音；请使用下方经过允许的黄金演示数据集，真实录音需切换到 live 模式。
              </p>
            ) : null}
          </div>
          <label className="file-input">
            <span>选择音频文件</span>
            <input
              type="file"
              accept=".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4"
              disabled={replayMode}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <button
            className="primary-action"
            type="button"
            disabled={replayMode || !file || busy}
            onClick={() => { if (file) void runImport(file); }}
          >
            {busy ? "正在创建会话…" : "导入并识别"}
          </button>
          {replayMode ? (
            <div>
              <p>黄金演示数据集会依次载入两个预置回放会话（设备采购、企业软件），不是现场录音。</p>
              <button
                className="replay-action"
                type="button"
                disabled={busy}
                onClick={() => { void loadGoldenDataset(); }}
              >
                载入黄金演示数据集
              </button>
            </div>
          ) : null}
        </section>
      ) : (
        <section className="start-panel" aria-labelledby="realtime-title">
          <div>
            <h2 id="realtime-title">开始实时客户对话</h2>
            <p>进入工作台后允许麦克风权限，并用“销售 / 客户”选择器标记当前说话人；实时模式不声称自动分离说话人。</p>
          </div>
          <button className="primary-action" type="button" disabled={busy} onClick={() => { void startRealtime(); }}>
            {busy ? "正在创建会话…" : "创建实时会话"}
          </button>
        </section>
      )}

      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </main>
  );
}
