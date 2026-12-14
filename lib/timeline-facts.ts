import { airProgress, currentAirEvent } from "./air-fulfillment";
import { milestoneParts } from "./fulfillment";
import { destinationZone } from "./rules/ocean-milestones";
import type { DemoOrder } from "../shared/schema";

export const publicReferencePrefix = "对客：";
export const privateOrderIds = (order: DemoOrder) => [order.id, order.inquiry_id, order.product.id, order.product.supplier_code]
  .filter((value): value is string => Boolean(value));

export function customerReference(value: string, order: DemoOrder) {
  const candidate = value.trim();
  return /^[A-Z][A-Z0-9_-]{3,39}$/i.test(candidate) && /\d/.test(candidate)
    && !/(?:supplier|cost|floor|价格|底价)/i.test(candidate)
    && !privateOrderIds(order).some((id) => candidate.toLowerCase().includes(id.toLowerCase()))
    ? candidate : null;
}

const names = {
  booking: ["订舱", "Booking"], empty_pickup: ["提空柜", "Empty container pickup"],
  isf: ["ISF 申报", "ISF filing"], ams: ["AMS 申报", "AMS filing"],
  cutoff: ["截关事项", "Cut-off checks"], cargo_acceptance: ["货物交仓", "Cargo acceptance"],
  departure: ["起运", "Departure"], arrival: ["到达", "Arrival"],
  delivery: ["交付", "Delivery"], pickup: ["清关提柜", "Container pickup"],
  empty_return: ["还空柜", "Empty container return"],
} as const;
const destinationKeys = ["arrival", "delivery", "delivery_empty_return", "pickup", "empty_return"];

export function timelineFacts(order: DemoOrder) {
  const { transport_mode, pol, pod, etd, eta } = order.product;
  const nodes = order.nodes.flatMap((node) => {
    const zone = destinationKeys.includes(node.key) ? destinationZone(pod) : "Asia/Shanghai";
    const localDay = (timestamp: string) => zone
      ? new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(new Date(timestamp))
      : timestamp.slice(0, 10);
    const row = (key: keyof typeof names, planned: string | null, confirmed: string | null, receipt?: string) => {
      const actual = confirmed && receipt ? localDay(confirmed) : null;
      const dayDifference = planned && actual ? (Date.parse(actual) - Date.parse(planned)) / 86_400_000 : null;
      const reference = actual && receipt?.startsWith(publicReferencePrefix)
        ? customerReference(receipt.slice(publicReferencePrefix.length), order) : null;
      return { key, planned, actual, dayDifference, reference };
    };
    const parts = milestoneParts.get(node.key);
    if (parts) return parts.flatMap(({ key }) => {
      const part = node.parts?.[key];
      return part ? [row(key, null, part.confirmed_at, part.evidence_reference)] : [];
    });
    if (!Object.hasOwn(names, node.key)) return [];
    const planned = node.key === "departure" ? etd : node.key === "arrival" ? eta
      : node.scheduled_at && localDay(node.scheduled_at);
    return node.key === "departure" || node.key === "arrival" || (node.confirmed_at && node.evidence_reference)
      ? [row(node.key as keyof typeof names, planned, node.confirmed_at, node.evidence_reference)] : [];
  });
  return { mode: transport_mode, pol, pod, etd, eta, nodes };
}

