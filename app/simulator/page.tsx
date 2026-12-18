import { scenario, operationNames, runSimulator } from "@/lib/state-machine";
import { buildSimulatorHint, buildSimulatorProgress } from "@/lib/simulator-guide";
import { cards } from "@/lib/seed-data";
import { sceneTags } from "@/lib/fulfillment";
import { negotiationIdentity } from "@/lib/rules/incotermsHandoff";
import { JFK_CASE_ID } from "@/lib/jfk-case";
import { SimulatorModules } from "./module-tabs";
import { WorkspaceFooter, WorkspaceHeading } from "@/components/workspace-heading";

export const metadata = { title: "出海实战沙盘", icons: { icon: "/assets/tradepilot.png" } };

export default async function SimulatorPage({ searchParams }: { searchParams: Promise<{ mode?: string | string[]; case?: string | string[] }> }) {
  const { mode, case: caseId } = await searchParams;
  const launchJfk = caseId === JFK_CASE_ID;
  const initial = runSimulator([]);
  return <>
    <WorkspaceHeading english="Simulator" title="出海实战沙盘" showTour={false} />
    <SimulatorModules key={launchJfk ? JFK_CASE_ID : "default"} launchJfk={launchJfk}
      initialMode={launchJfk ? "negotiation" : mode === "incoterms" || mode === "negotiation" ? mode : undefined}
      subtitle={`${scenario.title} · 盐田 → 洛杉矶 · 1 × 40HQ`} date={scenario.as_of}
      negotiation={{
        source: { ...negotiationIdentity(scenario), initialFields: initial.state.known_fields },
        opening: scenario.opening_en,
        stages: scenario.stages.map(({ id, title }) => ({ id, title })),
        operationNames,
        initialHint: buildSimulatorHint(initial, "guide"),
        initialProgress: buildSimulatorProgress(initial, "guide"),
        reviewTags: sceneTags("ocean", "CNYTN", "USLAX", "851762"),
        knowledge: Object.fromEntries(cards.filter(({ id }) => scenario.scorecard.card_ids.includes(id)).map(({ id, title }) => [id, title])),
      }}
    />
    <WorkspaceFooter />
  </>;
}
