"use client";

import { useMemo, useState } from "react";

import type { OpportunityFieldKey, OpportunitySuggestionFields } from "@/lib/domain/types";
import { isPopulatedFieldValue } from "@/lib/domain/field-values";

import type { OpportunityLibraryItem } from "./types";

type DetailAction = "edit" | "merge" | "split" | null;

interface OpportunityDetailProps {
  item: OpportunityLibraryItem;
  mergeCandidates: OpportunityLibraryItem[];
  initialAction?: DetailAction;
  onRefresh: () => Promise<void>;
}

const stageLabels = {
  initial_interest: "初步意向",
  needs_confirmed: "需求确认",
  solution_evaluation: "方案评估",
  poc: "试用 / POC",
  commercial_negotiation: "商务谈判",
  won: "已赢单",
  lost: "已流失",
  cancelled: "已取消",
} as const;

const fieldLabels: Partial<Record<OpportunityFieldKey, string>> = {
  title: "商机名称",
  customerCompany: "客户公司",
  contactPerson: "联系人",
  needSummary: "需求摘要",
  productsServices: "产品 / 服务",
  budget: "预算",
  purchaseTiming: "采购时间",
  stage: "阶段",
  purchaseIntent: "购买意向",
  decisionMakers: "决策人",
  nextActions: "下一步",
  owner: "负责人",
  "enterpriseSoftware.deploymentMode": "部署方式",
  "enterpriseSoftware.userCount": "用户数",
  "enterpriseSoftware.subscriptionTerm": "订阅期限",
  "enterpriseSoftware.integrations": "集成系统",
  "enterpriseSoftware.migration": "迁移要求",
  "enterpriseSoftware.pocRequirement": "POC 要求",
  "equipmentProcurement.model": "设备型号",
  "equipmentProcurement.specification": "设备规格",
  "equipmentProcurement.quantity": "设备数量",
  "equipmentProcurement.delivery": "交付要求",
  "equipmentProcurement.installation": "安装调试",
  "equipmentProcurement.warranty": "维保要求",
};

function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.join("；");
  if (typeof value === "object" && "raw" in value) {
    const budget = value as { raw: string; amountMin: number | null; amountMax: number | null; currency: string | null };
    return `${budget.raw}（${budget.amountMin ?? "—"}–${budget.amountMax ?? "—"} ${budget.currency ?? "—"}）`;
  }
  return String(value);
}

function eventDescription(item: OpportunityLibraryItem, event: OpportunityLibraryItem["history"][number]): string {
  if (event.type === "opportunity_created") return "AI 根据客户原话新建商机";
  if (event.type === "manual_edit" && event.field) return `人工修改：${fieldLabels[event.field] ?? event.field}`;
  if (event.type === "field_locked" && event.field) return `人工保护：${fieldLabels[event.field] ?? event.field}`;
  if (event.type === "field_updated" && event.field) {
    return `${fieldLabels[event.field] ?? event.field}：${valueText(event.oldValue)} → ${valueText(event.newValue)}`;
  }
  if (event.type === "review_required" && event.field) return `${fieldLabels[event.field] ?? event.field} 标记为待核对`;
  if (event.type === "review_cleared" && event.field) return `${fieldLabels[event.field] ?? event.field} 已核对`;
  if (event.type === "opportunities_merged") return "人工合并商机并保留双方历史";
  if (event.type === "opportunity_split") return "人工拆分商机并保留来源历史";
  if (event.type === "ai_create_undone") return "人工撤销 AI 新建并抑制原证据";
  if (event.type === "ai_evidence_retracted") return "说话人纠正后撤销失效 AI 商机";
  if (event.type === "domain_reclassified") return "按会话领域重新归类商机";
  if (event.type === "sync_status_changed") return "记录模拟 CRM 同步状态";
  return `${item.fields.title ?? item.id}：${event.type}`;
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: { message?: string } };
    return body.error?.message ?? "操作失败，当前商机未改变";
  } catch {
    return "操作失败，当前商机未改变";
  }
}

