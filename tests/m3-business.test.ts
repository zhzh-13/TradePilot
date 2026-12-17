import assert from "node:assert/strict";
import { test } from "node:test";
import { arrivalDate, customerCopyIssue, deskStrategies, matchingApproval, routePrefill, sourcingText, type FirstShipmentApproval } from "../lib/desk-business";
import { confirmOrderNode, createOrder, inquiryScenes, matchingReviews, sceneTags } from "../lib/fulfillment";
import { analyzeLocally } from "../lib/rules/inquiry-check";
import { buildOceanDemoOrder } from "../lib/rules/ocean-milestones";
import { draftInquiryReply } from "../lib/rules/inquiry-reply";
import { checkRisk } from "../lib/rules/risk-check";
import { census851762, Census851762Schema, inquiries, products } from "../lib/seed-data";
import { DemoOrderSchema, type DemoOrder, type KnowledgeCard, type RouteProduct } from "../shared/schema";

import {
  airProgress, airWeight, changeAirSettings, createAirSnapshot, currentAirEvent, displayAirTime,
  recordAirEvent, resolveAirIssue, saveAirCargo, saveAirFlight, saveAirLeg, showsRevisedFlight,
} from "../lib/air-fulfillment";
import { airCustomerDraft, airReview } from "../lib/timeline-facts";
import { airEvidenceScope, inspectEvidence, MAX_EVIDENCE_BYTES, oceanEvidenceScope, saveWithEvidence } from "../lib/timeline-evidence";
import type { AirEventKey, AirFulfillment } from "../shared/air-fulfillment";

const asOf = "2026-12-02";
const ready = "2026-12-29";
const mail = inquiries.find(({ id }) => id === "savannah-sourcing")!;
const analysis = analyzeLocally(mail);
const savannah: RouteProduct = {
  ...products[0], id: "test-savannah", resource_tier: "external_partner", pod: "USSAV",
  supplier_code: "SUP-ALPHA", cost_floor_usd: 2300, valid_until: asOf, carrier_service: "Weekly Service",
};

test("each port gets its own strategy, with same-day external rates and safe sourcing on expiration", () => {
  const commodity = { value: "network switches for Harborline Retail LLC billing@example.com +1 (555) 234-4567 Order #ZZ123 13812345678", evidence_text: "network switches" };
  const strategies = deskStrategies({ ...analysis, commodity }, mail.body, [], asOf);
  assert.deepEqual(strategies.map(({ pod, mode }) => [pod, mode]), [["USLAX", "优势直配模式"], ["USSAV", "外部供应商整合模式"]]);
  assert.equal(strategies[0].mode, "优势直配模式");
  assert.ok(strategies[0].alternatives.some((route) => route.pod === "USLGB"));
  assert.match(strategies[0].customer_reply_en, /check routing, schedule and transit/);
  assert.doesNotMatch(strategies[0].customer_reply_en, /contract|guarantee|allocated|accepts/i);
  assert.equal(strategies[1].mode, "外部供应商整合模式");
  const request = sourcingText(strategies[1].sourcing_request);
  assert.match(request, /network switches/);
  assert.match(request, /1 × 40HQ/);
  assert.match(request, /9400 kg/);
  assert.doesNotMatch(request, /Harborline|billing|234-4567|ZZ123|13812345678/);
  assert.match(sourcingText(strategies[1].sourcing_request, "Alex Doe, 72 Sunset Avenue, ref 44X"), /Commodity to be confirmed/);
  const accepted = deskStrategies(analysis, mail.body, [savannah], asOf);
  assert.equal(accepted[1].mode, "外部合作资源命中模式");
  assert.doesNotMatch(accepted[1].customer_reply_en, /SUP-ALPHA|2420|approval/i);
  assert.equal(deskStrategies(analysis, mail.body, [savannah], "2026-12-03")[1].mode, "外部供应商整合模式");
});

test("external form prefill normalizes abbreviations and computes calendar-day ETA", () => {
  assert.deepEqual(routePrefill({ mode: "ocean", pol: "盐田", pod: " sav ", unit: "40 HC" }),
    { transport_mode: "ocean", pol: "CNYTN", pod: "USSAV", unit_type: "40HQ", cw: undefined });
  assert.deepEqual(routePrefill({ mode: "air", pol: "Hong Kong", pod: "LA", unit: "+500 kg", cw: "512" }),
    { transport_mode: "air", pol: "HKG", pod: "LAX", unit_type: "+500kg", cw: 512 });
  assert.equal(routePrefill({ mode: "air", pol: ["SZX", "HKG"], pod: "LAX" }), undefined);
  assert.equal(arrivalDate("2026-12-28", 30), "2027-01-27");
  assert.equal(arrivalDate("2028-02-28", 1), "2028-02-29");
  assert.equal(arrivalDate("2026-02-30", 2), "");
});

