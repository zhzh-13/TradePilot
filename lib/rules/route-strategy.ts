import { z } from "zod";
import { products } from "../seed-data";
import { genericCommodityPattern } from "./inquiry-cargo";
import {
  SourcingRequestSchema, StrategyResultSchema, SupplierEntrySchema,
  type ApprovalCard, type RouteProduct, type SourcingRequest, type StrategyResult,
  type TransportMode,
} from "../../shared/schema";

const oceanAliases: Readonly<Record<string, string>> = {
  YANTIAN: "CNYTN", SHENZHEN: "CNYTN", YTN: "CNYTN", 盐田: "CNYTN", 深圳: "CNYTN",
  LOSANGELES: "USLAX", LA: "USLAX", 洛杉矶: "USLAX",
  LONGBEACH: "USLGB", LB: "USLGB", 长滩: "USLGB",
  SAVANNAH: "USSAV", SAV: "USSAV", 萨凡纳: "USSAV", 萨瓦纳: "USSAV",
  NEWYORK: "USNYC", NYC: "USNYC", NEWYORKNEWJERSEY: "USNYC", 纽约: "USNYC",
  SHANGHAI: "CNSHA", SHA: "CNSHA", 上海: "CNSHA",
  NINGBO: "CNNGB", NGB: "CNNGB", 宁波: "CNNGB",
  QINGDAO: "CNTAO", TAO: "CNTAO", 青岛: "CNTAO",
  XIAMEN: "CNXMN", XMN: "CNXMN", 厦门: "CNXMN",
  SHEKOU: "CNSHK", SHK: "CNSHK", 蛇口: "CNSHK",
  NANSHA: "CNNSA", NSA: "CNNSA", 南沙: "CNNSA",
  HONGKONG: "HKHKG", HONGKONGPORT: "HKHKG", 香港: "HKHKG",
  HOUSTON: "USHOU", 休斯敦: "USHOU", SEATTLE: "USSEA", 西雅图: "USSEA",
  OAKLAND: "USOAK", 奥克兰: "USOAK", NORFOLK: "USORF", 诺福克: "USORF",
  CHARLESTON: "USCHS", 查尔斯顿: "USCHS",
};
const airAliases: Readonly<Record<string, string>> = {
  SHENZHEN: "SZX", SHENZHENAIRPORT: "SZX", SHENZHENBAOAN: "SZX",
  SHENZHENBAOANINTERNATIONALAIRPORT: "SZX", 深圳: "SZX", 深圳宝安机场: "SZX",
  HONGKONG: "HKG", HONGKONGAIRPORT: "HKG", HONGKONGINTERNATIONALAIRPORT: "HKG", 香港: "HKG",
  LOSANGELES: "LAX", LA: "LAX", LOSANGELESAIRPORT: "LAX", LOSANGELESINTERNATIONALAIRPORT: "LAX", 洛杉矶: "LAX",
  SAVANNAH: "SAV", LONGBEACH: "LGB",
  SHANGHAIPUDONG: "PVG", SHANGHAIPUDONGAIRPORT: "PVG", 上海浦东: "PVG", 浦东机场: "PVG",
  SHANGHAIHONGQIAO: "SHA", 上海虹桥: "SHA", GUANGZHOU: "CAN", GUANGZHOUBAIYUN: "CAN",
  广州: "CAN", 广州白云机场: "CAN", QINGDAO: "TAO", NINGBO: "NGB", XIAMEN: "XMN",
  JOHNFKENNEDYAIRPORT: "JFK", JOHNFKENNEDYINTERNATIONALAIRPORT: "JFK",
};
const oceanCode = /^[A-Z]{2}[A-Z2-9]{3}$/;
const airCode = /^[A-Z]{3}$/;
const chinaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
const isoDate = z.iso.date();

