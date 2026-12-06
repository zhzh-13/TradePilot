import { readDeskSession } from "@/lib/desk-draft";
import { dockyIncoterm, dockyMissingFields, dockyNodeKeys, dockyReadyDate, redactDockyText, simulatorProgressSchema, type DockyRoute, type SimulatorDockyProgress } from "@/lib/docky-privacy";
import type { SimulatorHint } from "@/lib/simulator-guide";
import { milestoneParts } from "@/lib/fulfillment";
import type { useLocalAssets } from "@/lib/local-store";
import { InquiryWarningCodeSchema } from "@/shared/schema";

const missingFields = new Set<string>(dockyMissingFields);
const dimensions = (size?: { length: number; width: number; height: number; unit: "cm" | "in" }) =>
  size && [size.length, size.width, size.height, size.unit];

export const simulatorDockyKey = "tradepilot:simulator-hint";
export const simulatorFillEvent = "tradepilot:simulator-fill";
export const dockyOpenEvent = "tradepilot:docky-open";
export type SimulatorDockyUpdate = { hint: SimulatorHint; progress: SimulatorDockyProgress; canFill: boolean; reminder?: string };

export function readSimulatorDocky(): SimulatorDockyUpdate | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(simulatorDockyKey) ?? "null");
    if (value && typeof value.hint?.summary === "string" && Array.isArray(value.hint.nextSteps)
      && simulatorProgressSchema.safeParse(value.progress).success) return value;
  } catch {}
  return null;
}

export function readDockyContext(route: DockyRoute, { externalRoutes, knowledgeCards, orders }: ReturnType<typeof useLocalAssets>,
  simulatorProgress?: SimulatorDockyProgress) {
  switch (route) {
    case "desk": {
      const result = readDeskSession()?.result;
      if (!result) return "当前尚无询盘解析结果。";
      const { analysis, risk, ai_insights } = result;
      return JSON.stringify({
        transport_mode: analysis.transport_mode?.value,
        ocean_load: analysis.ocean_load?.value,
        pol: analysis.pol?.value,
        pod: analysis.pod?.value.slice(0, 5),
        commodity: analysis.commodity && redactDockyText(analysis.commodity.value).slice(0, 160),
        pieces: analysis.pieces?.value,
        gross_weight: analysis.gross_weight && [analysis.gross_weight.value.amount, analysis.gross_weight.value.unit],
        dimensions: dimensions(analysis.dimensions?.value),
        dimension_groups: analysis.dimension_groups?.slice(0, 8).map(({ value }) => [value.pieces, dimensions(value)]),
        volume: analysis.volume && [analysis.volume.value.amount, analysis.volume.value.unit],
        cargo_ready_date: analysis.cargo_ready_date?.value.match(dockyReadyDate)?.[0],
        incoterm: analysis.incoterm?.value.match(dockyIncoterm)?.[0],
        missing_fields: analysis.missing_fields.filter((field) => missingFields.has(field)),
        warnings: analysis.warnings.map(({ code }) => code).filter((code) => InquiryWarningCodeSchema.safeParse(code).success),
        risk: risk?.level,
        score: ai_insights?.score,
      });
    }
    case "hub": {
      const lanes = externalRoutes.map(({ pol, pod, transport_mode }) => [pol, pod, transport_mode].join(" / "));
      return JSON.stringify({ localRoutes: lanes.length, lanes: [...new Set(lanes)].slice(0, 30), localKnowledgeCards: knowledgeCards.length });
    }
    case "timeline": {
      const select = document.querySelector<HTMLSelectElement>('[data-tour-target="timeline-order"] select');
      const order = select && !select.selectedOptions[0]?.disabled ? orders[select.selectedIndex] : undefined;
      return JSON.stringify({
        orderCount: orders.length,
        mode: order?.product.transport_mode,
        nodes: order?.nodes.filter(({ key }) => dockyNodeKeys.has(key)).map(({ key, confirmed_at, scheduled_at, parts }) => {
          const requirements = milestoneParts.get(key);
          const pending = requirements?.filter((part) => !parts?.[part.key]).map((part) => part.key);
          const state = pending ? pending.length === 0 ? "confirmed" : pending.length < requirements!.length ? "partial" : "pending"
            : confirmed_at ? "confirmed" : scheduled_at ? "planned" : "pending";
          return { key, state, pending };
        }),
      });
    }
    case "simulator": {
      const progress = simulatorProgressSchema.safeParse(simulatorProgress ?? readSimulatorDocky()?.progress);
      return progress.success ? JSON.stringify(progress.data) : undefined;
    }
    case "home":
      return undefined;
  }
}
