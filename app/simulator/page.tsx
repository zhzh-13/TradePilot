import { scenario, operationNames, runSimulator } from "@/lib/state-machine";
import { buildSimulatorHint, buildSimulatorProgress } from "@/lib/simulator-guide";
import { cards } from "@/lib/seed-data";
import { sceneTags } from "@/lib/fulfillment";
import Link from "next/link";
import { SimulatorWorkspace } from "./workspace";
import { WorkspaceFooter, WorkspaceHeading } from "@/components/workspace-heading";

export const metadata = { title: "出海实战沙盘", icons: { icon: "/assets/tradepilot.png" } };

export default function SimulatorPage() {
  const initial = runSimulator([]);
  return <>
    <WorkspaceHeading english="Simulator" title="出海实战沙盘">
      <p>{scenario.title} · 盐田 → 洛杉矶 · 1 × 40HQ</p>
      <p>演练业务日 {scenario.as_of}　<Link href="/simulator/cases" className="inline-action">压力验收用例（B01–B15）</Link></p>
    </WorkspaceHeading>
    <SimulatorWorkspace
      opening={scenario.opening_en} stages={scenario.stages.map(({ id, title }) => ({ id, title }))}
      operationNames={operationNames}
      initialHint={buildSimulatorHint(initial, "guide")}
      initialProgress={buildSimulatorProgress(initial, "guide")}
      reviewTags={sceneTags("ocean", "CNYTN", "USLAX", "851762")}
      knowledge={Object.fromEntries(cards.filter(({ id }) => scenario.scorecard.card_ids.includes(id)).map(({ id, title }) => [id, title]))}
    />
    <WorkspaceFooter />
  </>;
}
