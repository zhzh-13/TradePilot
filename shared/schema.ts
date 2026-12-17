import { z } from "zod";
import { AirFulfillmentSchema } from "./air-fulfillment";

const text = z.string().trim().min(1);
const date = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });
const portCode = z.string().regex(/^[A-Z]{2}[A-Z2-9]{3}$/);
const airportCode = z.string().regex(/^[A-Z]{3}$/);
const terminalCode = z.union([portCode, airportCode]);
const hs6 = z.string().regex(/^\d{6}$/);
const count = z.number().int().positive();
const quantity = z.number().positive();
const usd = z.number().nonnegative();

const complianceEntry = z.object({
  id: z.string().regex(/^(?:US-C?\d{2}|CN-(?:L)?\d{2})$/),
  title: text, agency: text, jurisdiction: z.enum(["US", "CN"]), citation: text, summary: text,
  review_status: z.enum(["approved_public", "needs_source_doc", "investigation_lead"]),
  as_of_date: date, official_sources: z.array(z.object({ label: text, url: z.url({ protocol: /^https$/ }) })).min(1),
  applicability: text.optional(), exceptions: text.nullish(), version_notes: text.optional(),
  published_on: text.nullish(), effective_from: text.nullish(), effective_until: text.nullish(),
  timezone: text.nullish(), boundary: text.nullish(), actor: text.optional(), event_status: text.optional(),
  internal_record: text.optional(),
});
export const ComplianceKnowledgeSchema = z.object({
  as_of_date: date, policies: z.array(complianceEntry).min(10), laws: z.array(complianceEntry).length(3),
  cases: z.array(complianceEntry).min(10),
  rules: z.array(z.object({
    id: z.string().regex(/^TP-R\d{2}$/), version: z.enum(["kb_v1", "ext_v1"]), owner: text,
    restricted: text, condition: text, exceptions: text, next_step: text,
    question: z.object({ en: text, zh: text }), source_refs: z.array(text),
  })).min(12),
}).refine(kb => {
  const ids = [...kb.policies, ...kb.laws, ...kb.cases, ...kb.rules].map(entry => entry.id);
  return new Set(ids).size === ids.length;
}, "合规条目 ID 必须唯一");

export const TransportModeSchema = z.enum(["ocean", "air"]);
export type TransportMode = z.infer<typeof TransportModeSchema>;

export const InquiryStatusSchema = z.enum(["new", "clarifying", "sourcing", "quoted", "won", "lost", "duplicate"]);
export type InquiryStatus = z.infer<typeof InquiryStatusSchema>;

export const InquiryInputSchema = z.object({
  id: text.optional(),
  status: InquiryStatusSchema.optional(),
  created_at: timestamp.optional(),
  subject: text.optional(),
  body: z.string().min(1).max(20000).refine((body) => body.trim().length > 0),
  from: text.optional(),
  reply_to: text.optional(),
});
export type InquiryInput = z.infer<typeof InquiryInputSchema>;

export const InquirySampleSchema = InquiryInputSchema.extend({
  id: text,
  title: text,
  scenario: z.enum(["west_coast", "savannah_sourcing", "urgent_price_pressure", "payment_risk"]),
  source_label: z.literal("真实改写"),
  source_note: text,
  subject: text,
  from: text,
}).strict();
export type InquirySample = z.infer<typeof InquirySampleSchema>;

const evidence = <T extends z.ZodType>(value: T) => z.object({
  value,
  evidence_text: z.string().min(1),
}).nullable();

const grossWeight = z.object({ amount: quantity, unit: z.enum(["kg", "lb"]) });
const volume = z.object({ amount: quantity, unit: z.enum(["cbm", "cft"]) });
const dimensions = z.object({
  length: quantity,
  width: quantity,
  height: quantity,
  unit: z.enum(["cm", "in"]),
});
const container = z.object({ quantity: count, unit_type: text });

export const InquiryDetailsSchema = z.object({
  pickup_location: evidence(text.max(500)).optional(),
  destination_location: evidence(text.max(160)).optional(),
  stackable: evidence(z.boolean()).optional(),
  service_options: evidence(z.array(z.enum(["air", "courier", "ocean"])).min(1)).optional(),
  ocean_load: evidence(z.enum(["fcl", "lcl"])).optional(),
  quote_requests: evidence(z.array(z.enum(["transit_time", "routing", "vessel", "rate_match", "space", "direct_flight"])).min(1)).optional(),
});

