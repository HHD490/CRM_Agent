import Link from "next/link";

const workflows = [
  { href: "/sessions/new", label: "开始新会话" },
  { href: "/opportunities", label: "查看商机" },
  { href: "/sync", label: "同步 CRM" },
];

export default function Page() {
  return (
    <main>
      <section aria-labelledby="page-title">
        <p className="eyebrow">CRM Opportunity Agent</p>
        <h1 id="page-title">CRM 商机 Agent</h1>
        <p className="lede">从客户会话中提炼商机，让销售跟进更清晰。</p>
        <nav aria-label="商机工作流">
          {workflows.map((workflow) => (
            <Link href={workflow.href} key={workflow.href}>
              {workflow.label}
            </Link>
          ))}
        </nav>
      </section>
    </main>
  );
}
