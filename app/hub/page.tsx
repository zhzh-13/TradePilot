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
      <WorkspaceHeading english="Resource hub" title="知识与外部资源库" />
      <HubWorkspace key={JSON.stringify([initialCard, prefill, query.view, initialMode, initialSearch])}
        products={products} cards={cards} anchors={zhihuAnchors}
        {...{ initialCard, initialView, initialMode, initialSearch, prefill }} />
      <CensusTrend />
      <WorkspaceFooter />
    </>
  );
}