const inquiryFields = z.object({
  transport_mode: evidence(TransportModeSchema),
  pol: evidence(terminalCode),
  pod: evidence(z.array(terminalCode).min(1)),
  customer: evidence(text),
  commodity: evidence(text),
  hs6_candidates: evidence(z.array(hs6).min(1)),
  pieces: evidence(count),
  gross_weight: evidence(grossWeight),
  dimensions: evidence(dimensions),
  volume: evidence(volume),
  container: evidence(container),
  chargeable_weight_kg: evidence(quantity),
  cargo_ready_date: evidence(text),
  incoterm: evidence(text),
  urgency: evidence(text),
  isf_filer: evidence(text),
  special_cargo: evidence(text),
  additional_requirements: evidence(text),
});

const shipmentTotals = z.object({
  pieces: count.optional(), gross_weight_kg: quantity.optional(), volume_cbm: quantity.optional(), evidence_text: text,
});
export const CargoItemSchema = z.object({
  line_id: text, item_key: text.optional(), raw_name: text, specs: text.optional(), quantity: quantity.optional(), unit: text.optional(),
  origin: text.nullish(), category: text, subcategory: text, classification_source: z.enum(["local", "ai"]),
  transport_tags: z.array(text).optional(), risk_status: z.enum(["pending", "evidence_review", "verified"]),
  evidence: z.object({ source: text, page: count.optional(), quote: text }),
});

export const InquiryWarningCodeSchema = z.enum([
  "vague_commodity", "hs_code_review",
  "pickup_transfer", "destination_conflict", "importer_address",
  "ambiguous_date", "imperial_units", "fcc", "air_chargeable_weight", "battery_magnetism", "isf",
  "transport_conflict", "origin_options", "destination_area", "packing_confirmation", "packing_mismatch", "past_schedule", "stackability_conflict",
]);
export const InquiryAnalysisSchema = inquiryFields.extend({
  ...InquiryDetailsSchema.shape,
  requested_carriers: z.array(z.object({ code: text, evidence_text: text, status: z.literal("requested") })).optional(),
  alternate_pols: z.array(evidence(airportCode).unwrap()).optional(),
  pickup_options: z.array(z.object({ kind: z.enum(["dedicated", "standard"]), label: text, evidence_text: text })).optional(),
  routing_options: z.array(evidence(z.enum(["direct", "indirect", "flight_schedules"])).unwrap()).optional(),
  packages: z.array(dimensions.extend({ package_no: text.optional(), gross_weight_kg: quantity.optional(),
    volume_cbm: quantity, reference_note: text.optional(), evidence_text: text })).optional(),
  cargo_items: z.array(CargoItemSchema).optional(),
  weight_reconciliation: z.object({
    mail: shipmentTotals.optional(), rows: shipmentTotals, attachment: shipmentTotals.optional(), conflict: z.boolean(),
  }).optional(),
  hs_assessment: z.object({
    source: z.enum(["explicit", "local_reference", "ai_reference", "missing"]),
    codes: z.array(z.object({
      raw: text, digits: text, hs6: hs6.nullable(), evidence_text: text, issue: text.optional(),
    })),
    cross_border_note: text.optional(),
    declaration_elements: z.array(text),
  }).optional(),
  commodity_clarity: z.object({
    status: z.enum(["specific", "vague", "clarified_by_attachment"]),
    matched_term: text.optional(), category: text.optional(), risks: z.array(text),
    required_elements: z.array(text), follow_up: z.object({ en: text, zh: text }).optional(),
  }).optional(),
  dimension_groups: z.array(evidence(dimensions.extend({ pieces: count })).unwrap()).min(2).optional(),
  missing_fields: z.array(text),
  warnings: z.array(z.object({
    code: InquiryWarningCodeSchema,
    message: text,
    evidence_text: z.string().min(1).nullable(),
  })),
});
export type InquiryAnalysis = z.infer<typeof InquiryAnalysisSchema>;

export const RiskFindingCodeSchema = z.enum([
  "free_mail_impersonation", "reply_to_mismatch", "suspicious_link", "payment_change_pressure",
]);
export const RiskCheckSchema = z.object({
  level: z.enum(["low", "medium", "high"]),
  findings: z.array(z.object({
    code: RiskFindingCodeSchema,
    evidence_text: z.string().min(1),
    verification_action: text,
  })),
});
export type RiskCheck = z.infer<typeof RiskCheckSchema>;

export const InquiryRecordSchema = InquiryInputSchema.extend({
  id: text,
  status: InquiryStatusSchema,
  created_at: timestamp,
  duplicate_of_id: text.nullable().optional(),
  analysis: InquiryAnalysisSchema.nullable().optional(),
  risk: RiskCheckSchema.nullable().optional(),
}).strict();
export type InquiryRecord = z.infer<typeof InquiryRecordSchema>;

