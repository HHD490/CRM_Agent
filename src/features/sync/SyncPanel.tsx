"use client";

import { useState } from "react";

interface SyncOpportunity {
  id: string;
  title: string;
  customerCompany: string | null;
}

interface SyncResult {
  label: "模拟 CRM 同步";
  status: string;
  externalId: string | null;
  error: string | null;
  syncedAt: string;
}

interface SyncPanelProps {
  opportunities: SyncOpportunity[];
  initialRecords: Array<SyncResult & { opportunityId: string }>;
}

const mappings = [
  ["商机名称", "Opportunity Name"],
  ["客户公司", "Account Name"],
  ["需求摘要", "Business Need"],
  ["预算（原文 / 规范化）", "Budget"],
  ["阶段", "Stage"],
  ["下一步", "Next Action"],
] as const;

async function responseResult(response: Response): Promise<SyncResult> {
  const body = await response.json() as SyncResult | { error?: { message?: string } };
  if (!response.ok) {
    const message = "error" in body && typeof body.error === "object" ? body.error?.message : undefined;
    throw new Error(message ?? "模拟 CRM 同步失败，可安全重试");
  }
  return body as SyncResult;
}

export function SyncPanel({ opportunities, initialRecords }: SyncPanelProps) {
  const [opportunityId, setOpportunityId] = useState(opportunities[0]?.id ?? "");
  const [records, setRecords] = useState(initialRecords);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(simulateFailure = false) {
    if (!opportunityId) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(simulateFailure ? { opportunityId, simulateFailure: true } : { opportunityId }),
      });
      const result = await responseResult(response);
      setRecords((current) => [
        ...current.filter((record) => record.opportunityId !== opportunityId),
        { ...result, opportunityId },
      ]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "模拟 CRM 同步失败，可安全重试");
    } finally {
      setBusy(false);
    }
  }

  const current = records.find((record) => record.opportunityId === opportunityId);
  return (
    <div className="sync-layout">
      <section className="sync-mapping" aria-labelledby="sync-mapping-title">
        <h2 id="sync-mapping-title">内部字段 → 模拟 CRM 字段</h2>
        <dl>
          {mappings.map(([internal, target]) => <div key={internal}><dt>{internal}</dt><dd>{target}</dd></div>)}
        </dl>
        <p>以上映射与结果仅保存在本地 PoC 数据库，不连接任何外部系统。</p>
      </section>

      <section className="sync-control" aria-labelledby="sync-title">
        <h2 id="sync-title">模拟 CRM 同步</h2>
        <p>选择商机后生成本地模拟外部编号；同一商机重复操作保持同一条结果。</p>
        <label>选择商机<select value={opportunityId} disabled={busy || opportunities.length === 0} onChange={(event) => setOpportunityId(event.target.value)}>{opportunities.map((opportunity) => <option key={opportunity.id} value={opportunity.id}>{opportunity.title} · {opportunity.customerCompany ?? "未记录客户"}</option>)}</select></label>
        <div className="sync-actions">
          <button className="primary-action" type="button" disabled={busy || !opportunityId} onClick={() => run(false)}>执行模拟 CRM 同步</button>
          <button className="secondary-action" type="button" disabled={busy || !opportunityId} onClick={() => run(true)}>演示模拟 CRM 同步失败</button>
        </div>
        {opportunities.length === 0 ? <p className="empty-row">暂无可执行模拟 CRM 同步的商机。</p> : null}
        {busy ? <p role="status" className="mutation-status">正在执行模拟 CRM 同步…</p> : null}
        {error ? <p role="alert" className="form-error">{error}</p> : null}
        {current ? (
          <div className={current.status === "synced" ? "sync-result is-success" : "sync-result is-failed"} role="status">
            <strong>{current.status === "synced" ? "模拟 CRM 同步成功" : "模拟 CRM 同步失败"}</strong>
            {current.externalId ? <span>{current.externalId}</span> : null}
            <time dateTime={current.syncedAt}>{current.syncedAt.replace("T", " ").slice(0, 19)}</time>
            {current.error ? <p>{current.error}</p> : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