test("cost-floor copy needs matching first-shipment approval and protects internal fields", () => {
  const demo = deskStrategies(analysis, mail.body, [], asOf);
  assert.ok(customerCopyIssue("Freight USD 8000 per 40HQ.", demo, [], "fixture", ready, []));
  const quoted: RouteProduct = { ...products[0], id: "local-lax", resource_tier: "external_partner", supplier_code: "TEST-LAX", cost_floor_usd: 2420, transit_days: 1 };
  const strategies = deskStrategies(analysis, `${mail.body}\nCan you match their rate?`, [savannah, quoted], asOf);
  const [strategy] = strategies;
  assert.equal(strategy.mode, "成本价维护评估与特批模式");
  assert.ok(strategy.approval_card);
  const pending = { ...strategy.approval_card, inquiryId: "inquiry-1" };
  const approved: FirstShipmentApproval = { ...pending, supervisor_approval: "approved", reference: "ACK-8017" };
  const declined: FirstShipmentApproval = { ...pending, supervisor_approval: "declined" };
  const copy = (body: string, approval: FirstShipmentApproval, inquiry = "inquiry-1", cargoReady = ready) =>
    customerCopyIssue(body, strategies, [savannah], inquiry, cargoReady, [approval]);
  const quote = (rate: number, etd = "2027-01-02") => `CNYTN → USLAX, ETD ${etd}: indicative freight USD ${rate} per 40HQ, subject to confirmation.`;
  assert.equal(copy(strategy.customer_reply_en, pending), "");
  assert.ok(copy(quote(2420), pending));
  assert.ok(copy(quote(2420), declined));
  assert.equal(copy(quote(2500), declined), "");
  assert.ok(copy(quote(2500), pending));
  assert.equal(copy(quote(2420), approved), "");
  assert.ok(copy(quote(2419), approved));
  assert.ok(copy(quote(2420, "2027-01-03"), approved));
  assert.ok(copy(quote(2420).replace("per 40HQ", ""), approved));
  assert.ok(copy(quote(2420).replace("indicative", "for a different sailing on 2027-01-03, indicative"), approved));
  assert.ok(copy(quote(2420), approved, "another-order"));
  assert.ok(copy(quote(2420), approved, "inquiry-1", "2026-12-30"));
  assert.equal(matchingApproval(approved, "inquiry-1", { ...products[0], id: "other-product" }, ready), false);
  for (const leak of ["SUP-ALPHA", "ACK-8017", "internal cost", "已提交主管审批"]) assert.ok(copy(leak, approved));
});

test("confirmed orders snapshot the service and review cards match a later inquiry and the matching exercise", () => {
  const now = "2026-12-02T12:00:00Z";
  const ocean = DemoOrderSchema.parse(createOrder("TP-OCEAN", "i1", products[0], analysis, now));
  const air = DemoOrderSchema.parse(createOrder("TP-AIR", "i2", products.find((route) => route.transport_mode === "air")!, analysis, now));
  assert.equal(ocean.confirmed_at, now);
  assert.deepEqual(ocean.nodes.filter((node) => node.confirmed_at), []);
  assert.deepEqual(ocean.nodes.map(({ key }) => key), ["booking", "empty_pickup", "isf_ams", "cutoff", "departure", "arrival", "delivery_empty_return"]);
  assert.equal(ocean.nodes.find(({ key }) => key === "departure")?.scheduled_at, "2027-01-02T12:00:00+08:00");
  assert.deepEqual(air.nodes.map(({ key }) => key), ["booking", "cargo_acceptance", "departure", "arrival", "delivery"]);
  const card: KnowledgeCard = { id: "review-1", title: "先确认 ISF 回执", summary: "明确申报方", content: "截关前跟进",
    tags: ocean.review_tags!, source_type: "user_review", official_url: null, zhihu_url: null };
  const old = { ...card, id: "old" };
  const related = analyzeLocally(inquiries.find(({ id }) => id === "west-coast-router")!);
  const unrelated = analyzeLocally(inquiries.find(({ id }) => id === "A1-NEW-02")!);
  assert.deepEqual(matchingReviews([old, card], inquiryScenes(related)).map(({ id }) => id), [card.id, old.id]);
  assert.deepEqual(matchingReviews([card], [sceneTags("ocean", "CNYTN", "USLAX", "851762")]), [card]);
  assert.deepEqual(matchingReviews([card], inquiryScenes(unrelated)), []);
  assert.deepEqual(matchingReviews([card], [sceneTags("air", "SZX", "LAX", "851762")]), []);
});

test("B fulfillment plans use the destination zone and reject late filing or cargo acceptance", () => {
  const la = buildOceanDemoOrder(products[0]);
  assert.equal(la.nodes.find(({ key }) => key === "arrival")?.scheduled_at, "2027-01-15T09:00:00-08:00");
  const atlantic = buildOceanDemoOrder({ ...products[0], pod: "USSAV", eta: "2027-07-15" });
  assert.equal(atlantic.nodes.find(({ key }) => key === "arrival")?.scheduled_at, "2027-07-15T09:00:00-04:00");
  const product = products.find(({ transport_mode }) => transport_mode === "air")!;
  const central = buildOceanDemoOrder({ ...product, pod: "DFW", eta: "2027-07-15" });
  assert.equal(central.nodes.find(({ key }) => key === "arrival")?.scheduled_at, "2027-07-15T09:00:00-05:00");
  assert.equal(buildOceanDemoOrder({ ...product, pod: "XYZ" }).nodes.find(({ key }) => key === "arrival")?.scheduled_at, null);
  assert.throws(() => buildOceanDemoOrder(products[0], { confirmedAt: "2026-12-31T18:15:00+08:00" }), /至少 24 小时前申报/);
  assert.throws(() => buildOceanDemoOrder({ ...products[0], etd: "2026-12-31" },
    { confirmedAt: "2026-12-30T13:00:00+08:00" }), /至少 24 小时前申报/);
  assert.throws(() => buildOceanDemoOrder(product, { confirmedAt: "2026-12-31T09:01:00+08:00" }), /时间倒挂/);
});

test("A separates planned ETD from evidenced ATD and keeps filing independent", () => {
  const order = buildOceanDemoOrder(products[0]);
  const now = new Date("2027-01-03T09:00:00+08:00");
  const atd = "2027-01-02T13:15+08:00";
  const departure = (candidate: typeof order) => candidate.nodes.find(({ key }) => key === "departure")!;
  assert.equal(departure(order).confirmed_at, null);
  assert.throws(() => confirmOrderNode(order, "departure", atd, " ", now), /凭据/);
  assert.throws(() => confirmOrderNode(order, "departure", "2027-01-02T13:15", "ATD-DEMO", now), /时区/);
  assert.throws(() => confirmOrderNode(order, "departure", "2027-01-03T09:01+08:00", "ATD-DEMO", now), /还未到/);
  const actual = DemoOrderSchema.parse(confirmOrderNode(order, "departure", atd, " ATD-DEMO ", now));
  assert.equal(departure(actual).scheduled_at, departure(order).scheduled_at);
  assert.equal(departure(actual).confirmed_at, "2027-01-02T13:15:00+08:00");
  assert.equal(departure(actual).evidence_reference, "ATD-DEMO");
  assert.equal(actual.nodes.find(({ key }) => key === "isf_ams")?.confirmed_at, null);
  assert.strictEqual(confirmOrderNode(actual, "departure", atd, "OTHER", now), actual);
});

