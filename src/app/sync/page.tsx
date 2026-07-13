import { SyncPanel } from "@/features/sync/SyncPanel";
import { buildOpportunityLibraryItems } from "@/server/services/opportunity-library";
import { getRuntime } from "@/server/services/runtime";

export const dynamic = "force-dynamic";

export default function SyncPage() {
  const runtime = getRuntime();
  const items = buildOpportunityLibraryItems(runtime);
  const opportunities = items.map((item) => ({
    id: item.id,
    title: item.fields.title ?? "未命名商机",
    customerCompany: item.fields.customerCompany,
  }));
  const initialRecords = items.flatMap((item) =>
    runtime.repositories.sync.listByOpportunity(item.id).map((record) => ({
      opportunityId: item.id,
      label: "模拟 CRM 同步" as const,
      status: record.status,
      externalId: record.externalId,
      error: record.error,
      syncedAt: record.syncedAt,
    })),
  );
  return (
    <main className="sync-page">
      <header className="sync-page-heading">
        <p className="page-context">本地演示连接器</p>
        <h1>模拟 CRM 同步</h1>
        <p>固定字段映射、本地状态和可重试失败演示；不会调用外部 CRM 端点。</p>
      </header>
      <SyncPanel opportunities={opportunities} initialRecords={initialRecords} />
    </main>
  );
}