function displayedFields(item: OpportunityLibraryItem): Array<{ key: OpportunityFieldKey; value: unknown }> {
  const fields = item.fields;
  const values: Array<{ key: OpportunityFieldKey; value: unknown }> = [
    { key: "title", value: fields.title },
    { key: "customerCompany", value: fields.customerCompany },
    { key: "contactPerson", value: fields.contactPerson },
    { key: "needSummary", value: fields.needSummary },
    { key: "productsServices", value: fields.productsServices },
    { key: "budget", value: fields.budget },
    { key: "purchaseTiming", value: fields.purchaseTiming },
    { key: "stage", value: fields.stage ? stageLabels[fields.stage] : null },
    { key: "purchaseIntent", value: fields.purchaseIntent },
    { key: "decisionMakers", value: fields.decisionMakers },
    { key: "nextActions", value: fields.nextActions },
    { key: "owner", value: fields.owner },
  ];
  if (fields.enterpriseSoftware) {
    for (const [leaf, value] of Object.entries(fields.enterpriseSoftware)) {
      values.push({ key: `enterpriseSoftware.${leaf}` as OpportunityFieldKey, value });
    }
  }
  if (fields.equipmentProcurement) {
    for (const [leaf, value] of Object.entries(fields.equipmentProcurement)) {
      values.push({ key: `equipmentProcurement.${leaf}` as OpportunityFieldKey, value });
    }
  }
  return values;
}

