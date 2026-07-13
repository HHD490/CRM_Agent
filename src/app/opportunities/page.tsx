import { OpportunityLibrary } from "@/features/opportunities/OpportunityLibrary";
import { buildOpportunityLibraryItems } from "@/server/services/opportunity-library";
import { getRuntime } from "@/server/services/runtime";

export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<{ opportunityId?: string; action?: string }>;
}

export default async function OpportunitiesPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const action = params.action === "edit" || params.action === "merge" || params.action === "split"
    ? params.action
    : null;
  const items = buildOpportunityLibraryItems(getRuntime());
  return (
    <main className="library-page">
      <header className="library-page-heading">
        <div>
          <p className="page-context">商机审阅与纠错</p>
          <h1>商机库</h1>
          <p>当前会话与历史演示会话的持久化商机、原文证据和完整事件历史。</p>
        </div>
        <div className="export-links" aria-label="导出商机">
          <a className="secondary-action" href="/api/exports/opportunities?format=csv">导出 CSV</a>
          <a className="secondary-action" href="/api/exports/opportunities?format=json">导出 JSON</a>
        </div>
      </header>
      <OpportunityLibrary
        initialItems={items}
        initialOpportunityId={params.opportunityId}
        initialAction={action}
      />
    </main>
  );
}