export function normalizeTerminalCode(raw: string, mode?: TransportMode): string | null {
  const key = raw.normalize("NFKC").trim().toUpperCase().replace(/[\s.,'’/()_-]/g, "");
  if (mode === "ocean") return oceanAliases[key] ?? (oceanCode.test(key) ? key : null);
  if (mode === "air") return airAliases[key] ?? (airCode.test(key) ? key : null);
  return oceanAliases[key] ?? airAliases[key] ?? (oceanCode.test(key) || airCode.test(key) ? key : null);
}

export type RouteStrategyInput = Pick<SourcingRequest, "transport_mode" | "pol"> &
  Partial<Omit<SourcingRequest, "transport_mode" | "pol" | "pod" | "fee_breakdown">> & {
    pod: string | readonly string[];
    unit_type?: string;
    externalRoutes?: readonly RouteProduct[];
    asOf?: string;
    customer_profile?: ApprovalCard["customer_profile"];
    expected_monthly_units?: number | null;
    price_pressure?: boolean;
    requested_quote_usd?: number;
  };

export const customerChecks = {
  high_potential_direct: "核实直客身份、实际出货计划及预计月度货量。",
  existing: "核对历史货量、履约回款记录及本票维护价值。",
  price_shopper: "核对同行报价的费用范围与实单承诺，单次比价不发起成本价特批。",
  unverified: "先核实订舱方身份、实单货好日与后续货量，再提交特批。",
} satisfies Record<ApprovalCard["customer_profile"], string>;

export function negotiationReply(profile: ApprovalCard["customer_profile"]) {
  return profile === "price_shopper"
    ? "Please confirm the cargo-ready date and which charges are included in the comparison."
    : "We can review first-shipment support once the cargo-ready date and expected volume are confirmed.";
}

const fees = {
  ocean: ["海运费及适用附加费（BAF／PSS）", "起运港 THC／DOC", "目的港码头／文件费及 Chassis 适用性", "Free D&D、超期费率及起算口径"],
  air: ["基础运费与 CW 重量档", "燃油及安检", "起运／目的机场操作费", "特殊货及提送货费用"],
} satisfies Record<TransportMode, string[]>;

export function normalizeContainer(raw?: string) {
  const code = raw?.toUpperCase().replace(/[\s'’]/g, "").replace(/HC$/, "HQ").replace(/(?:DC|DV)$/, "GP");
  return code && /^(?:(?:20|40|45)(?:GP|HQ|RF|RH|OT|FR|TK)|LCL)$/.test(code) ? code : null;
}

export function normalizeAirTier(raw: string) {
  const tier = raw.match(/^\+\s*(\d+(?:\.\d+)?)\s*kg$/i);
  return tier && Number(tier[1]) > 0 ? `+${Number(tier[1])}kg` : null;
}

function matchesUnit(route: RouteProduct, input: RouteStrategyInput, box: string | null) {
  if (route.transport_mode === "ocean") {
    const specified = input.container?.unit_type || input.unit_type;
    return !specified || (box !== null && normalizeContainer(route.unit_type) === box);
  }
  const threshold = route.unit_type.match(/^\+\s*(\d+(?:\.\d+)?)\s*kg$/i);
  return !threshold || (input.chargeable_weight_kg ?? 0) >= Number(threshold[1]);
}

export function sourcingCommodity(commodity?: string) {
  const normalized = commodity?.normalize("NFKC").replace(/\S+@\S+|\b(?:https?:\/\/|www\.)\S+/gi, " ");
  return normalized?.match(genericCommodityPattern)?.[0]
    ?? normalized?.match(/网络交换机|无线路由器|路由器|蓝牙耳机|电子元件|工业设备|消费电子|锂离子电池|印刷电路板|家具|服装|棉线/)?.[0]
    ?? "Commodity to be confirmed";
}

function sourcingReadyDate(raw: string | null) {
  return raw && /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:next|this) (?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) \d{1,2}(?:,? \d{4})?)$/i.test(raw) ? raw : null;
}

export function canReleaseQuote(quoteUsd: number, costFloorUsd: number | null, supervisorAuthorized = false): boolean {
  return Number.isFinite(quoteUsd) && costFloorUsd !== null && Number.isFinite(costFloorUsd) && costFloorUsd >= 0
    && (quoteUsd > costFloorUsd || (quoteUsd === costFloorUsd && supervisorAuthorized));
}

export function evaluateRouteStrategy(input: RouteStrategyInput): StrategyResult[] {
  const transport_mode = input.transport_mode;
  const pol = normalizeTerminalCode(input.pol, transport_mode);
  if (!pol) return [];
  const requestedPODs = typeof input.pod === "string" ? [input.pod] : input.pod;
  const destinations = [...new Set(requestedPODs.map((pod) => normalizeTerminalCode(pod, transport_mode)))];
  const asOf = isoDate.parse(input.asOf ?? chinaDate.format(new Date()));
  const ready = input.cargo_ready_date?.trim() || null;
  const confirmedReady = isoDate.safeParse(ready);
  const earliestCutoff = confirmedReady.success && confirmedReady.data > asOf ? confirmedReady.data : asOf;
  const target = isoDate.safeParse(input.target_cut_off);
  const box = normalizeContainer(input.container?.unit_type ?? input.unit_type);
  const external = (input.externalRoutes ?? []).flatMap((route) => {
    const parsed = SupplierEntrySchema.safeParse(route);
    return parsed.success ? [parsed.data] : [];
  });
  const tierRank = { own_advantage: 0, external_partner: 1, standard_high_cost: 2 };
  const candidates = [...products, ...external].filter((route) =>
    route.transport_mode === transport_mode && route.pol === pol
    && route.valid_until >= asOf && route.cut_off >= earliestCutoff
    && (!target.success || route.cut_off <= target.data) && matchesUnit(route, input, box)
  ).sort((a, b) => Number(a.cost_floor_usd === null) - Number(b.cost_floor_usd === null)
    || tierRank[a.resource_tier] - tierRank[b.resource_tier]
    || a.transit_days - b.transit_days || a.guide_quote_usd - b.guide_quote_usd
    || a.etd.localeCompare(b.etd) || a.id.localeCompare(b.id));

  return destinations.flatMap((pod): StrategyResult[] => {
    if (!pod || pol === pod) return [];
    const lane = { transport_mode, pol, pod };
    const exact = candidates.filter((route) => route.pod === pod);
    const primary = exact[0];
    if (!primary) {
      const request = SourcingRequestSchema.shape;
      return [StrategyResultSchema.parse({
        ...lane, mode: "外部供应商整合模式",
        customer_reply_en: "We're checking available routing and will follow up with the sailing or flight and charge breakdown.",
        // Project approved fields only, and scrub contact details from the commodity description.
        sourcing_request: {
          ...lane,
          commodity: sourcingCommodity(input.commodity),
          hs6_candidates: (input.hs6_candidates ?? []).filter((hs) => /^\d{6}$/.test(hs)),
          container: box
            ? request.container.safeParse({ quantity: input.container?.quantity, unit_type: box }).data ?? null : null,
          pieces: request.pieces.safeParse(input.pieces).data ?? null,
          gross_weight: request.gross_weight.safeParse(input.gross_weight).data ?? null,
          dimensions: request.dimensions.safeParse(input.dimensions).data ?? null,
          volume: request.volume.safeParse(input.volume).data ?? null,
          chargeable_weight_kg: request.chargeable_weight_kg.safeParse(input.chargeable_weight_kg).data ?? null,
          cargo_ready_date: sourcingReadyDate(ready),
          target_cut_off: target.data ?? null,
          fee_breakdown: fees[transport_mode],
        },
      })];
    }
    const conditional = "subject to space & rate confirmation";
    if (primary.resource_tier === "standard_high_cost" || input.price_pressure
      || (input.requested_quote_usd !== undefined && input.requested_quote_usd < primary.guide_quote_usd)) {
      const customer_profile = input.customer_profile ?? "unverified";
      return [StrategyResultSchema.parse({
        ...lane, mode: "成本价维护评估与特批模式", evaluated_product: primary,
        customer_reply_en: negotiationReply(customer_profile),
        customer_checks: [
          customerChecks[customer_profile], "核对同行报价是否同箱型或重量档、同费用范围，以及可见附加费。",
          "确认货好日、对应船期和报价有效期。按单柜或每 kg CW 的实际报价口径比对底价。",
        ],
        approval_card: customer_profile === "price_shopper" || primary.cost_floor_usd === null ? null : {
          product_id: primary.id, customer_profile,
          expected_monthly_units: input.expected_monthly_units ?? null,
          cargo_ready_date: ready, sailing_etd: primary.etd,
          guide_quote_usd: primary.guide_quote_usd, cost_floor_usd: primary.cost_floor_usd,
          first_shipment_only: true, supervisor_approval: "pending",
          rationale: customerChecks[customer_profile],
        },
        floor_guard: { lock_below_floor: true, at_floor_requires_supervisor_approval: true },
      })];
    }
    if (primary.resource_tier === "external_partner") {
      return [StrategyResultSchema.parse({
        ...lane, mode: "外部合作资源命中模式", primary, alternatives: exact.slice(1),
        customer_reply_en: `We have a routing option and will reconfirm space and the applicable charges, ${conditional}.`,
      })];
    }
    const nearby: Record<string, string> = { USLAX: "USLGB", USLGB: "USLAX" };
    const nearbyAdvantage = transport_mode === "ocean" ? candidates.find((route) =>
      route.pod === nearby[pod] && route.resource_tier === "own_advantage"
      && route.unit_type === primary.unit_type && route.guide_quote_usd < primary.guide_quote_usd
    ) : undefined;
    return [StrategyResultSchema.parse({
      ...lane, mode: "优势直配模式", primary,
      alternatives: [...exact.slice(1), ...(nearbyAdvantage ? [nearbyAdvantage] : [])],
      customer_reply_en: primary.cost_floor_usd === null
        ? "We can check routing, schedule and transit with the carrier. All options are subject to space and rate confirmation."
        : [
          transport_mode === "air" ? `We can check a contract flight option with an estimated ${primary.transit_days}-day transit.`
            : `We can check a contract sailing with an estimated ${primary.transit_days}-day port-to-port transit.`,
          primary.advantage_tags.some((tag) => /直航|直飞/.test(tag)) && "Direct service is available to check.",
          primary.advantage_tags.some((tag) => /合约舱位|固定包板/.test(tag)) && "We will reconfirm the contract space allocation.",
          primary.advantage_tags.includes("目的港合并免 D&D 14 天") && "The option includes 14 days of combined destination demurrage and detention, subject to the booking terms.",
          `All options are ${conditional}.`,
        ].filter(Boolean).join(" "),
    })];
  });
}