export const ResourceTierSchema = z.enum(["own_advantage", "external_partner", "standard_high_cost"]);
const routeProduct = z.object({
  id: text,
  transport_mode: TransportModeSchema,
  pol: terminalCode,
  pod: terminalCode,
  carrier_service: text,
  etd: date,
  eta: date,
  transit_days: count,
  cut_off: date,
  unit_type: text,
  resource_tier: ResourceTierSchema,
  supplier_code: text.nullable(),
  cost_floor_usd: usd.nullable(),
  guide_quote_usd: usd,
  advantage_tags: z.array(text),
  valid_until: date,
  remarks: z.string(),
}).strict();

const validRoute = (product: z.infer<typeof routeProduct>, context: z.RefinementCtx) => {
  const code = product.transport_mode === "ocean" ? portCode : airportCode;
  if (!code.safeParse(product.pol).success) {
    context.addIssue({ code: "custom", path: ["pol"], message: "请填写与运输方式对应的起运港或机场代码" });
  }
  if (!code.safeParse(product.pod).success || product.pod === product.pol) {
    context.addIssue({ code: "custom", path: ["pod"], message: "请填写不同于起运地的有效目的港或机场代码" });
  }
  if (product.cut_off > product.etd) {
    context.addIssue({ code: "custom", path: ["cut_off"], message: "截关或交仓日期须早于或等于 ETD" });
  }
  if (product.eta < product.etd) {
    context.addIssue({ code: "custom", path: ["eta"], message: "ETA 须晚于或等于 ETD" });
  }
  if (product.cost_floor_usd !== null && product.guide_quote_usd < product.cost_floor_usd) {
    context.addIssue({ code: "custom", path: ["guide_quote_usd"], message: "指导报价不得低于成本底价" });
  }
  if (product.resource_tier === "external_partner" && product.cost_floor_usd !== null && product.supplier_code === null) {
    context.addIssue({ code: "custom", path: ["supplier_code"], message: "外部合作资源须填写内部供应商代号" });
  }
};

export const RouteProductSchema = routeProduct.superRefine(validRoute);
export type RouteProduct = z.infer<typeof RouteProductSchema>;
export const SupplierEntrySchema = routeProduct.extend({
  resource_tier: z.literal("external_partner"),
  supplier_code: text,
  cost_floor_usd: usd,
}).superRefine(validRoute);
export type SupplierEntry = z.infer<typeof SupplierEntrySchema>;

export const SourcingRequestSchema = z.object({
  transport_mode: TransportModeSchema,
  pol: terminalCode,
  pod: terminalCode,
  commodity: text,
  hs6_candidates: z.array(hs6),
  container: container.nullable(),
  pieces: count.nullable(),
  gross_weight: grossWeight.nullable(),
  dimensions: dimensions.nullable(),
  volume: volume.nullable(),
  chargeable_weight_kg: quantity.nullable(),
  cargo_ready_date: text.nullable(),
  target_cut_off: date.nullable(),
  fee_breakdown: z.array(text).min(1),
}).strict();
export type SourcingRequest = z.infer<typeof SourcingRequestSchema>;

export const ApprovalCardSchema = z.object({
  product_id: text,
  customer_profile: z.enum(["high_potential_direct", "existing", "price_shopper", "unverified"]),
  expected_monthly_units: count.nullable(),
  cargo_ready_date: text.nullable(),
  sailing_etd: date,
  guide_quote_usd: usd,
  cost_floor_usd: usd,
  first_shipment_only: z.literal(true),
  supervisor_approval: z.enum(["pending", "approved", "declined"]),
  rationale: text,
}).strict().superRefine((card, context) => {
  if (card.guide_quote_usd < card.cost_floor_usd) {
    context.addIssue({ code: "custom", path: ["guide_quote_usd"], message: "指导报价不得低于成本底价" });
  }
  if (card.cargo_ready_date && /^\d{4}-\d{2}-\d{2}$/.test(card.cargo_ready_date)
    && card.cargo_ready_date > card.sailing_etd) {
    context.addIssue({ code: "custom", path: ["sailing_etd"], message: "首单特批绑定货好日及其后的船期或航班" });
  }
});
export type ApprovalCard = z.infer<typeof ApprovalCardSchema>;

