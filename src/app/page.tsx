import Link from "next/link";

export default function Page() {
  return (
    <main className="home-page">
      <section className="home-intro" aria-labelledby="page-title">
        <p className="page-context">CRM 商机获取 Agent · PoC</p>
        <h1 id="page-title">从一段客户对话，得到可核验的商机记录</h1>
        <p className="home-lede">
          导入录音或开始实时对话。每个 AI 更新都保留原文、时间点和变更历史，演示结果可回放、可纠正。
        </p>
        <Link className="primary-link" href="/sessions/new">开始商机识别</Link>
      </section>
      <section className="home-workflow" aria-label="产品流程">
        <div><strong>01</strong><span>录音 / 实时转写</span></div>
        <div><strong>02</strong><span>增量识别与更新</span></div>
        <div><strong>03</strong><span>证据核验与模拟同步</span></div>
      </section>
      <p className="downstream-note">
        商机库与模拟 CRM 同步属于本地 PoC 闭环，不会写入真实外部系统。
      </p>
    </main>
  );
}
