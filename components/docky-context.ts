import { readDeskSession } from "@/lib/desk-draft";
import { dockyIncoterm, dockyMissingFields, dockyNodeKeys, dockyReadyDate, redactDockyText, simulatorProgressSchema, type DockyRoute, type SimulatorDockyProgress } from "@/lib/docky-privacy";
import type { SimulatorHint } from "@/lib/simulator-guide";
import type { DockyPose } from "./mascot-badge";
import { milestoneParts } from "@/lib/fulfillment";
import type { useLocalAssets } from "@/lib/local-store";
import { InquiryWarningCodeSchema } from "@/shared/schema";

const missingFields = new Set<string>(dockyMissingFields);
const dimensions = (size?: { length: number; width: number; height: number; unit: "cm" | "in" }) =>
  size && [size.length, size.width, size.height, size.unit];

export const simulatorCaseEvent = "tradepilot:simulator-case";
export const simulatorDockyKey = "tradepilot:simulator-hint";
export const simulatorFillEvent = "tradepilot:simulator-fill";
export const dockyOpenEvent = "tradepilot:docky-open";
export const dockyTourEvent = "tradepilot:docky-tour";
export type SimulatorDockyUpdate = { hint: SimulatorHint; progress: SimulatorDockyProgress; canFill: boolean; reminder?: string };
export type TourRect = { top: number; left: number; width: number; height: number };
export type DockyTourStep = { active: true; step: number; total: number; targetRect: TourRect | null; cardRect: TourRect; pose: DockyPose };
export type DockyTourUpdate = DockyTourStep | { active: false };
type Size = Pick<TourRect, "width" | "height">;
type Offset = { x: number; y: number };

export function fitDockOffset(base: Pick<TourRect, "left" | "top">, saved: Offset): Offset {
  return {
    x: Math.min(0, Math.max(20 - base.left, saved.x)),
    y: Math.min(0, Math.max(20 - base.top, saved.y)),
  };
}

export function computeTourDockOffset(
  viewport: Size, cardRect: TourRect, targetRect: TourRect | null, baseRect: Pick<TourRect, "left" | "top">, petSize: Size,
): Offset | null {
  const { width, height } = petSize;
  const gap = 12;
  const minX = 16, maxX = viewport.width - 16 - width;
  const minY = 76, maxY = viewport.height - 16 - height;
  const x = cardRect.left + (cardRect.width - width) / 2;
  const y = cardRect.top + (cardRect.height - height) / 2;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  const vertical = [y, ...(targetRect ? [targetRect.top - height - gap, targetRect.top + targetRect.height + gap] : [])]
    .map(top => clamp(top, minY, maxY));
  const horizontal = [x, ...(targetRect ? [targetRect.left - width - gap, targetRect.left + targetRect.width + gap] : [])]
    .map(left => clamp(left, minX, maxX));
  const cardBottom = cardRect.top + cardRect.height;
  const clearTarget = targetRect ? [
    { left: horizontal[0], top: Math.min(cardRect.top, targetRect.top) - height - gap },
    { left: horizontal[0], top: Math.max(cardBottom, targetRect.top + targetRect.height) + gap },
  ] : [];
  const candidates = [
    ...vertical.map(top => ({ left: cardRect.left - width - gap, top })),
    ...vertical.map(top => ({ left: cardRect.left + cardRect.width + gap, top })),
    ...horizontal.map(left => ({ left, top: cardRect.top - height - gap })),
    ...horizontal.map(left => ({ left, top: cardBottom + gap })),
    ...clearTarget,
  ].filter(({ left, top }) => left >= minX && left <= maxX && top >= minY && top <= maxY);
  const overlapsTarget = ({ left, top }: Pick<TourRect, "left" | "top">) => targetRect
    && left < targetRect.left + targetRect.width && left + width > targetRect.left
    && top < targetRect.top + targetRect.height && top + height > targetRect.top;
  const spot = candidates.find(candidate => !overlapsTarget(candidate)) ?? candidates[0];
  return spot ? { x: spot.left - baseRect.left, y: spot.top - baseRect.top } : null;
}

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
      const selectedId = document.querySelector('[data-tour-target="timeline-order"]')?.getAttribute("data-selected-order");
      const order = orders.find(({ id }) => id === selectedId);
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
