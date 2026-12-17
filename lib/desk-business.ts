import { z } from "zod";
import { hasUnverifiedCustomerCommitment } from "./customer-commitments";
import type { ApprovalCard, InquiryAnalysis, RouteProduct, SourcingRequest, StrategyResult, TransportMode } from "../shared/schema";
import { canReleaseQuote, evaluateRouteStrategy, normalizeAirTier, normalizeContainer, normalizeTerminalCode, sourcingCommodity } from "./rules/route-strategy";
import { freightRates, simulatorIntent } from "./simulator-intent";

export function deskStrategies(analysis: InquiryAnalysis, email: string, externalRoutes: RouteProduct[], asOf?: string) {
  const mode = analysis.transport_mode?.value;
  const origin = analysis.pol?.value;
  const pod = analysis.pod?.value;
  if (!mode || !origin || !pod || (mode === "ocean" && !analysis.container)
    || analysis.warnings.some(({ code }) => code === "transport_conflict" || code === "origin_options" || code === "destination_conflict")) return [];

  const ready = analysis.cargo_ready_date?.value;
  const declaredCutoff = email.match(/\b(?:latest|target)\s+(?:CY\s+)?cut[- ]?off(?:\s+date)?\s*[:：]?\s*(\d{4}-\d{2}-\d{2})\b/i)?.[1];
  const targetPrice = email.match(/\b(?:target (?:rate|price)|our budget|can you (?:offer|do))\s*(?:is\s+|[:：]\s*)?(?:USD\s*|US\$\s*|\$\s*)(\d+(?:,\d{3})*(?:\.\d+)?)/i)?.[1];
  return evaluateRouteStrategy({
    transport_mode: mode, pol: origin, pod, asOf, externalRoutes, commodity: analysis.commodity?.value,
    hs6_candidates: analysis.hs6_candidates?.value,
    container: analysis.container?.value, pieces: analysis.pieces?.value, gross_weight: analysis.gross_weight?.value,
    dimensions: analysis.dimensions?.value, volume: analysis.volume?.value, chargeable_weight_kg: analysis.chargeable_weight_kg?.value,
    cargo_ready_date: ready, target_cut_off: declaredCutoff,
    requested_quote_usd: targetPrice ? Number(targetPrice.replaceAll(",", "")) : undefined,
    price_pressure: /\b(?:another|competing|other) (?:forwarder|broker)|(?:match|beat) (?:their|the|this) (?:rate|price)|(?:lower|better) (?:rate|price)|too expensive|压价|降价|比价/i.test(email),
  });
}

export function routeOptions(strategy: StrategyResult): RouteProduct[] {
  if (strategy.mode === "外部供应商整合模式") return [];
  if (strategy.mode === "成本价维护评估与特批模式") return [strategy.evaluated_product];
  return [strategy.primary, ...strategy.alternatives];
}

export function sourcingText(request: SourcingRequest, genericCommodity = request.commodity) {
  const { transport_mode, pol, pod, hs6_candidates, container, pieces, gross_weight, dimensions, volume,
    chargeable_weight_kg, cargo_ready_date, target_cut_off, fee_breakdown } = request;
  return [
    "脱敏外部同行询价单", `${transport_mode === "ocean" ? "海运" : "空运"} ${pol} → ${pod}`,
    `通用品名 ${sourcingCommodity(genericCommodity)}`,
    hs6_candidates.length ? `HS6 候选 ${hs6_candidates.join(" / ")}` : null,
    container && `规格 ${container.quantity} × ${container.unit_type}`, pieces && `件数 ${pieces}`,
    gross_weight && `总毛重 ${gross_weight.amount} ${gross_weight.unit}`,
    dimensions && `单件尺寸 ${dimensions.length} × ${dimensions.width} × ${dimensions.height} ${dimensions.unit}`,
    volume && `总体积 ${volume.amount} ${volume.unit}`, chargeable_weight_kg && `参考计费重 ${chargeable_weight_kg} kg`,
    cargo_ready_date && `货好日 ${cargo_ready_date}${z.iso.date().safeParse(cargo_ready_date).success ? "" : "（待确认）"}`,
    target_cut_off && `目标截关 ${target_cut_off}`,
    `请回复船期／航班、舱位、截关／交仓、有效期和以下费用分项\n${fee_breakdown.map((fee) => `- ${fee}`).join("\n")}`,
  ].filter(Boolean).join("\n");
}

export type RoutePrefill = { transport_mode: TransportMode; pol: string; pod: string; unit_type: string; cw?: number };