test("combined ocean milestones keep individual receipts and preserve a legacy aggregate record", () => {
  const order = buildOceanDemoOrder(products[0]);
  const actual = "2027-01-02T10:00:00+08:00";
  const now = new Date(actual);
  const node = (value: typeof order, key: string) => value.nodes.find((entry) => entry.key === key)!;
  assert.throws(() => confirmOrderNode(order, "isf_ams", actual, "ISF-DEMO", now), /具体事项/);
  assert.throws(() => confirmOrderNode(order, "isf_ams", actual, "ISF-DEMO", now, "pickup"), /具体事项/);
  const isfOnly = DemoOrderSchema.parse(confirmOrderNode(order, "isf_ams", actual, "ISF-DEMO", now, "isf"));
  assert.equal(node(isfOnly, "isf_ams").parts?.isf?.evidence_reference, "ISF-DEMO");
  assert.equal(node(isfOnly, "isf_ams").parts?.ams, undefined);
  assert.equal(node(isfOnly, "isf_ams").confirmed_at, null);
  const both = confirmOrderNode(isfOnly, "isf_ams", actual, "AMS-DEMO", now, "ams");
  assert.deepEqual(Object.keys(node(both, "isf_ams").parts ?? {}).sort(), ["ams", "isf"]);

  const legacy = { ...order, nodes: order.nodes.map((entry) => entry.key === "delivery_empty_return"
    ? { ...entry, confirmed_at: actual, evidence_reference: "LEGACY-ONLY" } : entry) };
  const pickupOnly = DemoOrderSchema.parse(confirmOrderNode(legacy, "delivery_empty_return", actual, "PICKUP-DEMO", now, "pickup"));
  const delivery = node(pickupOnly, "delivery_empty_return");
  assert.equal(delivery.evidence_reference, "LEGACY-ONLY");
  assert.equal(delivery.parts?.pickup?.evidence_reference, "PICKUP-DEMO");
  assert.equal(delivery.parts?.empty_return, undefined);
});

test("A grounds the NYC airport question and preserves separate mail and packing-list modes", () => {
  const area = analyzeLocally({ body: "Air to NYC from SZX. Please quote 4 cartons of networking equipment." });
  assert.equal(area.transport_mode?.value, "air");
  assert.equal(area.pod, null);
  assert.equal(area.warnings.find(({ code }) => code === "destination_area")?.evidence_text, "Air to NYC");
  assert.match(draftInquiryReply(area).en, /preferred arrival airport in the New York area/);
  assert.deepEqual(analyzeLocally({ body: "Air to NYC via the requested destination EWR." }).pod?.value, ["EWR"]);
  assert.deepEqual(analyzeLocally({ body: "海运去洛杉矶港" }).pod?.value, ["USLAX"]);
  for (const body of [
    "Customer email: Please quote air freight or courier.\nPacking list: Shipping by sea.",
    "Customer email (S05)\r\nPlease quote air-freight / courier for PO SYNTH-46.\r\nPacking list (S09, same PO)\r\nPO SYNTH-46. Routing: Shanghai to Dubai by sea freight.",
    "箱单（同一票）：Shipping by sea.\n客户邮件（转发）：We need air freight or courier.",
  ]) {
    const conflict = analyzeLocally({ body });
    assert.equal(conflict.transport_mode, null);
    assert.equal(conflict.warnings.find(({ code }) => code === "transport_conflict")?.evidence_text, body);
    assert.match(draftInquiryReply(conflict).en, /while the packing list mentions sea freight/);
  }
});

test("Census validates B's latest release, preserves the empty-data contract, and checks share and year-over-year values", () => {
  assert.equal(census851762.metadata.status, "official");
  assert.equal(census851762.months.length, 24);
  assert.equal(census851762.months[0].month, "2024-10");
  assert.equal(census851762.months.at(-1)?.month, "2026-09");
  assert.ok(census851762.months.every(({ china_yoy_pct, world_yoy_pct }) => china_yoy_pct !== null && world_yoy_pct !== null));
  assert.equal(Census851762Schema.safeParse({ metadata: { ...census851762.metadata, status: "api_key_required", retrieved_at: null }, months: [] }).success, true);
  const testRows = Array.from({ length: 24 }, (_, index) => ({
    month: `${2024 + Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`,
    china_import_usd: index < 12 ? 100 : 120, world_import_usd: index < 12 ? 200 : 220,
    china_share_pct: index < 12 ? 50 : 54.55, china_yoy_pct: index < 12 ? null : 20, world_yoy_pct: index < 12 ? null : 10,
  }));
  const candidate = { metadata: { ...census851762.metadata, status: "official", retrieved_at: "2026-02-15T00:00:00Z" }, months: testRows };
  assert.equal(Census851762Schema.safeParse(candidate).success, true);
  assert.equal(Census851762Schema.safeParse({ ...candidate, months: testRows.slice(1) }).success, false);
  assert.equal(Census851762Schema.safeParse({ ...candidate, months: testRows.map((row, i) => i === 4 ? { ...row, china_share_pct: 90 } : row) }).success, false);
  assert.equal(Census851762Schema.safeParse({ ...candidate, months: testRows.map((row, i) => i === 16 ? { ...row, world_yoy_pct: 50 } : row) }).success, false);
});

test("the abnormal payment example shows original risk clues and human verification actions", () => {
  const risk = checkRisk(inquiries.find(({ id }) => id === "payment-change")!);
  assert.equal(risk.level, "high");
  assert.ok(risk.findings.some(({ evidence_text, verification_action }) => /verify-payment/.test(evidence_text) && /独立登录/.test(verification_action)));
});

