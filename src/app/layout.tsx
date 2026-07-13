import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "CRM 商机 Agent",
  description: "将客户会话转化为可跟进的 CRM 商机。",
};

export function AppNavigation() {
  return (
    <nav className="app-nav" aria-label="产品导航">
      <Link href="/sessions/new">商机工作台</Link>
      <Link href="/opportunities">商机库</Link>
      <Link href="/sync">模拟 CRM 同步</Link>
    </nav>
  );
}

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <header className="app-header">
          <Link className="brand" href="/" aria-label="商机雷达首页">
            <span className="brand-mark" aria-hidden="true">商</span>
            <span>商机雷达</span>
          </Link>
          <AppNavigation />
        </header>
        {children}
      </body>
    </html>
  );
}
