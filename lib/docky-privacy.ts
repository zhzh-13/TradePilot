import { z } from "zod";
import { InquiryWarningCodeSchema, RiskCheckSchema, SimulatorStageSchema, SimulatorStateSchema, TransportModeSchema } from "@/shared/schema";
import { AIR_MILESTONE_TEMPLATES, OCEAN_MILESTONE_TEMPLATES } from "@/lib/rules/ocean-milestones";
import type { Operation } from "@/lib/state-machine";

export const dockyRoutes = ["home", "desk", "simulator", "hub", "timeline"] as const;
export type DockyRoute = typeof dockyRoutes[number];
export const dockyMissingFields = [
  "运输方式", "空运或快递报价范围", "起运港／机场", "目的港／机场", "派送地址", "品名", "件数",
  "总毛重及单位", "单件尺寸及单位", "体积", "整柜或拼箱", "箱型与箱量", "明确的货好日",
  "贸易条款及交接地点", "提货地址", "堆叠属性", "无线、锂电池及磁性属性", "ISF 申报责任方",
] as const;
export const dockyNodeKeys = new Set<string>([
  ...OCEAN_MILESTONE_TEMPLATES.map(({ key }) => key), ...AIR_MILESTONE_TEMPLATES.map(({ key }) => key), "isf",
]);
export const dockyReadyDate = /^(?:[\d年月日／/ .-]{1,24}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.? \d{1,2}(?:,? \d{4})?)$/i;
export const dockyIncoterm = /^(?:EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)$/i;

export function redactDockyText(value: string) {
  return value.normalize("NFKC")
    .replace(/(?:https?:\/\/|www\.)[^\s，。；]+|[\p{L}\p{N}_.+%-]+@[\p{L}\p{N}_.-]+\.[\p{L}\p{N}_-]+/giu, "[已隐藏]")
    .replace(/(?:订单(?:号|编号)|订舱号|运单号|提单号|审批(?:内码|编号)|(?:order|booking|tracking|shipment)[\s_-]*(?:id|no\.?|number)\b)["']?\s*[:：#]?\s*["']?[a-z\d][\w-]*/gi, "[已隐藏]")
    .replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi, "[已隐藏]");
}

const count = z.number().int().nonnegative();
const measure = z.number().positive();
const terminal = z.string().regex(/^(?:[A-Z]{3}|[A-Z]{2}[A-Z2-9]{3})$/);
const size = z.tuple([measure, measure, measure, z.enum(["cm", "in"])]);
export const simulatorProgressSchema = z.object({
  stage: SimulatorStageSchema,
  exercise: z.enum(["guide", "approval"]),
  missing_fields: z.array(z.enum(["pieces", "gross_weight", "volume", "cargo_ready_date", "incoterm", "special_cargo", "isf_filer"])).max(7),
  available_operations: z.array(z.enum([
    "packing_reviewed", "earlier_search_result", "rate_verified", "approval_returned", "carrier_ack", "carrier_check",
  ] as const satisfies readonly Operation[])).max(6),
  blocked_code: SimulatorStateSchema.shape.blocked_attempts.element.shape.code.nullable(),
  booking_status: z.enum(["none", "instructed", "pending", "confirmed", "sent"]),
}).strict();
export type SimulatorDockyProgress = z.infer<typeof simulatorProgressSchema>;
const contextSchemas = {
  desk: z.object({
    transport_mode: TransportModeSchema.optional(), ocean_load: z.enum(["fcl", "lcl"]).optional(),
    pol: terminal.optional(), pod: z.array(terminal).max(5).optional(),
    commodity: z.string().max(160).transform(redactDockyText).optional(), pieces: count.optional(),
    gross_weight: z.tuple([measure, z.enum(["kg", "lb"])]).optional(), dimensions: size.optional(),
    dimension_groups: z.array(z.tuple([count, size])).max(8).optional(),
    volume: z.tuple([measure, z.enum(["cbm", "cft"])]).optional(),
    cargo_ready_date: z.string().regex(dockyReadyDate).optional(), incoterm: z.string().regex(dockyIncoterm).optional(),
    missing_fields: z.array(z.enum(dockyMissingFields)).optional(), warnings: z.array(InquiryWarningCodeSchema).optional(),
    risk: RiskCheckSchema.shape.level.optional(), score: count.max(100).optional(),
  }),
  hub: z.object({
    localRoutes: count, localKnowledgeCards: count,
    lanes: z.array(z.string().regex(/^(?:[A-Z]{3}|[A-Z]{2}[A-Z2-9]{3}) \/ (?:[A-Z]{3}|[A-Z]{2}[A-Z2-9]{3}) \/ (?:air|ocean)$/)).max(30),
  }),
  timeline: z.object({
    orderCount: count, mode: TransportModeSchema.optional(), nodes: z.array(z.object({
      key: z.string().refine((key) => dockyNodeKeys.has(key)),
      state: z.enum(["confirmed", "partial", "planned", "pending"]),
      pending: z.array(z.enum(["isf", "ams", "pickup", "empty_return"])).optional(),
    })).optional(),
  }),
  simulator: simulatorProgressSchema,
};

export function safeDockySummary(route: DockyRoute, value: string) {
  if (route === "home") return "";
  if (route === "simulator" && !value.trim()) return "沙盘合规规则：先核对货况和所缺资料，再给方案。核实费用范围和有效期后才可报价，舱位与班期须有承运人书面回执。";
  try {
    const parsed = contextSchemas[route].safeParse(JSON.parse(value));
    return parsed.success ? JSON.stringify(parsed.data) : "";
  } catch {
    return "";
  }
}