const airInquiry = "Please quote airport-to-airport air freight from Shenzhen (SZX) to Los Angeles (LAX). We have 24 cartons of plastic cable clips, 600 kg gross, 60 x 50 x 48 cm per carton. No batteries or magnets. We will deliver to your designated warehouse and arrange export customs clearance. Please advise the cargo cut-off and flight schedule.";
const airProduct = products.find(({ id }) => id === "szx-lax-bsa")!;
const airOrder = () => createOrder("TP-AIR-QA", "inquiry-air-qa", airProduct,
  analyzeLocally({ body: airInquiry }), "2026-12-04T10:00:00+08:00", airInquiry);
const airClock = new Date("2026-12-13T09:00:00+08:00");
const mockEvidence = { status: "confirmed", planned: "", actual: "2026-12-06T13:00:00+08:00",
  evidence: "SIM-PRIVATE-015", operator: "演示操作", reason: "" } as const;
const register = (air: AirFulfillment, key: AirEventKey, changes = {}) => recordAirEvent(air, key, { ...mockEvidence, ...changes }, airClock);
const observedCargo = { pieces: 24, grossKg: 612, volumeM3: null, groups: [{ pieces: 24, length: 65, width: 50, height: 48 }] };
const weighed = (air: AirFulfillment) => saveAirCargo(air, "observed", { cargo: observedCargo, divisor: 6000,
  approvedWeight: null, record: mockEvidence }, airClock);

test("A01/A02 Air desk snapshots keep route evidence and roles isolated from the reusable AIR-01", () => {
  const order = airOrder();
  const air = order.air!;
  const restored = DemoOrderSchema.parse(JSON.parse(JSON.stringify(order))).air!;
  assert.equal(restored.warehouseMode, "partner");
  assert.equal(restored.scope, "airport");
  assert.equal(restored.customsArrangement, "customer");
  assert.deepEqual(restored.booked.groups, [{ pieces: 24, length: 60, width: 50, height: 48 }]);
  assert.equal(restored.booked.grossKg, 600);
  assert.equal(restored.commodity, "plastic cable clips");
  assert.ok(restored.evidence.some(({ label, excerpt }) => label === "品名" && excerpt.includes("24 cartons of plastic cable clips")));
  assert.equal(analyzeLocally({ body: airInquiry.replace("plastic cable clips", "20 pcs each") }).commodity, null);
  assert.ok(restored.evidence.some(({ excerpt }) => excerpt.includes("600 kg")));
  assert.deepEqual(restored.events, {});
  const demo = createAirSnapshot(order, undefined, "", true);
  assert.equal(demo.events.bk?.status, "confirmed");
  assert.equal(airProgress(demo).stages[0].complete, false);
  const self = changeAirSettings(air, "self", "door", "customer", { ...air.roles, handoff: "客户地面组" }, "");
  assert.equal(self.roles.receiving, "客户安排的前置仓／货站");
  assert.equal(self.roles.preallocation, null);
  assert.equal(self.roles.customs, "客户／授权报关方");
  assert.equal(self.roles.handoff, "客户地面组");
  assert.equal(demo.warehouseMode, "partner");
});

test("A03 Reweigh reconciles each measure without adding booked pieces and flags previously issued documents", () => {
  const before = register(airOrder().air!, "mawb");
  const after = weighed(before);
  assert.deepEqual(airWeight(after.booked, 6000), { volume: 3.456, dimensional: 576, chargeable: 600 });
  assert.deepEqual(airWeight(after.observed!, 6000), { volume: 3.744, dimensional: 624, chargeable: 624 });
  assert.equal(after.observed?.pieces, 24);
  assert.equal(after.observed?.grossKg, 612);
  assert.equal(currentAirEvent(after, "mawb").stale, true);
  assert.equal(currentAirEvent(after, "weigh").confirmed, true);
  const confirmed = saveAirCargo(after, "final", { cargo: observedCargo, divisor: 6000, approvedWeight: null,
    record: mockEvidence }, airClock);
  assert.equal(confirmed.final?.cargo.grossKg, 612);
  assert.strictEqual(saveAirCargo(confirmed, "final", { cargo: observedCargo, divisor: 6000, approvedWeight: null,
    record: mockEvidence }, airClock), confirmed);
  const final = saveAirCargo(after, "final", { cargo: observedCargo, divisor: 6000, approvedWeight: 625,
    record: { ...mockEvidence, reason: "模拟承运人计费确认" } }, airClock);
  assert.equal(final.final?.approvedChargeableKg, 625);
  assert.throws(() => saveAirCargo(after, "final", { cargo: observedCargo, divisor: 6000, approvedWeight: 590,
    record: mockEvidence }, airClock), /不小于毛重/);
  assert.throws(() => saveAirCargo(after, "observed", { cargo: { ...observedCargo, pieces: 25 }, divisor: 6000,
    approvedWeight: null, record: mockEvidence }, airClock), /合计件数/);
});

test("A04 Customs review never substitutes for release and channel controls require explicit applicability", () => {
  const air = register(weighed(register(airOrder().air!, "warehouse")), "customsUpdate", { customsStatus: "reviewed" });
  assert.equal(airProgress(air).stages[1].pending?.key, "exportRelease");
  assert.equal(airProgress(air).stages[1].active.some(({ key }) => key === "specialDocs"), false);
  const released = register(air, "exportRelease");
  assert.equal(airProgress(released).stages[1].complete, true);
  const active = register(released, "specialDocs", { status: "awaiting", actual: "", evidence: "" });
  assert.equal(airProgress(active).stages[1].pending?.key, "specialDocs");
  assert.throws(() => register(active, "specialDocs", { status: "na", actual: "", evidence: "" }), /原因/);
  assert.equal(airProgress(register(active, "specialDocs", { status: "na", reason: "渠道核对后确认普货", actual: "", evidence: "" }))
    .stages[1].complete, true);
});