export function routePrefill(query: Record<string, string | string[] | undefined>): RoutePrefill | undefined {
  const { mode, pol, pod, unit, cw } = query;
  if ((mode !== "ocean" && mode !== "air") || typeof pol !== "string" || typeof pod !== "string") return;
  const origin = normalizeTerminalCode(pol, mode);
  const destination = normalizeTerminalCode(pod, mode);
  if (!origin || !destination || origin === destination) return;
  const unit_type = typeof unit === "string" ? (mode === "ocean" ? normalizeContainer(unit) : normalizeAirTier(unit)) : null;
  const weight = typeof cw === "string" ? Number(cw) : 0;
  return { transport_mode: mode, pol: origin, pod: destination, unit_type: unit_type ?? "", cw: mode === "air" && Number.isFinite(weight) && weight > 0 ? weight : undefined };
}

export function arrivalDate(etd: string, days: number) {
  if (!z.iso.date().safeParse(etd).success || !Number.isInteger(days) || days < 1) return "";
  const result = new Date(`${etd}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return Number.isFinite(result.getTime()) ? result.toISOString().slice(0, 10) : "";
}

export type FirstShipmentApproval = ApprovalCard & { inquiryId: string; reference?: string };

export function matchingApproval(record: FirstShipmentApproval | undefined, inquiryId: string, product: RouteProduct, ready?: string) {
  return Boolean(record?.inquiryId === inquiryId && record.first_shipment_only && z.iso.date().safeParse(ready).success
    && record.product_id === product.id && record.cargo_ready_date === ready && record.sailing_etd === product.etd
    && record.cost_floor_usd === product.cost_floor_usd && record.guide_quote_usd === product.guide_quote_usd);
}

export function approvedFirstShipment(record?: FirstShipmentApproval) {
  return Boolean(record?.supervisor_approval === "approved" && record.reference?.trim());
}

function containsInternalId(text: string, value: string) {
  const id = value.normalize("NFKC").trim().toLowerCase();
  if (!id) return false;
  if (!/^[a-z0-9]+$/.test(id)) return text.toLowerCase().includes(id);
  return new RegExp(`\\b${id}\\b`, "i").test(text);
}

export function customerCopyIssue(text: string, strategies: StrategyResult[], externalRoutes: RouteProduct[],
  inquiryId: string, ready: string | undefined, approvals: FirstShipmentApproval[]) {
  const normalized = text.normalize("NFKC");
  const options = strategies.flatMap((strategy) => routeOptions(strategy));
  const containsCode = [...options, ...externalRoutes].some(({ id, supplier_code }) => containsInternalId(normalized, id)
    || (supplier_code && containsInternalId(normalized, supplier_code)));
  const containsReference = approvals.some(({ reference }) => reference && containsInternalId(normalized, reference));
  if (containsCode || containsReference || simulatorIntent(normalized).internalDisclosure
    || /\b(?:supplier code|approval (?:record|reference|card)|manager approv(?:al|ed))\b|供应商代号|底价|特批|审批|主管批准/i.test(normalized)) {
    return "草稿包含内部信息，请删除后再复制。";
  }

  if (hasUnverifiedCustomerCommitment(normalized)) {
    return "草稿包含未经核实的税费、清关或运输承诺，请改为待核实表述后再复制。";
  }

  const clauses = normalized.split(/[!?。！？；;\n]|\.(?=\s|$)/);
  for (const clause of clauses) {
    const rates = freightRates(clause);
    if (!rates.length) continue;
    const dated = options.filter(({ pol, pod, etd }) => clause.includes(`${pol} → ${pod}`) && clause.includes(etd));
    const scoped = dated.length ? dated : options;
    if (!scoped.length) return "当前没有有效航线，请删除运价或重新核验航线后再复制。";
    for (const rate of rates) {
      const comparable = scoped.filter((product) => !rate.unit || (product.transport_mode === "air"
        ? rate.unit === "KG" : rate.unit === product.unit_type || /^(?:CONTAINERS?|柜)$/.test(rate.unit)));
      if (!comparable.length || rate.currency === "other" || comparable.some((product) => {
        const record = approvals.find((item) => matchingApproval(item, inquiryId, product, ready));
        const sameSailing = dated.length === 1 && new Set(clause.match(/\b\d{4}-\d{2}-\d{2}\b/g)).size === 1
          && !/\b(?:next|different|new) (?:sailing|flight)\b|下一班|改船|更换航班/i.test(clause);
        const authorized = sameSailing && rate.currency === "USD" && Boolean(rate.unit) && approvedFirstShipment(record);
        return record?.supervisor_approval === "pending" || !canReleaseQuote(rate.amount, product.cost_floor_usd, authorized);
      })) return "运价未通过本票底价或计价口径校验，请核对航线、币种、规格及已批准的船期。";
    }
  }
  return "";
}