export function OpportunityDetail({
  item,
  mergeCandidates,
  initialAction = null,
  onRefresh,
}: OpportunityDetailProps) {
  const [action, setAction] = useState<DetailAction>(initialAction);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(item.fields.title ?? "");
  const [customerCompany, setCustomerCompany] = useState(item.fields.customerCompany ?? "");
  const [needSummary, setNeedSummary] = useState(item.fields.needSummary ?? "");
  const [purchaseTiming, setPurchaseTiming] = useState(item.fields.purchaseTiming ?? "");
  const [productsServices, setProductsServices] = useState(item.fields.productsServices?.join("；") ?? "");
  const [nextActions, setNextActions] = useState(item.fields.nextActions?.join("；") ?? "");
  const [budgetRaw, setBudgetRaw] = useState(item.fields.budget?.raw ?? "");
  const [stage, setStage] = useState(item.fields.stage ?? "");
  const [userCount, setUserCount] = useState(item.fields.enterpriseSoftware?.userCount?.toString() ?? "");
  const [equipmentQuantity, setEquipmentQuantity] = useState(item.fields.equipmentProcurement?.quantity?.toString() ?? "");
  const [mergeSourceId, setMergeSourceId] = useState(mergeCandidates[0]?.id ?? "");
  const [splitTitle, setSplitTitle] = useState("");
  const [splitFields, setSplitFields] = useState<OpportunityFieldKey[]>([]);
  const [splitEvidence, setSplitEvidence] = useState<string[]>([]);

  const fields = useMemo(() => displayedFields(item), [item]);
  const splitCandidates = fields.filter(({ key, value }) => key !== "title" && isPopulatedFieldValue(value));

  async function mutate(url: string, init: RequestInit) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, init);
      if (!response.ok) throw new Error(await errorMessage(response));
      await onRefresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "操作失败，当前商机未改变");
    } finally {
      setBusy(false);
    }
  }

  async function saveManualEdit() {
    const changed: OpportunitySuggestionFields = {};
    if (title !== (item.fields.title ?? "")) changed.title = title.trim() || null;
    if (customerCompany !== (item.fields.customerCompany ?? "")) changed.customerCompany = customerCompany.trim() || null;
    if (needSummary !== (item.fields.needSummary ?? "")) changed.needSummary = needSummary.trim() || null;
    if (purchaseTiming !== (item.fields.purchaseTiming ?? "")) changed.purchaseTiming = purchaseTiming.trim() || null;
    if (productsServices !== (item.fields.productsServices?.join("；") ?? "")) {
      changed.productsServices = productsServices.split(/[；;]/).map((value) => value.trim()).filter(Boolean);
    }
    if (nextActions !== (item.fields.nextActions?.join("；") ?? "")) {
      changed.nextActions = nextActions.split(/[；;]/).map((value) => value.trim()).filter(Boolean);
    }
    if (budgetRaw !== (item.fields.budget?.raw ?? "")) {
      changed.budget = budgetRaw.trim()
        ? { raw: budgetRaw.trim(), amountMin: null, amountMax: null, currency: item.fields.budget?.currency ?? null }
        : null;
    }
    if (stage !== (item.fields.stage ?? "")) changed.stage = stage ? stage as NonNullable<typeof item.fields.stage> : null;
    if (userCount !== (item.fields.enterpriseSoftware?.userCount?.toString() ?? "")) {
      changed.enterpriseSoftware = { userCount: userCount ? Number(userCount) : null };
    }
    if (equipmentQuantity !== (item.fields.equipmentProcurement?.quantity?.toString() ?? "")) {
      changed.equipmentProcurement = { quantity: equipmentQuantity ? Number(equipmentQuantity) : null };
    }
    if (Object.keys(changed).length === 0) return;
    await mutate(`/api/opportunities/${encodeURIComponent(item.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changed),
    });
  }

  return (
    <article className="library-detail" aria-labelledby={`library-detail-${item.id}`}>
      <header className="library-detail-heading">
        <div>
          <p className="page-context">Canonical opportunity</p>
          <h2 id={`library-detail-${item.id}`}>{item.fields.title ?? "未命名商机"}</h2>
          <p className="source-line">来源会话：{item.source.title} · {item.source.sessionId}</p>
        </div>
        <div className="detail-signals" aria-label="商机状态">
          {item.possibleDuplicate ? <span className="duplicate-label">可能重复</span> : null}
          {item.needsReviewFields.length > 0 ? <span className="review-label">待核对</span> : null}
        </div>
      </header>

      <section className="detail-section" aria-labelledby={`fields-${item.id}`}>
        <h3 id={`fields-${item.id}`}>字段与人工保护</h3>
        <dl className="detail-field-list">
          {fields.map(({ key, value }) => (
            <div key={key}>
              <dt>{fieldLabels[key] ?? key}</dt>
              <dd>
                <span>{valueText(value)}</span>
                {item.fieldConfidence[key] === "low" ? <span className="review-label">低置信度</span> : null}
                {item.fieldLocks[key] ? <span className="lock-label">人工保护</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="detail-section" aria-labelledby={`evidence-${item.id}`}>
        <h3 id={`evidence-${item.id}`}>原文证据</h3>
        {item.evidence.all.length === 0 ? <p className="empty-row">暂无可定位证据。</p> : null}
        {item.evidence.direct.length > 0 ? (
          <>
            <h4>直接归属证据</h4>
            <ol className="evidence-list">
              {item.evidence.direct.map((segment) => (
                <li key={segment.id}>
                  <span>{segment.role === "customer" ? "客户" : segment.role === "sales" ? "销售" : "未映射"} · {Math.floor(segment.startMs / 1000)}s</span>
                  <p>{segment.text}</p>
                </li>
              ))}
            </ol>
          </>
        ) : null}
        {item.evidence.inherited.length > 0 ? (
          <>
            <h4>继承历史证据（不直接归属当前商机）</h4>
          <ol className="evidence-list">
            {item.evidence.inherited.map((segment) => (
              <li key={segment.id}>
                <span>{segment.role === "customer" ? "客户" : segment.role === "sales" ? "销售" : "未映射"} · {Math.floor(segment.startMs / 1000)}s</span>
                <p>{segment.text}</p>
              </li>
            ))}
          </ol>
          </>
        ) : null}
      </section>

      <section className="detail-section" aria-labelledby={`history-${item.id}`}>
        <h3 id={`history-${item.id}`}>完整事件历史</h3>
        <ol className="event-history">
          {item.history.map((event) => (
            <li key={event.id}>
              <time dateTime={event.timestamp}>{event.timestamp.replace("T", " ").slice(0, 19)}</time>
              <span>{eventDescription(item, event)}</span>
            </li>
          ))}
        </ol>
      </section>

      <div className="correction-toolbar" aria-label="纠错操作">
        <button type="button" className="secondary-action" aria-pressed={action === "edit"} onClick={() => setAction(action === "edit" ? null : "edit")}>编辑</button>
        <button type="button" className="secondary-action" aria-pressed={action === "merge"} onClick={() => setAction(action === "merge" ? null : "merge")}>合并</button>
        <button type="button" className="secondary-action" aria-pressed={action === "split"} onClick={() => setAction(action === "split" ? null : "split")}>拆分</button>
        <button type="button" className="danger-action" disabled={busy} onClick={() => mutate(`/api/opportunities/${encodeURIComponent(item.id)}`, { method: "DELETE" })}>撤销 AI 新建</button>
      </div>

      {action === "edit" ? (
        <fieldset className="correction-form">
          <legend>人工编辑</legend>
          <label>商机名称<input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>客户公司<input value={customerCompany} onChange={(event) => setCustomerCompany(event.target.value)} /></label>
          <label>需求摘要<textarea value={needSummary} onChange={(event) => setNeedSummary(event.target.value)} /></label>
          <label>产品 / 服务<input value={productsServices} onChange={(event) => setProductsServices(event.target.value)} /></label>
          <label>预算原文<input value={budgetRaw} onChange={(event) => setBudgetRaw(event.target.value)} /></label>
          <label>采购时间<input value={purchaseTiming} onChange={(event) => setPurchaseTiming(event.target.value)} /></label>
          <label>下一步<input value={nextActions} onChange={(event) => setNextActions(event.target.value)} /></label>
          <label>阶段<select value={stage} onChange={(event) => setStage(event.target.value)}><option value="">未设置</option>{Object.entries(stageLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {item.domain === "enterprise_software" ? <label>用户数<input type="number" min="0" value={userCount} onChange={(event) => setUserCount(event.target.value)} /></label> : null}
          {item.domain === "equipment_procurement" ? <label>设备数量<input type="number" min="0" value={equipmentQuantity} onChange={(event) => setEquipmentQuantity(event.target.value)} /></label> : null}
          <button type="button" className="primary-action" disabled={busy} onClick={saveManualEdit}>保存人工修改</button>
        </fieldset>
      ) : null}

      {action === "merge" ? (
        <fieldset className="correction-form">
          <legend>合并商机</legend>
          <label>选择同一会话的另一条商机<select value={mergeSourceId} onChange={(event) => setMergeSourceId(event.target.value)}><option value="">请选择</option>{mergeCandidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.fields.title ?? candidate.id}</option>)}</select></label>
          <button type="button" className="primary-action" disabled={busy || !mergeSourceId} onClick={() => mutate(`/api/opportunities/${encodeURIComponent(item.id)}/merge`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceOpportunityId: mergeSourceId }),
          })}>确认合并</button>
        </fieldset>
      ) : null}

      {action === "split" ? (
        <fieldset className="correction-form split-form">
          <legend>拆分商机</legend>
          <label>新商机名称<input value={splitTitle} onChange={(event) => setSplitTitle(event.target.value)} /></label>
          <div className="choice-list" aria-label="选择新商机字段">
            {splitCandidates.map(({ key, value }) => <label key={key}><input type="checkbox" checked={splitFields.includes(key)} onChange={(event) => setSplitFields((current) => event.target.checked ? [...current, key] : current.filter((field) => field !== key))} />{fieldLabels[key] ?? key}：{valueText(value)}</label>)}
          </div>
          <div className="choice-list" aria-label="选择新商机证据">
            {item.evidence.direct.map((segment) => <label key={segment.id}><input type="checkbox" checked={splitEvidence.includes(segment.id)} onChange={(event) => setSplitEvidence((current) => event.target.checked ? [...current, segment.id] : current.filter((id) => id !== segment.id))} />{segment.text}</label>)}
          </div>
          <button type="button" className="primary-action" disabled={busy || !splitTitle.trim() || splitFields.length === 0 || splitEvidence.length === 0} onClick={() => mutate(`/api/opportunities/${encodeURIComponent(item.id)}/split`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: splitTitle.trim(), fields: splitFields, evidenceSegmentIds: splitEvidence }),
          })}>确认拆分</button>
        </fieldset>
      ) : null}

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {busy ? <p className="mutation-status" role="status">正在保存纠错结果…</p> : null}
    </article>
  );
}