test("A05/A06 Offload and change keep original flight and do not expose stale movement or private evidence", () => {
  const order = airOrder();
  let air = register(register(register(order.air!, "atd"), "loaded"), "mawb");
  const issue = { kind: "offload" as const, actual: mockEvidence.actual, evidence: mockEvidence.evidence,
    nextUpdate: "2026-12-07T12:00:00+08:00", operator: "地面组", reason: "模拟拉货" };
  assert.match(airCustomerDraft(order, air).en, /Actual departure/);
  air = saveAirFlight(air, air.flight, issue, airClock);
  const draft = airCustomerDraft(order, air).en;
  assert.match(draft, /awaiting flight reassignment/);
  assert.doesNotMatch(draft, /Actual departure|SIM-PRIVATE|地面组|4\.22/);
  const original = air.flight;
  air = saveAirFlight(air, { ...air.flight, number: "SIM-REBOOK", etd: "2026-12-07T14:00:00+08:00",
    eta: "2026-12-07T14:00:00-08:00", cutoff: null }, { ...issue, kind: "rebook" }, airClock);
  assert.deepEqual(air.exceptions.at(-1)?.previousFlight, original);
  assert.equal(air.exceptions.at(-1)?.revisedFlight.number, "SIM-REBOOK");
  assert.equal(currentAirEvent(air, "atd").stale, true);
  assert.equal(currentAirEvent(air, "mawb").stale, true);
  air = resolveAirIssue(resolveAirIssue(air, 0, "模拟核对", "操作", airClock), 1, "模拟核对", "操作", airClock);
  air = register(air, "ata", { actual: "2026-12-07T13:00:00-08:00" });
  assert.doesNotMatch(airCustomerDraft(order, air).en, /Actual arrival/);
  air = register(register(air, "loaded", { reason: "改配实装" }), "atd", { reason: "改配实际起飞" });
  assert.match(airCustomerDraft(order, air).en, /clearance or terminal release is still pending/);
  assert.equal(airProgress(air).stages[3].complete, false);
  assert.match(displayAirTime("2027-07-04T20:00:00Z", "LAX", true), /2027-07-04 13:00 America\/Los_Angeles/);
  const contradiction = register(air, "ata", { actual: "2026-12-05T13:00:00-08:00", reason: "测试矛盾" });
  assert.equal(airProgress(contradiction).stages[3].timeConflict, true);
  assert.doesNotMatch(airCustomerDraft(order, contradiction).en, /Actual arrival/);
});

test("Air offload keeps the original schedule internal while awaiting reassignment", () => {
  const order = airOrder();
  const flight = { ...order.air!.flight, cutoff: null, etd: "2026-12-07T13:00:00+08:00", eta: "2026-12-08T01:00:00+08:00" };
  const scheduled = saveAirFlight(order.air!, flight, undefined, airClock);
  assert.match(airCustomerDraft(order, scheduled).en, /Estimated departure/);
  const offloaded = saveAirFlight(scheduled, scheduled.flight, { kind: "offload", actual: mockEvidence.actual,
    evidence: mockEvidence.evidence, nextUpdate: "2026-12-07T12:00:00+08:00", operator: "地面组", reason: "模拟拉货" }, airClock);
  const draft = airCustomerDraft(order, offloaded);
  assert.deepEqual(offloaded.exceptions.at(-1)?.previousFlight, scheduled.flight);
  assert.match(draft.zh, /待改配/);
  assert.doesNotMatch(draft.en + draft.zh, /ETD|ETA|2026-12-07T13:00|2026-12-08T01:00/);
  const revised = saveAirFlight(offloaded, { ...flight, number: "SIM-NEW", etd: "2026-12-07T17:00:00+08:00" },
    { kind: "rebook", actual: mockEvidence.actual, evidence: mockEvidence.evidence,
      nextUpdate: "2026-12-07T18:00:00+08:00", operator: "地面组", reason: "模拟改配" }, airClock);
  const pending = airCustomerDraft(order, revised);
  assert.doesNotMatch(pending.en + pending.zh, /ETD|ETA|2026-12-07T17:00/);
  const resolved = resolveAirIssue(resolveAirIssue(revised, 0, "模拟核对", "操作", airClock), 1, "模拟核对", "操作", airClock);
  assert.match(airCustomerDraft(order, resolved).en, /2026-12-07T17:00/);
});

test("Air handover before arrival or terminal release blocks closure until corrected", () => {
  const order = airOrder();
  let base = weighed(order.air!);
  for (const key of ["bk", "bookingReceipt", "warehouse", "exportRelease", "draft", "mawb", "handoff",
    "loaded", "atd", "ata", "arrivalNotice", "terminalRelease"] as const) base = register(base, key);
  for (const [scope, key] of [["airport", "airportHandover"], ["door", "pod"]] as const) {
    const scoped = changeAirSettings(base, "partner", scope, "customer", base.roles, "");
    const early = register(scoped, key, { actual: "2026-12-06T12:00:00+08:00" });
    const releaseLater = register(register(scoped, key), "terminalRelease", { actual: "2026-12-06T14:00:00+08:00", reason: "更正放货时间" });
    for (const invalid of [early, releaseLater]) {
      assert.equal(airProgress(invalid).stages[4].timeConflict, true);
      assert.equal(airProgress(invalid).complete, false);
      assert.doesNotMatch(airCustomerDraft(order, invalid).zh, /机场交接已完成|派送签收已确认/);
      const corrected = register(invalid, key, { actual: "2026-12-06T15:00:00+08:00", reason: "更正交接时间" });
      assert.equal(airProgress(corrected).complete, true);
      assert.match(airCustomerDraft(order, corrected).zh, /机场交接已完成|派送签收已确认/);
    }
  }
});

test("Air terminal release must follow ATA across time zones; correction preserves the original evidence", () => {
  const order = airOrder();
  let air = weighed(order.air!);
  for (const key of ["bk", "bookingReceipt", "warehouse", "exportRelease", "draft", "mawb", "handoff",
    "loaded", "atd", "ata", "arrivalNotice", "airportHandover"] as const) air = register(air, key);
  // ATA = 05:00Z. Local calendar dates alone are not a valid comparison.
  const early = register(air, "terminalRelease", { actual: "2026-12-05T20:59:00-08:00" });
  assert.equal(airProgress(early).stages[3].timeConflict, true);
  assert.equal(airProgress(early).complete, false);
  assert.match(airCustomerDraft(order, early).zh, /交付结果待确认/);
  assert.doesNotMatch(airCustomerDraft(order, early).en, /handover is complete/);
  const equalTime = register(early, "terminalRelease", { actual: "2026-12-05T21:00:00-08:00", reason: "更正放货时间" });
  assert.equal(airProgress(equalTime).complete, true);
  assert.equal(equalTime.history.at(-1)?.record.actual, "2026-12-05T20:59:00-08:00");
});