const strategyLane = z.object({
  transport_mode: TransportModeSchema,
  pol: terminalCode,
  pod: terminalCode,
  customer_reply_en: text,
});
export const StrategyResultSchema = z.discriminatedUnion("mode", [
  strategyLane.extend({
    mode: z.literal("优势直配模式"),
    primary: RouteProductSchema,
    alternatives: z.array(RouteProductSchema),
  }),
  strategyLane.extend({
    mode: z.literal("外部合作资源命中模式"),
    primary: SupplierEntrySchema,
    alternatives: z.array(RouteProductSchema),
  }),
  strategyLane.extend({
    mode: z.literal("外部供应商整合模式"),
    sourcing_request: SourcingRequestSchema,
  }),
  strategyLane.extend({
    mode: z.literal("成本价维护评估与特批模式"),
    evaluated_product: RouteProductSchema,
    customer_checks: z.array(text).min(1),
    approval_card: ApprovalCardSchema.nullable(),
    floor_guard: z.object({
      lock_below_floor: z.literal(true),
      at_floor_requires_supervisor_approval: z.literal(true),
    }).strict(),
  }),
]);
export type StrategyResult = z.infer<typeof StrategyResultSchema>;

const referenceUrl = z.url({ protocol: /^https?$/ });
export const KnowledgeCardSchema = z.object({
  id: text,
  title: text,
  summary: text,
  content: text,
  tags: z.array(text).min(1),
  review_details: z.object({
    scenario: text,
    evidence: text,
    actions: text,
    outcome: text,
    english: text.optional(),
    topics: z.array(text).max(8),
  }).strict().optional(),
  source_type: z.enum(["system", "user_review"]),
  official_url: referenceUrl.nullable(),
  zhihu_url: referenceUrl.nullable(),
}).strict();
export type KnowledgeCard = z.infer<typeof KnowledgeCardSchema>;

export const ZhihuCacheEntrySchema = z.object({
  anchor_id: text,
  senior_summary: text,
  adoptable_snippet: text,
  adoptable_snippet_zh: text,
  pitfall_tip: text,
}).strict();
export type ZhihuCacheEntry = z.infer<typeof ZhihuCacheEntrySchema>;

export const ZhihuRefSchema = z.object({
  anchor: text,
  author: text,
  summary: text,
  url: referenceUrl,
  adoptable_snippet: text,
  adoptable_snippet_zh: text.optional(),
  pitfall_tip: text.optional(),
  source_summary: text.optional(),
  source_type: z.enum(["zhihu", "local_playbook"]).optional(),
});
export type ZhihuRef = z.infer<typeof ZhihuRefSchema>;

export const SimulatorStageSchema = z.enum([
  "inquiry_received", "clarification", "solution_matching", "quote_negotiation", "booking_confirmation", "review",
]);
export type SimulatorStage = z.infer<typeof SimulatorStageSchema>;

const score = z.number().int().min(0).max(25);
export const SimulatorScoreSchema = z.object({
  information_completeness: score,
  workflow_compliance: score,
  risk_control: score,
  cross_cultural_communication: score,
}).strict();
export type SimulatorScore = z.infer<typeof SimulatorScoreSchema>;

export const SimulatorStateSchema = z.object({
  stage: SimulatorStageSchema,
  known_fields: inquiryFields.partial().strict(),
  missing_fields: z.array(text),
  blocked_attempts: z.array(z.object({
    stage: SimulatorStageSchema,
    code: z.enum(["quote_before_clarification", "unconfirmed_space_or_schedule", "unauthorized_cost_floor"]),
    attempt_text: text,
    message: text,
    recorded_at: timestamp,
  }).strict()),
  scores: SimulatorScoreSchema.nullable(),
}).strict();
export type SimulatorState = z.infer<typeof SimulatorStateSchema>;

const MilestonePartSchema = z.enum(["isf", "ams", "pickup", "empty_return"]);
export type MilestonePart = z.infer<typeof MilestonePartSchema>;

export const DemoOrderSchema = z.object({
  id: text,
  inquiry_id: text.optional(),
  review_tags: z.array(text).min(1).optional(),
  product: RouteProductSchema,
  air: AirFulfillmentSchema.optional(),
  confirmed_at: timestamp,
  nodes: z.array(z.object({
    key: text,
    label: text,
    scheduled_at: timestamp.nullable(),
    confirmed_at: timestamp.nullable(),
    evidence_reference: text.max(160).optional(),
    parts: z.partialRecord(MilestonePartSchema, z.object({
      confirmed_at: timestamp,
      evidence_reference: text.max(160),
    }).strict()).optional(),
  }).strict()),
}).strict();
export type DemoOrder = z.infer<typeof DemoOrderSchema>;
