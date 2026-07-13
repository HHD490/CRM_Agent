"use client";

import { useMemo, useState } from "react";

import { OpportunityDetail } from "./OpportunityDetail";
import type { OpportunityLibraryItem } from "./types";

export type { OpportunityLibraryItem } from "./types";

type LibraryFilter = "all" | "duplicate" | "review";
type DetailAction = "edit" | "merge" | "split" | null;

interface OpportunityLibraryProps {
  initialItems: OpportunityLibraryItem[];
  initialOpportunityId?: string;
  initialAction?: DetailAction;
}

export function OpportunityLibrary({
  initialItems,
  initialOpportunityId,
  initialAction = null,
}: OpportunityLibraryProps) {
  const [items, setItems] = useState(initialItems);
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [selectedId, setSelectedId] = useState(
    initialItems.some(({ id }) => id === initialOpportunityId)
      ? initialOpportunityId!
      : (initialItems[0]?.id ?? ""),
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  const filtered = useMemo(() => items.filter((item) => {
    if (filter === "duplicate") return item.possibleDuplicate;
    if (filter === "review") return item.needsReviewFields.length > 0;
    return true;
  }), [filter, items]);

  async function refresh() {
    const response = await fetch("/api/opportunities");
    if (!response.ok) throw new Error("商机库刷新失败，请重试");
    const body: unknown = await response.json();
    if (!Array.isArray(body)) throw new Error("商机库返回了无效数据");
    setItems(body as OpportunityLibraryItem[]);
    setLoadError(null);
  }

  const effectiveSelectedId = filtered.some(({ id }) => id === selectedId)
    ? selectedId
    : (filtered[0]?.id ?? "");
  const selected = filtered.find(({ id }) => id === effectiveSelectedId) ?? null;
  const candidates = selected
    ? items.filter((item) => item.sessionId === selected.sessionId && item.id !== selected.id)
    : [];

  return (
    <div className="library-layout">
      <aside className="library-index" aria-label="商机筛选与列表">
        <div className="library-filters" aria-label="商机筛选">
          {(["all", "duplicate", "review"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {value === "all" ? "全部" : value === "duplicate" ? "可能重复" : "待核对"}
            </button>
          ))}
        </div>
        <p className="library-count">{filtered.length} 条商机</p>
        <ul className="library-list">
          {filtered.map((item) => (
            <li key={item.id}>
              <button type="button" aria-current={effectiveSelectedId === item.id ? "true" : undefined} onClick={() => setSelectedId(item.id)}>
                <strong>{item.fields.title ?? "未命名商机"}</strong>
                <span>{item.fields.customerCompany ?? "未记录客户"} · {item.source.title}</span>
              </button>
            </li>
          ))}
        </ul>
        {filtered.length === 0 ? <p className="empty-row">暂无符合条件的商机</p> : null}
      </aside>

      <section className="library-main" aria-label="商机详情">
        {selected ? (
          <OpportunityDetail
            key={`${selected.id}:${selected.updatedAt}:${selected.history.length}`}
            item={selected}
            mergeCandidates={candidates}
            initialAction={selected.id === initialOpportunityId ? initialAction : null}
            onRefresh={async () => {
              try {
                await refresh();
              } catch (error) {
                setLoadError(error instanceof Error ? error.message : "商机库刷新失败，请重试");
                throw error;
              }
            }}
          />
        ) : null}
        {loadError ? <p className="form-error" role="alert">{loadError}</p> : null}
      </section>
    </div>
  );
}