test("A07/A08 Contract scope, POD, idempotent corrections, old order records and optional transit legs", () => {
  const order = airOrder();
  let air = weighed(order.air!);
  const keys = ["bk", "bookingReceipt", "warehouse", "exportRelease", "draft", "mawb", "handoff", "loaded", "atd", "ata",
    "arrivalNotice", "terminalRelease", "airportHandover"] as const;
  for (const key of keys) air = register(air, key);
  assert.equal(airProgress(air).complete, true);
  assert.equal(air.settlements, "pending");
  assert.match(airReview(order, air).outcome, /物流结案/);
  air = changeAirSettings(air, "partner", "door", "customer", air.roles, "");
  assert.equal(airProgress(air).complete, false);
  assert.equal(airProgress(air).next?.pending?.key, "pod");
  assert.throws(() => register(air, "pod", { actual: "2027-01-02T14:00:00Z" }), /未来/);
  assert.throws(() => register(air, "pod", { evidence: "" }), /凭据/);
  const delivered = register(air, "pod");
  assert.strictEqual(register(delivered, "pod"), delivered);
  assert.throws(() => register(delivered, "pod", { evidence: "SIM-POD-2" }), /原因/);
  const corrected = register(delivered, "pod", { evidence: "SIM-POD-2", reason: "修正模拟收据" });
  assert.equal(corrected.history.at(-1)?.record.evidence, mockEvidence.evidence);
  assert.equal(airProgress(corrected).complete, true);
  assert.match(airCustomerDraft(order, corrected).en, /confirmed by POD/);
  const landedVia = saveAirLeg(corrected, { from: "SZX", to: "NRT", number: "SIM-LEG", etd: null, eta: null,
    atd: mockEvidence.actual, ata: "2026-12-06T18:00:00+09:00", operator: "演示", evidence: "SIM-LEG-1" }, airClock);
  assert.equal(landedVia.legs?.[0].to, "NRT");
  const { air: _air, ...legacy } = order;
  legacy.nodes[0] = { ...legacy.nodes[0], confirmed_at: mockEvidence.actual, evidence_reference: "LEGACY-REF" };
  const restored = DemoOrderSchema.parse(legacy);
  assert.equal(restored.nodes[0].evidence_reference, "LEGACY-REF");
  assert.equal(airProgress(createAirSnapshot(restored)).stages[0].complete, false);
});

test("P2: requesting export customs from the recipient does not assign the customer or the forwarder", () => {
  const order = airOrder();
  for (const text of [
    "Please quote Shenzhen to Los Angeles and arrange export customs clearance.",
    "We will deliver to your designated warehouse. Could you please arrange export customs clearance?",
    "We will deliver to your designated warehouse and you will arrange export customs clearance.",
    "We will deliver to your designated warehouse and please arrange export customs clearance.",
    "We will not arrange export customs clearance.",
    "We will arrange export customs clearance unless you can arrange export customs clearance.",
    "送指定合作仓。请贵司负责出口报关。",
  ]) {
    const air = createAirSnapshot(order, undefined, text);
    assert.equal(air.customsArrangement, null, text);
    assert.equal(air.roles.customs, null, text);
  }
  for (const text of [
    airInquiry, "Our customs broker will handle export customs clearance.", "我司将自行办理出口报关。",
  ]) {
    const air = createAirSnapshot(order, undefined, text);
    assert.equal(air.customsArrangement, "customer", text);
    assert.equal(air.roles.customs, "客户／授权报关方");
  }
});

function completeAirFixture(order: DemoOrder) {
  let air = weighed(order.air!);
  for (const key of ["bk", "bookingReceipt", "warehouse", "exportRelease", "draft", "mawb", "handoff",
    "loaded", "atd", "ata", "arrivalNotice", "terminalRelease", "airportHandover"] as const) air = register(air, key);
  return air;
}

test("P2: export release after departure keeps both proofs but blocks progress and closure until corrected", () => {
  const order = airOrder();
  const complete = completeAirFixture(order);
  assert.equal(airProgress(complete).complete, true);
  const bad = register(complete, "exportRelease", { actual: "2026-12-06T05:15:00Z",
    evidence: "SIM-CUSTOMS-VERIFY", reason: "复核实际时刻" });
  assert.equal(bad.events.exportRelease?.evidence, "SIM-CUSTOMS-VERIFY");
  assert.equal(currentAirEvent(bad, "atd").confirmed, true);
  assert.equal(currentAirEvent(bad, "airportHandover").confirmed, true);
  assert.equal(airProgress(bad).stages[1].conflictReason, "出口实际放行晚于起飞");
  assert.equal(airProgress(bad).complete, false);
  assert.equal(airProgress(bad).departed, null);
  assert.doesNotMatch(airCustomerDraft(order, bad).en, /\b(?:ETD|ETA|ATD|ATA)\b|handover is complete|Delivery has been confirmed/);
  assert.match(airCustomerDraft(order, bad).zh, /核对出口放行和实际起飞凭据/);
  assert.doesNotMatch(airReview(order, bad).outcome, /物流结案/);
  const fixed = register(bad, "exportRelease", { actual: "2026-12-06T04:55:00Z",
    evidence: "SIM-CUSTOMS-CORRECTED", reason: "报关授权代理确认时区" });
  assert.ok(fixed.history.some(item => item.record.evidence === "SIM-CUSTOMS-VERIFY"));
  assert.equal(airProgress(fixed).complete, true);
  assert.match(airCustomerDraft(order, fixed).en, /Airport handover is complete/);
  // Only compare the current, applicable cargo record; never confuse an older revision with the new record.
  assert.equal(airProgress({ ...bad, cargoVersion: bad.cargoVersion + 1 }).exportOrderConflict, false);
});

