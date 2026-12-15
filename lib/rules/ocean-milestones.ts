import { DemoOrderSchema, type DemoOrder, type RouteProduct } from "../../shared/schema";

export const OCEAN_MILESTONE_TEMPLATES = [
  { key: "booking", label: "订舱确认 / S/O Released" },
  { key: "empty_pickup", label: "提空装柜" },
  { key: "isf_ams", label: "ISF 10+2 及 AMS 舱单申报" },
  { key: "cutoff", label: "截 SI / VGM / 重柜进港 CY Cut-off" },
  { key: "departure", label: "起运港离港开船 ETD" },
  { key: "arrival", label: "目的港卸船到港 ETA" },
  { key: "delivery_empty_return", label: "清关提柜与免期内还空（如获批 14 天 Free D&D）" },
] as const;

export const AIR_MILESTONE_TEMPLATES = [
  { key: "booking", label: "订舱配舱" },
  { key: "cargo_acceptance", label: "入仓、安检与出口放行" },
  { key: "departure", label: "运单、交单与实际起飞" },
  { key: "arrival", label: "落地、清关与放货" },
  { key: "delivery", label: "交付与结案" },
] as const;

const dayMs = 24 * 60 * 60 * 1000;
const originTime = (day: string, time: string) => day + "T" + time + ":00+08:00";

function shiftDate(day: string, days: number) {
  return new Date(Date.parse(day) + days * dayMs).toISOString().slice(0, 10);
}

export function destinationZone(pod: string) {
  return /^(?:USNYC|USSAV|USORF|USCHS|USMIA|USEWR|USBOS|USPHL|USBAL|JFK|EWR|ATL|MIA|BOS|PHL|IAD|BWI|CLT|DTW|FLL|MCO)$/.test(pod)
    ? "America/New_York" : /^(?:USHOU|ORD|DFW|IAH|HOU|MEM|MSP|STL|BNA|MSY)$/.test(pod)
      ? "America/Chicago" : /^(?:USLAX|USLGB|USOAK|USSEA|USTIW|USPDX|USSFO|LAX|LGB|SFO|SEA|OAK|PDX|SAN|LAS)$/.test(pod)
        ? "America/Los_Angeles" : undefined;
}

function destinationTime(pod: string, day: string, time: string) {
  const zone = destinationZone(pod);
  if (!zone) return null;
  const localOffset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(new Date(day + "T23:00:00Z")).find(({ type }) => type === "timeZoneName")?.value;
  return day + "T" + time + ":00" + (localOffset?.slice(3) || "+00:00");
}

export function buildOceanDemoOrder(
  product: RouteProduct,
  options?: { orderId?: string; confirmedAt?: string },
): DemoOrder {
  const ocean = product.transport_mode === "ocean";
  const cutoff = originTime(product.cut_off, ocean ? "18:00" : "09:00");
  const departure = originTime(product.etd, "12:00");
  const arrival = destinationTime(product.pod, product.eta, "09:00");
  const confirmedAt = DemoOrderSchema.shape.confirmed_at.parse(options?.confirmedAt
    ?? originTime(shiftDate(product.cut_off, ocean ? -3 : -1), "09:00"));
  let times: (string | null)[];

  if (ocean) {
    const plannedPickup = originTime(shiftDate(product.cut_off, -2), "09:00");
    const pickup = Date.parse(plannedPickup) < Date.parse(confirmedAt) ? confirmedAt : plannedPickup;
    const twoDatesBeforeDeparture = shiftDate(product.etd, -2);
    // An earlier CY cut-off also brings the target filing time forward.
    const filingDay = twoDatesBeforeDeparture < product.cut_off ? twoDatesBeforeDeparture : product.cut_off;
    const plannedFiling = originTime(filingDay, "17:00");
    const filing = Date.parse(plannedFiling) < Date.parse(pickup) ? pickup : plannedFiling;
    if (Date.parse(filing) >= Date.parse(cutoff) || Date.parse(departure) - Date.parse(filing) < dayMs) {
      throw new RangeError("该船期已无法安排截关前且计划开船至少 24 小时前申报，请复核船期及实际装船时间。");
    }
    times = [confirmedAt, pickup, filing, cutoff, departure, arrival,
      destinationTime(product.pod, shiftDate(product.eta, 4), "16:00")];
  } else {
    times = [confirmedAt, cutoff, departure, arrival,
      destinationTime(product.pod, shiftDate(product.eta, 1), "16:00")];
  }

  const known = times.flatMap((time) => time ? [Date.parse(time)] : []);
  if (known.some((time, index) => index > 0 && time < known[index - 1])) {
    throw new RangeError("成交、截单、起运或到达时间倒挂，请复核当前航次或航班。");
  }
  return DemoOrderSchema.parse({
    id: options?.orderId ?? `demo-${product.id}-${Date.parse(confirmedAt)}`,
    product,
    confirmed_at: confirmedAt,
    nodes: (ocean ? OCEAN_MILESTONE_TEMPLATES : AIR_MILESTONE_TEMPLATES).map((template, index) => ({
      ...template,
      scheduled_at: times[index],
      // The desk records a sale; the carrier's booking receipt is confirmed in the timeline.
      confirmed_at: null,
    })),
  });
}
