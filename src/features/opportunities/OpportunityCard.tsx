"use client";

import Link from "next/link";

import type { OpportunityEvent, OpportunityFieldKey } from "@/lib/domain/types";
import type {
  WorkbenchOpportunity,
  WorkbenchTranscriptSegment,
} from "@/features/workbench/types";

interface OpportunityCardProps {
  opportunity: WorkbenchOpportunity;
  events: OpportunityEvent[];
  transcriptById: ReadonlyMap<string, WorkbenchTranscriptSegment>;
  onEvidence: (segmentIds: string[]) => void;
}

interface OpportunityFieldRowProps {
  label: string;
  value: string;
  evidence: string[];
  changed?: OpportunityEvent;
  needsReview: boolean;
  onEvidence: (segmentIds: string[]) => void;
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

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.join("、");
  if (typeof value === "object" && "raw" in value) {
    return String((value as { raw: unknown }).raw);
  }
  return "—";
}

function eventField(event: OpportunityEvent): OpportunityFieldKey | null {
  return "field" in event && event.field ? event.field : null;
}

function describeEvent(event: OpportunityEvent): string {
  if (event.type === "opportunity_created") return "AI 根据客户原话新建商机";
  if (event.type === "ai_evidence_retracted") return "说话人纠正后撤销失效 AI 商机";
  if (event.type === "domain_reclassified") return "按会话领域重新归类商机";
  if (event.type === "field_updated" && event.field) {
    return `${event.field}：${displayValue(event.oldValue)} → ${displayValue(event.newValue)}`;
  }
  if (event.type === "review_required" && event.field) return `${event.field} 标记为待核对`;
  if (event.type === "review_cleared" && event.field) return `${event.field} 已完成核对`;
  return event.type;
}

function OpportunityFieldRow({
  label,
  value,
  evidence,
  changed,
  needsReview,
  onEvidence,
}: OpportunityFieldRowProps) {
  return (
    <div className={changed ? "opportunity-field is-changed" : "opportunity-field"}>
      <dt>
        {label}
        {needsReview ? <span className="review-label">待核对</span> : null}
      </dt>
      <dd>
        {evidence.length > 0 ? (
          <button
            className="evidence-link"
            type="button"
            aria-label={`${label} ${value}`}
            onClick={() => onEvidence(evidence)}
          >
            {value}
          </button>
        ) : value}
        {changed ? (
          <span className="field-change">
            {displayValue(changed.oldValue)} → {displayValue(changed.newValue)}
          </span>
        ) : null}
      </dd>
    </div>
  );
}

export function OpportunityCard({
  opportunity,
  events,
  transcriptById,
  onEvidence,
}: OpportunityCardProps) {
  const ownEvents = events.filter((event) => event.opportunityId === opportunity.id);
  const created = ownEvents.find((event) => event.type === "opportunity_created");

  function evidenceFor(field: OpportunityFieldKey): string[] {
    const latest = ownEvents.findLast((event) => eventField(event) === field);
    return latest?.evidenceSegmentIds.length
      ? latest.evidenceSegmentIds
      : (created?.fieldEvidence?.[field] ?? []);
  }

  function changeFor(field: OpportunityFieldKey): OpportunityEvent | undefined {
    return ownEvents.findLast(
      (event) => event.type === "field_updated" && eventField(event) === field,
    );
  }

  function fieldProps(field: OpportunityFieldKey) {
    const evidence = evidenceFor(field).filter((id) => transcriptById.has(id));
    const changed = changeFor(field);
    const needsReview = opportunity.needsReviewFields.includes(field);
    return { evidence, changed, needsReview };
  }

  const fields = opportunity.fields;
  const userCount = fields.enterpriseSoftware?.userCount;

  return (
    <article className="opportunity-card" aria-labelledby={`opportunity-${opportunity.id}`}>
      <header className="opportunity-header">
        <div>
          <div className="opportunity-state-line">
            {created?.actor === "ai" ? <span className="state-label">AI 新建</span> : null}
            {opportunity.possibleDuplicate ? <span className="duplicate-label">可能重复</span> : null}
          </div>
          <h3 id={`opportunity-${opportunity.id}`}>
            {evidenceFor("title").some((id) => transcriptById.has(id)) ? (
              <button
                className="evidence-link"
                type="button"
                aria-label={`商机名称 ${fields.title ?? "未命名商机"}`}
                onClick={() => onEvidence(
                  evidenceFor("title").filter((id) => transcriptById.has(id)),
                )}
              >
                {fields.title ?? "未命名商机"}
              </button>
            ) : fields.title ?? "未命名商机"}
          </h3>
        </div>
        <span className="opportunity-domain">
          {opportunity.domain === "enterprise_software"
            ? "企业软件"
            : opportunity.domain === "equipment_procurement"
              ? "设备采购"
              : "通用"}
        </span>
      </header>

      <dl className="opportunity-fields">
        <OpportunityFieldRow label="客户" value={fields.customerCompany ?? "—"} {...fieldProps("customerCompany")} onEvidence={onEvidence} />
        <OpportunityFieldRow label="阶段" value={fields.stage ? stageLabels[fields.stage] : "—"} {...fieldProps("stage")} onEvidence={onEvidence} />
        <OpportunityFieldRow label="需求" value={fields.needSummary ?? "—"} {...fieldProps("needSummary")} onEvidence={onEvidence} />
        <OpportunityFieldRow
          label="产品 / 服务"
          value={fields.productsServices?.join("、") ?? "—"}
          {...fieldProps("productsServices")}
          onEvidence={onEvidence}
        />
        <OpportunityFieldRow label="预算" value={fields.budget?.raw ?? "—"} {...fieldProps("budget")} onEvidence={onEvidence} />
        {userCount !== null && userCount !== undefined ? (
          <OpportunityFieldRow
            label="规模"
            value={`${userCount} 用户`}
            {...fieldProps("enterpriseSoftware.userCount")}
            onEvidence={onEvidence}
          />
        ) : null}
        <OpportunityFieldRow label="上线计划" value={fields.purchaseTiming ?? "—"} {...fieldProps("purchaseTiming")} onEvidence={onEvidence} />
        <OpportunityFieldRow
          label="下一步"
          value={fields.nextActions?.join("；") ?? "—"}
          {...fieldProps("nextActions")}
          onEvidence={onEvidence}
        />
      </dl>

      <div className="opportunity-actions">
        <details className="history-disclosure">
          <summary>查看原文与历史</summary>
          <ol>
            {ownEvents.map((event) => (
              <li key={event.id}>
                <time dateTime={event.timestamp}>{event.timestamp.replace("T", " ").slice(0, 19)}</time>
                <span>{describeEvent(event)}</span>
              </li>
            ))}
          </ol>
        </details>
        <Link
          className="secondary-action"
          href={`/opportunities?opportunityId=${encodeURIComponent(opportunity.id)}&action=edit`}
        >
          编辑
        </Link>
        <details className="more-actions">
          <summary>更多：合并 / 拆分 / 撤销</summary>
          <div className="workbench-correction-links">
            <Link href={`/opportunities?opportunityId=${encodeURIComponent(opportunity.id)}&action=merge`}>合并</Link>
            <Link href={`/opportunities?opportunityId=${encodeURIComponent(opportunity.id)}&action=split`}>拆分</Link>
            <Link href={`/opportunities?opportunityId=${encodeURIComponent(opportunity.id)}`}>撤销</Link>
          </div>
        </details>
      </div>
    </article>
  );
}
