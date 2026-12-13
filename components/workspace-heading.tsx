import Link from "next/link";
import type { ReactNode } from "react";
import { cards, inquiries, products } from "@/lib/seed-data";
import { WorkspaceTour } from "@/components/workspace-tour";

export function WorkspaceHeading({ english, title, children }: { english: string; title: string; children?: ReactNode }) {
  const stats = [
    { label: "样例询盘", value: inquiries.length, href: "/desk" },
    { label: "航线产品", value: products.length, href: "/hub?view=routes" },
    { label: "知识卡", value: cards.length, href: "/hub?view=cards" },
  ];
  return <header className="page-heading" data-compact={!children || undefined}>
    <div>{children && <div className="workspace-context">工作空间 <span>/</span> <span lang="en">{english}</span></div>}
      <h1>{title}</h1>{children ?? <span lang="en" className="muted">{english}</span>}<WorkspaceTour />
    </div>
    <nav aria-label="工作台数据" className="workspace-stats">{stats.map(({ href, label, value }) =>
      <Link key={label} href={href}><b>{String(value).padStart(2, "0")}</b><small>{label}</small></Link>)}</nav>
  </header>;
}

export function WorkspaceFooter() {
  return <footer className="workspace-footer"><Link href="/">TradePilot 贸航</Link><span>美线海空运工作空间</span></footer>;
}
