import type { InquiryAnalysis } from "@/shared/schema";
import type { Precheck } from "./compliance-precheck";

function points(checks: Record<string, unknown>) {
  const entries = Object.entries(checks);
  return {
    value: entries.filter(([, met]) => met).length * 5,
    reason: entries.map(([label, met]) => label + (met ? " +5" : " 0")).join("、"),
  };
}

// Initial inquiry only. Use local evidence before any model supplementation.
export function deskDiagnosis(a: InquiryAnalysis, check: Precheck) {
  const conflict = a.weight_reconciliation?.conflict;
  const completeness = points({
    具体品名: a.cargo_items?.length || (a.commodity && a.commodity_clarity?.status !== "vague"),
    件数或柜量: !conflict && (a.pieces || a.container), 毛重: !conflict && a.gross_weight,
    尺寸或体积: !conflict && (a.dimensions || a.volume || a.packages?.length), 贸易条款: a.incoterm,
  });
  const timing = points({
    运输方式: a.transport_mode, 提货地: a.pickup_location, 起运港站: a.pol, 目的港站: a.pod,
    明确货好日: a.cargo_ready_date && !a.warnings.some(w => w.code === "ambiguous_date" || w.code === "past_schedule"),
  });
  const intent = points({
    明确询价: /\b(?:quot(?:e|ation)s?|rates?|pricing)\b|询价|报价/i.test(check.sources[0]?.text ?? ""),
    指定承运人: a.requested_carriers?.length, 提货要求: a.pickup_options?.length,
    路由或服务要求: a.routing_options?.length || a.quote_requests?.value.length || a.service_options?.value.length,
    时间要求: a.urgency || a.cargo_ready_date || a.routing_options?.some(o => o.value === "flight_schedules")
      || a.quote_requests?.value.includes("transit_time"),
  });
  // Exclude the freight block already covered above. Null entries are not due.
  const applicable = check.readiness.dimensions.slice(1).flatMap(d => d.items).filter(i => i.earned !== null);
  const earned = applicable.reduce((sum, i) => sum + (i.earned ?? 0), 0);
  const max = applicable.length * 5;
  const dimensions = {
    completeness: completeness.value, timing: timing.value, intent: intent.value,
    compliance: max ? Math.round(25 * earned / max) : 0,
  };
  return {
    dimensions, score: Object.values(dimensions).reduce((sum, value) => sum + value, 0),
    basis: {
      completeness: completeness.reason, timing: timing.reason, intent: intent.reason,
      compliance: max ? applicable.map(i => i.label + " " + i.earned).join("、") + "，合计 " + earned + "/" + max + " × 25，四舍五入" : "暂无适用证据",
    },
  };
}