test("P2: resolving offload only or carrying over old acceptance cannot revive an old schedule", () => {
  const order = airOrder();
  const issue = { kind: "offload" as const, actual: "2026-12-06T08:00:00+08:00", evidence: "SIM-OFFLOAD-01",
    nextUpdate: "2026-12-06T10:00:00+08:00", operator: "航线操作", reason: "模拟甩货" };
  const planned = saveAirFlight(order.air!, { ...order.air!.flight, number: "SIM-ORIGINAL", cutoff: null,
    etd: "2026-12-06T14:00:00+08:00", eta: "2026-12-07T09:00:00+08:00" }, undefined, airClock);
  const base = register(planned, "bookingReceipt");
  const offload = saveAirFlight(base, base.flight, issue, airClock);
  const resolved = resolveAirIssue(offload, 0, "已记录异常", "操作", airClock);
  assert.equal(airProgress(resolved).awaitingFlight, true);
  assert.equal(airProgress(resolved).stages[2].blocked, true);
  assert.equal(currentAirEvent(resolved, "bookingReceipt").stale, true);
  assert.equal(showsRevisedFlight(resolved.exceptions[0]), false);
  const newReceipt = register(resolved, "bookingReceipt", { reason: "留存普通订舱回执" });
  assert.equal(airProgress(newReceipt).awaitingFlight, true);
  const loadedBeforeOffload = register(newReceipt, "loaded", { actual: "2026-12-06T07:00:00+08:00" });
  for (const pending of [resolved, newReceipt, loadedBeforeOffload]) {
    const drafts = airCustomerDraft(order, pending);
    assert.match(drafts.zh, /待改配/);
    assert.doesNotMatch(drafts.en + drafts.zh, /ETD|ETA|ATD|ATA/);
  }
  const loaded = register(loadedBeforeOffload, "loaded", { reason: "原航班重承运，确认实装", evidence: "SIM-LOAD-NEW" });
  assert.equal(airProgress(loaded).awaitingFlight, false);
  assert.match(airCustomerDraft(order, loaded).en, /Estimated departure/);
  assert.equal(loaded.exceptions[0].previousFlight.etd, base.flight.etd);
});

test("P2: confirmed rebooking restores only the new time; a second offload invalidates it", () => {
  const order = airOrder();
  const issue = { kind: "offload" as const, actual: "2026-12-06T08:00:00+08:00", evidence: "SIM-OFFLOAD-01",
    nextUpdate: "2026-12-06T10:00:00+08:00", operator: "航线操作", reason: "模拟甩货" };
  const planned = saveAirFlight(order.air!, { ...order.air!.flight, number: "SIM-ORIGINAL", cutoff: null,
    etd: "2026-12-06T14:00:00+08:00", eta: "2026-12-07T09:00:00+08:00" }, undefined, airClock);
  const offload = saveAirFlight(planned, planned.flight, issue, airClock);
  const replacement = { ...offload.flight, number: "SIM-REVISED", cutoff: null,
    etd: "2026-12-07T12:00:00+08:00", eta: "2026-12-07T18:00:00+08:00" };
  for (const [invalid, reportedAt] of [
    [{ ...replacement, number: offload.flight.number, etd: offload.flight.etd }, issue.actual],
    [replacement, "2026-12-06T07:00:00+08:00"],
  ] as const) assert.throws(() => saveAirFlight(offload, invalid, { ...issue, kind: "rebook", actual: reportedAt }, airClock), /有效的新航班/);
  const revised = saveAirFlight(offload, replacement, { ...issue, kind: "rebook" }, airClock);
  const confirmed = resolveAirIssue(resolveAirIssue(revised, 0, "旧异常留档", "操作", airClock), 1, "新航班书面确认", "操作", airClock);
  assert.equal(showsRevisedFlight(confirmed.exceptions[1]), true);
  assert.match(airCustomerDraft(order, confirmed).en, /2026-12-07T12:00/);
  const oldLoad = register(confirmed, "loaded", { actual: "2026-12-07T11:30:00+08:00" });
  const second = saveAirFlight(oldLoad, oldLoad.flight, { ...issue, actual: "2026-12-07T11:45:00+08:00",
    nextUpdate: "2026-12-07T14:00:00+08:00", evidence: "SIM-OFFLOAD-02" }, airClock);
  const resolved = resolveAirIssue(second, 2, "已记录第二次拉货", "操作", airClock);
  assert.equal(currentAirEvent(resolved, "loaded").stale, true);
  assert.equal(airProgress(resolved).awaitingFlight, true);
  assert.doesNotMatch(airCustomerDraft(order, resolved).en, /2026-12-07T12:00|ETD|ETA/);
  assert.equal(resolved.exceptions[2].previousFlight.etd, confirmed.flight.etd);
});

test("fulfillment evidence accepts only small PDF/JPEG/PNG files with matching MIME and signature", async () => {
  const pdf = new Uint8Array([37,80,68,70,45,49,46,52,10]);
  const png = new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  assert.equal(await inspectEvidence(new File([pdf], "SIM-booking.PDF", { type: "application/pdf" })), "application/pdf");
  assert.equal(await inspectEvidence(new File([png], "SIM-doc.png")), "image/png");
  assert.equal(await inspectEvidence(new File([new Uint8Array([0xff,0xd8,0xff,0xe0])], "SIM-doc.jpeg", { type: "image/jpeg" })), "image/jpeg");
  await assert.rejects(inspectEvidence(new File([pdf], "SIM-booking.svg", { type: "image/svg+xml" })), /只支持/);
  await assert.rejects(inspectEvidence(new File([pdf], "SIM-booking.pdf", { type: "text/html" })), /只支持/);
  await assert.rejects(inspectEvidence(new File(["<html>spoof</html>"], "SIM-fake.png", { type: "image/png" })), /内容与格式不符/);
  await assert.rejects(inspectEvidence(new File([], "SIM-empty.jpg", { type: "image/jpeg" })), /不能为空/);
  await assert.rejects(inspectEvidence(new File([new Uint8Array(MAX_EVIDENCE_BYTES + 1)], "SIM-tall.png")), /5 MB/);
});

