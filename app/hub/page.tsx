import { publicCompliance } from "@/lib/compliance-kb";
import styles from "../desk/compliance-panel.module.css";
import { cards, products, zhihuAnchors } from "@/lib/seed-data";
import { routePrefill } from "@/lib/desk-business";

import { HubWorkspace } from "./workspace";
import { CensusTrend } from "./census-trend";
import { WorkspaceFooter, WorkspaceHeading } from "@/components/workspace-heading";

export const metadata = { title: "知识与外部资源库", icons: { icon: "/assets/tradepilot.png" } };

export default async function HubPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const initialCard = typeof query.card === "string" ? query.card : undefined;
  const prefill = routePrefill(query);
  const initialMode = !prefill && (query.mode === "air" || query.mode === "ocean") ? query.mode : "all";
  const initialSearch = typeof query.q === "string" ? query.q : "";
  const initialView = query.view === "routes" ? "routes" : query.view === "cards" || initialCard ? "cards" : "routes";
  return (
    <>
      <WorkspaceHeading english="Resource hub" title="知识与外部资源库"><p>航线、商务运价与美线业务知识</p></WorkspaceHeading>
      <HubWorkspace key={JSON.stringify([initialCard, prefill, query.view, initialMode, initialSearch])}
        products={products} cards={cards} anchors={zhihuAnchors}
        {...{ initialCard, initialView, initialMode, initialSearch, prefill }} />
      <details className={`panel section-body ${styles.hub}`}>
        <summary>出海合规政策库（US/CN）</summary>
        <p className="muted">已核实公开依据 · 快照 2026-12-13</p>
        {(["US", "CN"] as const).map(jurisdiction => <details key={jurisdiction}>
          <summary>{jurisdiction === "US" ? "美国进口政策" : "中国出口规则依据"}</summary>
          {publicCompliance.filter(entry => entry.kind === "policy" && entry.jurisdiction === jurisdiction).map(entry =>
            <article key={entry.id}>
              <h3>{entry.id} · {entry.title}</h3><p>{entry.agency} · {entry.citation}</p>
              <p>{entry.summary}</p><p>{entry.version_notes}</p>
              {entry.official_sources.map(source => <a className="inline-action" key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label}</a>)}
            </article>)}
        </details>)}
      </details>
      <CensusTrend />
      <WorkspaceFooter />
    </>
  );
}