export function airCustomerDraft(order: DemoOrder, air: NonNullable<DemoOrder["air"]>) {
  const state = airProgress(air);
  const { pol, pod } = order.product;
  const actual = (key: Parameters<typeof currentAirEvent>[1]) => {
    const record = currentAirEvent(air, key);
    return record.confirmed ? record.event?.actual : null;
  };
  const { departed, arrived } = state;
  const airport = air.scope === "airport";
  const pendingHandoff = !actual("terminalRelease") ||
    Boolean(air.events.importRelease && air.events.importRelease.status !== "na" && !actual("importRelease"));
  const lines: [string, string][] = [[pol + " → " + pod, pol + " → " + pod]];
  if (state.awaitingFlight) {
    lines.push(["The shipment is awaiting flight reassignment or confirmation of loading on the revised flight.",
      "本票待改配或待核实改配航班上的实际装机。"]);
  } else if (state.exportOrderConflict) {
    lines.push(["We are checking the export release and departure records before confirming shipment progress.",
      "正在核对出口放行和实际起飞凭据，运输与交付结果待确认。"]);
  } else if (arrived) {
    lines.push([`Actual arrival (ATA): ${arrived}.`, `实际到达 ATA ${arrived}。`]);
    if (pendingHandoff) lines.push(["Destination clearance or terminal release is still pending.",
      "目的站清关或货站放货仍待确认。"]);
  } else if (departed) {
    lines.push([`Actual departure (ATD): ${departed}.`, `实际起飞 ATD ${departed}。`]);
  } else {
    lines.push(actual("bookingReceipt") ? ["Booking confirmed. Actual loading and departure are pending confirmation.",
      "订舱已确认，实际装机和起飞待核。"] : ["Awaiting written booking confirmation. Actual departure is pending.",
      "待承运人书面确认订舱，实际起飞待核。"]);
  }
  // Retain the original plan internally; neither old nor unconfirmed replacement times belong in this draft.
  if (!state.awaitingFlight && !state.exportOrderConflict && !departed && air.flight.etd) lines.push([`Estimated departure (ETD): ${air.flight.etd}.`, `预计起飞 ETD ${air.flight.etd}。`]);
  if (!state.awaitingFlight && !state.exportOrderConflict && !arrived && air.flight.eta) lines.push([`Estimated arrival (ETA): ${air.flight.eta}.`, `预计到达 ETA ${air.flight.eta}。`]);
  if (state.complete && !state.awaitingFlight) lines.push(airport
    ? ["Airport handover is complete.", "机场交接已完成。"] : ["Delivery has been confirmed by POD.", "派送签收已确认。"]);
  else if (!state.awaitingFlight && arrived && state.stages.some(stage => stage.timeConflict)) {
    lines.push(["We are checking the destination records before confirming handover.", "正在核对目的站记录，交付结果待确认。"]);
  } else if (!state.awaitingFlight && arrived && !pendingHandoff && !actual(airport ? "airportHandover" : "pod")) lines.push(airport
    ? ["Airport handover is pending.", "机场交接待确认。"] : ["Delivery is pending confirmation.", "末端交付待确认。"]);
  if (air.nextUpdate && !state.complete) lines.push([`Next update by ${air.nextUpdate}.`, `下次更新时间 ${air.nextUpdate}。`]);
  return { en: lines.map(([en]) => en).join("\n"), zh: lines.map(([, zh]) => zh).join("\n") };
}

export function airReview(order: DemoOrder, air: NonNullable<DemoOrder["air"]>) {
  const state = airProgress(air);
  const recorded = state.stages.flatMap((stage) => stage.active.filter(({ confirmed }) => confirmed).map(({ label }) => label));
  const changes = air.exceptions.length;
  const outcome = state.complete ? "适用节点均已登记，物流结案。" : "物流仍待核，按本票时间线跟进未完成事项。";
  const points = [
    `本票有 ${recorded.length} 个当前有效的凭据项，登记了 ${changes} 条异常。${outcome}`,
    "逐项核对复磅、报关放行、实装和到达凭据，登记异常及交接结果。",
  ];
  const english = state.complete ? "The agreed handover is complete. Thank you."
    : "We are checking the outstanding shipment milestones and will update you once confirmed.";
  return { title: `${air.demo ? "模拟 · " : ""}空运履约复盘`, points, english, zhihu: points.join("\n\n"),
    scenario: `${air.demo ? "合成演示单 · " : ""}空运 ${order.product.pol} → ${order.product.pod}`, outcome, recorded };
}

type Facts = ReturnType<typeof timelineFacts>;
export function renderTimelineFacts(facts: Facts, language: "en" | "zh") {
  const en = language === "en";
  const route = en ? "Route " : "航线 ";
  return [route + facts.pol + " → " + facts.pod, ...facts.nodes.map(({ key, planned, actual, dayDifference, reference }) => {
    const name = names[key][en ? 1 : 0];
    const deviation = dayDifference === null ? "" : dayDifference === 0 ? (en ? " (on the planned date)" : "（与计划同日）")
      : en ? " (" + Math.abs(dayDifference) + " calendar day" + (Math.abs(dayDifference) === 1 ? "" : "s")
        + (dayDifference > 0 ? " later)" : " earlier)") : "（" + (dayDifference > 0 ? "晚 " : "早 ") + Math.abs(dayDifference) + " 天）";
    const plan = planned ? (en ? (key === "departure" ? "estimated ETD " : key === "arrival" ? "estimated ETA " : "planned ") : (key === "departure" ? "预计离港／起飞 ETD " : key === "arrival" ? "预计到达 ETA " : "计划 ")) + planned : "";
    const record = actual ? (en ? "actual " : "实际 ") + actual + deviation : (en ? "actual date pending confirmation" : "实际日期待确认");
    return name + (en ? ": " : "：") + [plan, record, reference ? (en ? "reference " : "对客凭据 ") + reference : ""].filter(Boolean).join(en ? ", " : "，") + (en ? "." : "。");
  })];
}