test("fulfillment attachments bind to order, precise subitem and flight history without touching the receipt shape", async () => {
  const order = { id:"SIM-ONE", confirmed_at:"2026-12-03T10:00:00+08:00" };
  const receipt = { confirmed_at:"2026-12-05T10:00:00+08:00", evidence_reference:"SIM-DOC" };
  const scope = oceanEvidenceScope(order, "isf_ams", receipt, "isf");
  assert.notEqual(scope, oceanEvidenceScope(order, "isf_ams", receipt, "ams"));
  assert.notEqual(scope, oceanEvidenceScope(order, "isf_ams", receipt));
  assert.notEqual(scope, oceanEvidenceScope({ ...order, id:"SIM-TWO" }, "isf_ams", receipt, "isf"));
  assert.notEqual(scope, oceanEvidenceScope({ ...order, confirmed_at:"2026-12-04T10:00:00+08:00" }, "isf_ams", receipt, "isf"));
  assert.ok(!scope.includes(receipt.evidence_reference));
  const air = { recorded:"2026-12-06T03:00:00Z", cargoVersion:1, flightVersion:1 };
  const flight = airEvidenceScope(order, "mawb", air);
  assert.notEqual(flight, airEvidenceScope(order, "hawb", air));
  assert.notEqual(flight, airEvidenceScope(order, "mawb", { ...air, recorded:"2026-12-06T08:00:00Z" }));
  assert.notEqual(flight, airEvidenceScope(order, "mawb", { ...air, flightVersion:2 }));
  let confirmed = 0;
  await saveWithEvidence(null, null, () => { confirmed++; });
  assert.equal(confirmed, 1);
  await assert.rejects(saveWithEvidence(new File(["bad"], "SIM-invalid.pdf"), scope, () => { confirmed++; }), /内容与格式不符/);
  assert.equal(confirmed, 1);
});

test("customer copy blocks unsupported promises without blocking conditional checks", () => {
  const issue = (text: string) => customerCopyIssue(text, [], [], "example", undefined, []);
  for (const text of [
    "我们保证没有额外关税，舱位已确认。", "我们保证不会产生额外税费。", "我们承诺包清关。",
    "We guarantee that no additional customs duties will apply.", "We guarantee that the import duty is 15%.",
    "Customs clearance is guaranteed.", "Space has been secured.", "We confirm the booking.",
    "我们不能承诺包清关。我们保证不会产生额外关税。",
    "我们保证通关。", "这票清关包过。", "免征关税。", "我们保证不收关税。", "关税为零。",
    "We guarantee no additional tariffs.", "We guarantee 0% import duty.", "Tariffs are waived.",
    "We can guarantee your cargo will clear customs.", "Your shipment will clear customs without any duty.",
    "We guarantee that you will pay no tariffs.", "We guarantee delivery with zero tariffs.",
    "We will clear customs for you, guaranteed.", "We guarantee that 5 percent customs duty applies.",
    "We cannot guarantee customs clearance, and no additional tariffs apply.",
    "We cannot guarantee booking and tax will be 15%.", "We do not only guarantee customs clearance.",
    "请先核实税费，同时保证通关。", "我们不保证准时到达，但包清关。",
  ]) assert.match(issue(text), /未经核实/, text);
  for (const text of [
    "我们不能承诺包清关或免关税。请先核实税率和舱位。", "舱位和运价以确认结果为准。",
    "We cannot guarantee no additional duties. Space is subject to confirmation.",
    "The customer requested guaranteed customs clearance. We will check with the broker.",
    "If the carrier confirms space, we will share the next steps.",
    "Please verify whether the import duty is 15% with the broker.",
    "请确认舱位。", "我们会向航司确认舱位。", "舱位已提交申请，待航司确认。", "能否确认舱位？",
    "Please confirm space availability.", "Could you please confirm the booking?",
    "We will confirm space with the airline.", "Please confirm the booking.",
    "We cannot guarantee customs clearance and zero duties.",
    "请报关行核实是否适用 0% 进口关税。", "We will check whether this is duty-free.",
  ]) assert.equal(issue(text), "", text);
});

test("customer copy distinguishes completed booking claims from verification", () => {
  const issue = (text: string) => customerCopyIssue(text, [], [], "example", undefined, []);
  const completed = [
    "我们已确认您的舱位。", "我们已为您确认舱位。", "我们已向航司确认舱位。",
    "我方已与承运人书面确认该票舱位。", "您的舱位已由航司确认。",
    "税费还待核实，而且已向航空公司确认了您的舱位。",
    "We have confirmed your booking.", "We have already confirmed your booking with the airline.",
    "We’ve secured your air freight booking.", "The airline confirmed our requested slot.",
    "Your booking has already been confirmed by the airline.", "The cargo space was booked.",
    "We’ve confirmed with the carrier that your booking is confirmed.",
    "We will check the rate and have officially confirmed your booking.",
    "We will verify the rate and the airline has already confirmed your booking.",
  ];
  const checks = [
    "我们尚未确认您的舱位。", "我们会向航司确认您的舱位。", "请确认您的舱位。",
    "目前没有舱位回执，我们会向航空公司核实。", "请问航司已经确认舱位了吗？",
    "我们已向航司确认舱位状态，舱位仍待确认。", "我们已确认您的舱位尚未落实。",
    "我们已确认舱位状态，尚无回执。",
    "We have not confirmed your booking yet.", "We haven’t confirmed your booking yet.",
    "Could you please confirm your booking?", "Has the airline confirmed your requested slot?",
    "When was your booking confirmed?", "We will confirm your booking with the airline.",
    "No airline has confirmed your booking.", "Your booking has not yet been confirmed.",
    "We have confirmed your booking details with the airline.",
    "We have confirmed that your booking is still pending.",
    "Your booking will be confirmed once the carrier approves it.",
  ];
  for (const text of completed) assert.match(issue(text), /未经核实/, text);
  for (const text of checks) assert.equal(issue(text), "", text);
});
