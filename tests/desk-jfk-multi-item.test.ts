import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import https from "node:https";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import { createJiti } from "jiti";
import { jfkDemoMail, jfkOfflineMail, normalizeJfkMail } from "../lib/jfk-demo-mail";
import { matchesJfkExperienceMail, matchesJfkExperiencePacking } from "../lib/jfk-experience-evidence";
import { jfkDemoReview } from "../lib/jfk-demo-review";
import records from "../data/desk-jfk-records.json";
import reviewedModels from "../data/desk-jfk-model-records.json";
import { JFK_CASE_ID, assessJfkReply, jfkExamples, jfkActionsSchema, jfkCoachingActionsSchema, protectJfkActions, protectJfkRound, runJfkTraining } from "../lib/jfk-training";
import { packingText } from "../app/desk/demo-packing";
import { deskDiagnosis } from "../lib/rules/desk-diagnosis";
import { deskStrategies } from "../lib/desk-business";
import { analyzeLocally } from "../lib/rules/inquiry-check";
import { buildPrecheck, findingFingerprint, adoptPrecheck } from "../lib/rules/compliance-precheck";
import { draftInquiryReply } from "../lib/rules/inquiry-reply";
import { orderNumber, suggestLocalHs6 } from "../lib/rules/hs-commodity";
import { readFileSync } from "node:fs";
import { InquiryAnalysisSchema, RouteProductSchema } from "../shared/schema";

const mail = `Subject: Air rates to JFK / EXW Nantong / TP-JFK-01

Dear Team,

Kindly share your best air rates to JFK for the below shipment.
Please check options ex HKG also. We need both direct and indirect rates with flight schedules.
Pls quote KJ and D0 separately if available.

1. Express rate with dedicated pickup
2. General rate with standard pickup

Terms: Ex-Works (EXW)
POD: JFK, New York, USA
Collection address:
Agricultural Machinery Maintenance Station Group 3, Xuzhuang Village, Xingren Town,
Tongzhou District, Nantong City, Jiangsu Province, China

Commodity: Industrial frame parts and accessories
Packing List Ref: TP-JFK-01

Dimensions / Gross Weight:
127 x 55 x 115 CM - 147 kgs
201 x 64 x 69 CM - 165 kgs
Total: 2 packages / 312 kgs gross

Please advise if you need any further details before quoting.

Best regards,
Overseas Desk`;
const packing = `[附件: Packing_List_TP-JFK-01.pdf · 第 1 页]
Packing List Ref: TP-JFK-01
Item Goods Description Specification / Remarks Quantity
A1 Aluminum extrusion profiles 6063-T5, unassembled, origin: China 40 pcs
A2 Stainless steel socket head screws M6 100 pcs
A3 Nylon end caps For frame profiles 60 pcs
A4 EPDM rubber sealing strips For frame joints 20 rolls
A5 DC motors For frame drive assemblies 4 pcs
A6 Wireless remote controllers For drive control 6 pcs
Package No. A1 cut length (mm) Package size (cm) Gross weight (kg)
PKG 01 1200 127 x 55 x 115 147
PKG 02 1950 201 x 64 x 69 165
Shipping route: Shenzhen Bao'an International Airport (SZX), China to JFK, New York, USA by air freight.
TOTAL PACKAGE: 2 PKGS, TOTAL G.W.: 312 KGS, OUTER VOLUME: 1.691 CBM`;

const attach = (body = packing, name = "cargo.pdf") => "\n--- Attachment: " + name + " ---\n" + body;
const full = mail + attach();
const local = (body: string) => InquiryAnalysisSchema.parse(analyzeLocally({ body }));
const check = (text: string) => buildPrecheck({ text });
const lines = (text: string, id: string) => check(text).findings.filter(f => f.id === id);

test("JFK recording allows only the evidence for each stage and applies verified model classifications", async () => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") } });
  const { applyJfkModelFields, jfkModelEvidence, mailExcerpts, pdfExcerpts, validatedJfkFields, verifiedExcerpts } =
    await jiti.import<typeof import("../lib/jfk-model-records")>("../lib/jfk-model-records.ts");
  const outboundMail = verifiedExcerpts(mail, mailExcerpts);
  assert.ok(outboundMail);
  const outboundPdf = verifiedExcerpts(packingText, pdfExcerpts);
  assert.ok(outboundPdf);
  assert.doesNotMatch(jfkModelEvidence(outboundMail), /Collection address|Overseas Desk|aluminum extrusion|SZX/i);
  assert.match(jfkModelEvidence(outboundMail, outboundPdf), /A1 Aluminum extrusion/);

  // Exercise validation and projection in memory. This is never a persisted model record.
  const mailOutput = {
    mode: "air", destination: "JFK", incoterm: "EXW", origin: null, alternateOrigin: "HKG",
    carriers: ["KJ", "D0"], commodity: "Industrial frame parts and accessories", pieces: 2, grossKg: 312,
    volumeCbm: null, goods: [],
    packages: [
      { lengthCm: 127, widthCm: 55, heightCm: 115, grossKg: 147 },
      { lengthCm: 201, widthCm: 64, heightCm: 69, grossKg: 165 },
    ],
  };
  assert.ok(validatedJfkFields("mail", mailOutput));
  assert.equal(validatedJfkFields("mail", { ...mailOutput, origin: "SZX" }), undefined);
  assert.equal(validatedJfkFields("mail", { ...mailOutput, commentary: "unexpected" }), undefined);
  assert.equal(validatedJfkFields("packing", mailOutput), undefined);
  const goods = records.packing.cargo_items.map(row => ({
    line: row.line_id, name: row.raw_name, quantity: row.quantity, unit: row.unit, category: row.category,
  }));
  const fields = validatedJfkFields("packing", { ...mailOutput, origin: "SZX", volumeCbm: 1.691, goods });
  assert.ok(fields);
  const source = analyzeLocally({ body: mail + "\n--- Attachment: verified.pdf ---\n" + packingText });
  const receipt = { model: "unit-only", receivedAt: "", inputSha256: "", resultSha256: "", providerReceiptSha256: "" };
  const merged = applyJfkModelFields(source, "packing", { receipt, fields });
  assert.ok(merged);
  assert.equal(merged.gross_weight.value.amount, 312);
  assert.equal(merged.cargo_items?.filter(item => item.classification_source === "ai").length, 6);
  assert.equal(applyJfkModelFields(analyzeLocally({ body: mail }), "packing", { receipt, fields }), undefined);
});

test("JFK 312 kg uses the KJ allotment with the Shenzhen partner as an alternative", () => {
  const result = local(full);
  assert.equal(result.chargeable_weight_kg?.value, 312);
  const [route] = deskStrategies(result, mail, [], "2026-12-19");
  assert.equal(route.mode, "优势直配模式");
  assert.equal(route.primary.id, "szx-jfk-kj-bsa");
  assert.ok(route.alternatives.some(item => item.id === "szx-jfk-partner-east"));
});

test("LAX 600 kg still prioritizes the existing direct BSA", () => {
  const body = "Air freight from SZX to LAX. Gross weight: 600 kg. Volume: 1 CBM.";
  const [route] = deskStrategies(local(body), body, [], "2026-12-19");
  assert.equal(route.mode, "优势直配模式");
  assert.equal(route.primary.id, "szx-lax-bsa");
});

test("declared vague names survive mail edits and the packing breakdown without changing the match", () => {
  const name = "Industrial frame parts and accessories";
  for (const body of [mail, full, "Commodity: " + name, "Commodity: " + name + ". 2 x 40HQ."]) {
    const result = local(body);
    assert.deepEqual(result.commodity, { value: name, evidence_text: name });
    assert.equal(result.warnings.find(w => w.code === "vague_commodity")?.evidence_text, name);
  }
  const edited = check("Commodity: Spare frame parts and accessories").commodityReview;
  assert.equal(edited.commodity?.value, "Spare frame parts and accessories");
  assert.equal(edited.commodity_clarity.matched_term, "parts");
  const plain = local("Please quote industrial frame parts and accessories.");
  assert.equal(plain.commodity?.value, "parts");
  assert.equal(plain.warnings.find(w => w.code === "vague_commodity")?.evidence_text, "parts");
  assert.deepEqual(edited.commodity_clarity.follow_up, plain.commodity_clarity?.follow_up);
});

test("all seed routes validate and new air rates are anonymous and internally consistent", () => {
  const raw = readFileSync(new URL("../data/products.json", import.meta.url), "utf8");
  const products = RouteProductSchema.array().parse(JSON.parse(raw));
  assert.equal(products.length, 14);
  assert.equal(new Set(products.map(item => item.id)).size, 14);
  assert.doesNotMatch(raw, /\b(?:Amy|Ellie|EQ)\b|欠重|罚款|罚金|延误/i);
  assert.equal(products.find(item => item.id === "szx-jfk-kj-bsa")?.carrier_service, "KJ 固定包板（合成示例）");
  assert.equal(new Set(products.map(item => item.carrier_service)).size, products.length);
  for (const item of products.slice(7)) {
    assert.equal(item.transport_mode, "air");
    assert.equal(item.cut_off, "2026-12-31");
    assert.equal(item.valid_until, item.cut_off);
    assert.equal(item.etd, "2027-01-02");
    assert.equal(Date.parse(item.eta) - Date.parse(item.etd), item.transit_days * 86400000);
    assert.equal(item.cost_floor_usd, null);
    assert.equal(item.supplier_code, null);
    assert.ok(item.guide_quote_usd > 0);
    assert.match(item.remarks, /合成示例参考价.*承运方的接收条件/);
  }
});

test("T01 · manual inquiry separates the alternate, carriers and pickup without inventing goods", () => {
  const result = local(mail);
  assert.equal(result.pol, null);
  assert.deepEqual(result.pod?.value, ["JFK"]);
  assert.deepEqual(result.alternate_pols?.map(p => p.value), ["HKG"]);
  assert.deepEqual(result.requested_carriers?.map(c => c.code), ["KJ", "D0"]);
  assert.deepEqual(result.pickup_options?.map(p => p.kind), ["dedicated", "standard"]);
  assert.deepEqual(result.routing_options?.map(p => p.value), ["direct", "indirect", "flight_schedules"]);
  assert.equal(result.commodity_clarity?.status, "vague");
  assert.equal(result.cargo_items, undefined);
  assert.equal(result.volume?.value.amount, 1.691);
  assert.ok(!result.missing_fields.includes("单件尺寸及单位"));
  const draft = draftInquiryReply(result);
  assert.match(draft.en, /HKG[\s\S]*KJ.*D0[\s\S]*direct and indirect.*flight schedules[\s\S]*dedicated pickup.*standard pickup/);
  assert.doesNotMatch(JSON.stringify([draft, result, check(mail).questions]), /aluminum|batter|motor|AD\/CVD|铝型材|电池|电机|双反|单件尺寸/i);
  assert.match(draft.zh, /材质/);
});

test("P1-1 · independent totals take precedence over an incomplete package list", () => {
  for (const declaration of ["2 cartons, gross weight 90 kg", "2 cartons, 90 kg", "2 cartons\nGross weight: 90 kg"]) {
    const text = "Air freight from SZX to LAX.\n" + declaration + "\n40x50x60 cm - 10 kg\nCW: 95 kg";
    const result = local(text);
    const weights = result.weight_reconciliation!;
    assert.equal(weights.conflict, true, declaration);
    assert.deepEqual([weights.mail?.pieces, weights.mail?.gross_weight_kg, weights.rows.pieces, weights.rows.gross_weight_kg], [2, 90, 1, 10]);
    assert.equal(result.pieces?.value, 2);
    assert.equal(result.gross_weight?.value.amount, 90);
    assert.equal(result.chargeable_weight_kg?.value, 95);
    assert.ok(result.warnings.some(w => w.code === "packing_mismatch"));
    assert.match(draftInquiryReply(result).en, /reconcile|discrepancy/i);
  }
  const noCW = local("Air freight to LAX.\n2 cartons, 90 kg\n40x50x60 - 10 kg");
  assert.equal(noCW.weight_reconciliation?.conflict, true);
  assert.equal(noCW.chargeable_weight_kg, null);
});

test("P1-2 · itemized air replies retain standard shipment and commodity questions", () => {
  const text = "Air freight from SZX to JFK. Packing List Ref: BAT-01\nCommodity: General cargo"
    + attach("Packing List Ref: BAT-01\nItem Goods Description Quantity\nA1 Lithium-ion battery packs 10 pcs\nA2 Portable Bluetooth radios 4 pcs");
  const result = local(text);
  assert.equal(result.cargo_items?.length, 2);
  const reply = draftInquiryReply(result);
  assert.match(reply.en, /gross weight/i);
  assert.match(reply.en, /length, width, and height/i);
  assert.match(reply.en, /cargo-ready date/i);
  assert.match(reply.en, /Incoterm/i);
  assert.match(reply.en, /UN38\.3/);
  assert.match(reply.en, /FCC ID/);
  assert.match(reply.zh, /货好日/);
  assert.match(reply.zh, /UN38\.3/);
  assert.match(reply.zh, /FCC ID/);
});

test("P1-3 · ordinary air routes flag a different destination in the same-PO packing list", () => {
  for (const request of ["Air freight from SZX to LAX.", "Please quote air freight. From SZX to LAX."]) {
    const text = request + "\nPO ROUTE-33" + attach("PO ROUTE-33\nShipping route: SZX to JFK by air freight.");
    const result = local(text);
    assert.deepEqual(result.pod?.value, ["LAX"]);
    assert.match(result.pod!.evidence_text, /SZX to LAX/);
    assert.ok(result.warnings.some(w => w.code === "destination_conflict"));
    assert.ok(check(text).findings.some(f => f.title === "运输目的地待核"));
  }
});

test("P1-4 · a preceding foreign packing list cannot supply a shared product row's provenance", () => {
  const second = packing.replace("Packing_List_TP-JFK-01.pdf · 第 1 页", "valid.pdf · 第 4 页");
  const foreign = packing.replaceAll("TP-JFK-01", "OTHER-12");
  const result = local(mail + attach(foreign, "foreign.pdf") + attach(second, "valid.pdf"));
  assert.equal(result.cargo_items?.length, 6);
  assert.ok(result.cargo_items?.every(item => item.evidence.source === "valid.pdf" && item.evidence.page === 4));
  assert.ok(check(mail + attach(foreign) + attach(second)).cargo_items.every(item => item.evidence.source === "valid.pdf"));
});

test("P2-1 · different same-number rows survive while renamed and normalized copies deduplicate", () => {
  const intro = "Air freight to JFK. Packing List Ref: MIX-01\nCommodity: General cargo";
  const header = "Packing List Ref: MIX-01\nItem Goods Description Quantity\n";
  const first = attach(header + "A1 Nylon end caps 20 pcs", "caps.pdf");
  const second = attach(header + "A1 Wireless remote controllers 10 pcs", "remote.pdf");
  const repeated = attach(header + "a1 nylon   end caps 20 PCS", "copy.pdf");
  const text = intro + first + second + repeated;
  const result = local(text);
  assert.deepEqual(result.cargo_items?.map(item => [item.line_id, item.raw_name, item.evidence.source]), [
    ["A1", "Nylon end caps", "caps.pdf"], ["A1", "Wireless remote controllers", "remote.pdf"],
  ]);
  const findings = lines(text, "TP-R15");
  assert.equal(findings.length, 2);
  assert.ok(findings.every(f => f.evidence[0].label === "remote.pdf" && f.item_ids?.[0] !== "A1"));
  assert.match(draftInquiryReply(result).en, /batteries[\s\S]*RF or infrared/);
});

test("P2-2 · even an unadorned destination conflict leads with a destination question", () => {
  const text = "Air freight to LAX. PO PLAIN-28" + attach("PO PLAIN-28\nShipping route: SZX to JFK by air freight.");
  const draft = draftInquiryReply(local(text));
  assert.match(draft.en.split("\n\n")[2], /confirm.*destination airport/i);
  assert.match(draft.zh.split("\n\n")[2], /确认最终目的机场/);
  assert.doesNotMatch(draft.en, /SZX\s*(?:→|to)\s*(?:LAX|JFK)/);
  assert.deepEqual(adoptPrecheck(draft, check(text).questions), draft);
});

test("P2-3 · routing-only requests keep both quote options and the standard follow-ups", () => {
  const result = local("Air freight from SZX to LAX. Please quote direct and indirect rates with flight schedules.");
  const draft = draftInquiryReply(result);
  assert.match(draft.en, /direct and indirect.*flight schedules/);
  assert.match(draft.zh, /直飞与中转.*班期/);
  assert.match(draft.en, /gross weight/);
});

test("P2-4 · rejected service clauses and unknown alternatives are excluded", () => {
  const result = local("Air freight from SZX to JFK. Please do not send direct flights. No need to check options ex XXX. "
    + "Please check options ex YYY. Check options ex HKG. Please send indirect rates and flight schedules. "
    + "Skip dedicated pickup; please quote standard pickup. 不需要查班期。");
  assert.deepEqual(result.routing_options?.map(o => o.value), ["indirect", "flight_schedules"]);
  assert.deepEqual(result.alternate_pols?.map(o => o.value), ["HKG"]);
  assert.deepEqual(result.pickup_options?.map(o => o.kind), ["standard"]);
  assert.doesNotMatch(draftInquiryReply(result).en, /\bdirect\b|\bXXX\b|\bYYY\b|dedicated/i);
  const negative = local("Air freight to JFK. Don't send flight schedules or indirect flights. Exclude standard pickup. No need to check options ex HKG.");
  assert.equal(negative.routing_options, undefined);
  assert.equal(negative.alternate_pols, undefined);
  assert.equal(negative.pickup_options, undefined);
  assert.doesNotMatch(draftInquiryReply(negative).en, /prioritize checking nonstop|connecting option/);
});

test("T02 · shipment route, packages, evidence, per-item questions and public references", () => {
  const result = local(full);
  assert.equal(result.pol?.value, "SZX");
  assert.match(result.pol!.evidence_text, /Shipping route/);
  assert.equal(result.alternate_pols?.[0].value, "HKG");
  assert.equal(result.pieces?.value, 2);
  assert.equal(result.gross_weight?.value.amount, 312);
  assert.equal(result.volume?.value.amount, 1.691);
  assert.equal(result.chargeable_weight_kg?.value, 312);
  assert.doesNotMatch(result.chargeable_weight_kg!.evidence_text, /controllers|screws/i);
  assert.deepEqual(result.packages?.map(p => p.volume_cbm), [0.803275, 0.887616]);
  assert.equal(result.cargo_items?.length, 6);
  assert.equal(new Set(result.cargo_items?.map(i => i.category)).size, 4);
  assert.ok(result.cargo_items?.every(item => item.classification_source === "local" && item.evidence.page === 1 && packing.includes(item.evidence.quote)));
  assert.deepEqual(result.cargo_items?.map(i => i.quantity), [40, 100, 60, 20, 4, 6]);
  assert.equal(result.hs6_candidates, null);
  assert.equal(suggestLocalHs6("Stainless steel socket head screws"), null);
  assert.equal(suggestLocalHs6("electrical sockets")?.hs6, "853669");
  const report = check(full);
  assert.equal(report.facts.gross, 312);
  assert.equal(report.facts.pieces, 2);
  assert.deepEqual(report.findings.map(f => [f.id, f.item_ids, f.refs]), [
    ["TP-R13", ["A1"], ["US-11", "US-C01"]], ["TP-R14", ["A5"], ["US-13"]],
    ["TP-R15", ["A6"], ["US-13"]], ["TP-R15", ["A6"], ["US-12"]],
  ]);
  assert.equal(new Set(report.findings.map(f => findingFingerprint("example", f))).size, 4);
  assert.ok(report.findings.every(f => f.staged_docs?.conditional.length));
  const draft = draftInquiryReply(result);
  assert.match(draft.en, /ex SZX[\s\S]*ex HKG[\s\S]*KJ.*D0/);
  assert.match(draft.en, /alloy certificate[\s\S]*permanent magnets[\s\S]*batteries[\s\S]*RF or infrared/);
  assert.ok(draft.en.includes("Any rate, schedule, and space are subject to confirmation."));
  assert.deepEqual(adoptPrecheck(draft, report.questions), draft);
});

test("T03 · duplicate, renamed, reordered, renumbered and unrelated attachments", () => {
  const pasted = local(mail + "\n" + packing);
  assert.equal(pasted.pol?.value, "SZX");
  assert.equal(pasted.pieces?.value, 2);
  assert.equal(pasted.cargo_items?.[0].evidence.page, 1);
  for (const ref of ["Packing List No. AC-39", "Packing List Ref: AC-39", "PO AC-39"]) assert.equal(orderNumber(ref), "AC-39");
  const reversed = packing.replace(/A\d [^\n]+ pcs\nA2[^\n]+\nA3[^\n]+\nA4[^\n]+\nA5[^\n]+\nA6[^\n]+/, table =>
    table.split("\n").reverse().join("\n").replace(/\bA(\d)/g, "X$1"));
  const changed = (mail + attach(reversed) + attach(reversed, "copy.pdf")).replaceAll("TP-JFK-01", "PL-294");
  assert.equal(local(changed).cargo_items?.length, 6);
  assert.equal(local(changed).pieces?.value, 2);
  assert.equal(local(changed).gross_weight?.value.amount, 312);
  assert.deepEqual(lines(changed, "TP-R14")[0].item_ids, ["X5"]);
  assert.deepEqual(lines(changed, "TP-R13")[0].item_ids, ["X1"]);
  assert.deepEqual(lines(changed, "TP-R15")[1].item_ids, ["X6"]);
  assert.equal(local(changed.replace(/X(\d) /g, "Item $1 ")).cargo_items?.length, 6);
  const other = mail + attach(packing.replaceAll("TP-JFK-01", "OTHER-12"));
  assert.equal(local(other).cargo_items, undefined);
  assert.equal(local(other).pol, null);
  assert.doesNotMatch(check(other).modelEvidence, /aluminum|motors/i);
  assert.ok(!local(other).warnings.some(w => w.code === "fcc"));
  const single = "PO LP-54. Commodity: Furniture parts." + attach("PO LP-54.\nItem 2: Wooden kitchen cabinet sets HS 940340 6 pcs");
  assert.equal(local(single).hs6_candidates, null);
  assert.equal(local(single).commodity_clarity?.status, "vague");
});

test("T04 · origin must be on the extrusion row and the product must be present", () => {
  assert.equal(lines(full.replace(/^A1 .+$/m, ""), "TP-R13").length, 0);
  assert.equal(lines(full.replace("origin: China", "origin: Germany"), "TP-R13").length, 0);
  const unknown = full.replace("origin: China", "");
  const finding = lines(unknown, "TP-R13")[0];
  assert.match(finding.next, /原产地/);
  assert.deepEqual(finding.refs, []);
  assert.doesNotMatch(JSON.stringify(finding), /570-96|双反/);
});

test("T05 · address, foreign route and destination conflict", () => {
  const foreign = full.replaceAll("JFK, New York, USA", "FRA, Germany");
  assert.equal(lines(foreign, "TP-R13").length, 0);
  assert.deepEqual(local(foreign).pod?.value, ["FRA"]);
  const conflict = full.replace("to JFK, New York, USA by", "to FRA, Germany by");
  assert.equal(lines(conflict, "TP-R13").length, 0);
  assert.ok(local(conflict).warnings.some(w => w.code === "destination_conflict"));
  const address = full + "\nConsignee address: Sharjah-U.A.E. / Dubai";
  assert.deepEqual(local(address).pod?.value, ["JFK"]);
  assert.deepEqual(check(address).facts.transit_countries, []);
  assert.ok(check(address).questions.some(q => q.id === "consignee"));
});

test("T06 · independent battery, infrared and magnet negations", () => {
  for (const body of [full.replace("6 pcs", "6 pcs\nNo batteries included. Infrared only."), full + "\nRemote controllers: No batteries included. Infrared only."]) {
    assert.equal(lines(body, "TP-R15").length, 0);
    assert.equal(lines(body, "TP-R14").length, 1);
    assert.doesNotMatch(draftInquiryReply(local(body)).en, /batter|RF or infrared/i);
  }
  const noBattery = full.replace("6 pcs", "6 pcs. No batteries included.");
  assert.deepEqual(lines(noBattery, "TP-R15").map(f => f.refs), [["US-12"]]);
  const infrared = noBattery.replace("included.", "included. Infrared only.");
  assert.deepEqual(check(infrared).findings.map(f => f.id), ["TP-R13", "TP-R14"]);
  assert.doesNotMatch(draftInquiryReply(local(infrared)).en, /batter|RF or infrared/i);
  assert.equal(lines(full.replace("DC motors", "non-magnetic DC motors"), "TP-R14").length, 0);
});

test("T07 · ordered carrier codes never autocorrect DO or include stop words", () => {
  for (const [input, expected] of [["kj / D0 / KJ", ["KJ", "D0"]], ["d0", ["D0"]], ["DO", []], ["KJ and DO", ["KJ"]]] as const) {
    assert.deepEqual((local(mail.replace("KJ and D0", input)).requested_carriers ?? []).map(c => c.code), expected);
  }
});

test("T08 · conflicting TOTAL preserves every weight", () => {
  const result = local(full.replace("312 KGS", "320 KGS"));
  const r = result.weight_reconciliation!;
  assert.deepEqual([r.mail, r.rows, r.attachment].map(s => s?.gross_weight_kg), [312, 312, 320]);
  assert.ok(r.conflict && result.warnings.some(w => w.code === "packing_mismatch"));
  assert.equal(result.gross_weight?.value.amount, 312);
});

test("T09 · Live validates classifications and protects both languages", async t => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") } });
  const { analyzeInquiry } = await jiti.import<typeof import("../lib/llm")>("../lib/llm");
  const previous = process.env.OPENAI_API_KEY;
  t.after(() => { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; });
  delete process.env.OPENAI_API_KEY;
  const run = () => analyzeInquiry({ body: full }, { precheck: check(full) });
  const demo = await run();
  assert.equal(demo.mode, "demo");
  assert.ok(demo.analysis.cargo_items?.every(row => row.classification_source === "local"));
  process.env.OPENAI_API_KEY = "fixture-jfk";
  let draft = "Please confirm 6063 alloy and M6 specifications. If applicable, please check UN 38.3 and 47 CFR §15.201.";
  let chinese: string | undefined;
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
    draft_en: draft, draft_zh: chinese ?? draft, cargo_items: demo.analysis.cargo_items!.map(({ line_id, raw_name, category, subcategory, quantity, unit }, i) =>
      ({ line_id, raw_name, category, subcategory, quantity: i === 1 ? 500 : quantity, unit: i === 2 ? "pairs" : unit })),
  }) } }] }));
  const live = await run();
  assert.equal(live.mode, "live");
  assert.deepEqual(live.draft_sources, { en: "ai", zh: "ai" });
  assert.deepEqual(live.analysis.cargo_items?.slice(0, 3).map(item => item.classification_source), ["ai", "local", "local"]);
  const condition = "Any rate, schedule, and space are subject to confirmation.";
  const conditionZh = "价格、班期和舱位均以进一步确认为准。";
  const fullEn = "Thanks for sending the packing list. We will price direct and connecting flights from Shenzhen (SZX) to JFK, "
    + "with Hong Kong (HKG) as an alternative, and send flight timetables. We will get individual rates from KJ and D0 "
    + "and compare dedicated truck pickup with regular collection in Nantong. Please confirm the inland transfer from Nantong to the airports. "
    + "Could you send the mill certificate and profile cross-sectional drawing for the 6063-T5 aluminum profiles on A1 and confirm the assembly, complete kit, manufacturer and exporter? "
    + "For the A5 motor, please share the model and packing and confirm if it uses permanent magnets. For the A6 remotes, are batteries included? "
    + "Please specify battery type and packing, and confirm whether the remote uses RF or infrared only and share any FCC ID. "
    + "The importer will review any applicable import duties. Airline approval is required for final acceptance.";
  const fullZh = "谢谢您发来的箱单。我们会分别向 KJ 和 D0 询价，核对深圳 SZX 至 JFK 的直航及转机方案并提供时刻表，香港 HKG 作备选。"
    + "我们会对比南通独立车辆提货和平常的常规揽收，请确认南通至机场的中转安排。"
    + "A1 的 6063-T5 铝型材请提供材质证书和截面图，并说明组装方式、是否整套及生产商、出口商。"
    + "请提供 A5 电机型号和包装信息，并说明是否有永磁体。请确认 A6 是否带电池，并告知规格和包装。"
    + "遥控器是射频还是红外？如适用请提供 FCC ID。进口税费由进口商核实，最终收运须经航空公司确认。";
  for (const [bodyEn, bodyZh] of [[fullEn, fullZh], ["Thank you for the packing list.", "感谢提供箱单。"]] as const) {
    draft = bodyEn + "\n\n" + condition + "\n\nBest regards,\nTradePilot";
    chinese = bodyZh + "\n\n" + conditionZh + "\n\n顺祝商祺\n贸航";
    const reply = await run();
    assert.deepEqual(reply.draft_sources, { en: "ai", zh: "ai" });
    for (const [value, statement, closing] of [
      [reply.draft.en, condition, "Best regards,"], [reply.draft.zh, conditionZh, "顺祝商祺"],
    ]) {
      assert.equal(value.split(statement).length, 2);
      assert.ok(value.includes("\n\n" + statement + "\n\n" + closing));
      for (const term of ["KJ", "D0", "SZX", "HKG"]) assert.equal(value.split(term).length, 2, term + " in " + value);
    }
    if (bodyEn === fullEn) {
      assert.equal(reply.draft.en, draft);
      assert.equal(reply.draft.zh, chinese);
    } else {
      assert.match(reply.draft.en, /cross-section drawing[\s\S]*permanent magnets[\s\S]*batteries[\s\S]*RF or infrared/);
      assert.match(reply.draft.zh, /截面图[\s\S]*永磁体[\s\S]*电池[\s\S]*射频还是仅红外/);
    }
  }
  draft = "We will check direct flights and quote KJ. Please send the mill certificate for the 6063-T5 aluminum profiles for the customs declaration.";
  chinese = "我们会核对直航并向 KJ 询价，请提供铝型材的材质证书。";
  const partial = await run();
  assert.deepEqual(partial.draft_sources, { en: "ai", zh: "ai" });
  assert.match(partial.draft.en, /indirect options with flight schedules/);
  assert.match(partial.draft.en, /also provide the cross-section drawing/);
  assert.match(partial.draft.zh, /另提供截面图/);
  for (const value of [partial.draft.en, partial.draft.zh]) {
    assert.equal(value.split("KJ").length, 2);
    assert.match(value, /D0/);
  }
  assert.doesNotMatch(partial.draft.en, /alloy certificate/);
  assert.doesNotMatch(partial.draft.zh, /合金材质证明/);
  const disputed = "Air freight from SZX to LAX. PO LIVE-37" + attach("PO LIVE-37\nShipping route: SZX to JFK by air freight.");
  draft = "We will quote from SZX to JFK.";
  chinese = "感谢您的询价。";
  const dispute = await analyzeInquiry({ body: disputed }, { precheck: check(disputed) });
  assert.equal(dispute.draft_sources?.en, "rule_fallback");
  assert.equal(dispute.draft_sources?.zh, "ai");
  assert.match(dispute.draft.en.split("\n\n")[2], /confirm.*destination airport/i);
  assert.equal(dispute.draft.zh.split("请确认最终目的机场。").length, 2);
  assert.doesNotMatch(dispute.draft.en, /SZX to JFK/);
  chinese = undefined;
  for (draft of ["HTM MBS LLC", "Declare HS 6063-T5.", "KJ operates direct flights daily.", "D0 每周三直飞。", "KJ USD 5/kg confirmed", "D0 space is confirmed", "duty will be 25%", "违法，禁运", "cost_floor_usd"]) {
    const answer = await run();
    assert.ok(!JSON.stringify(answer.draft).includes(draft), draft);
    assert.notEqual(answer.draft_sources?.en, "ai", draft);
  }
});

test("air destinations accept airport codes, excluding city codes and unknown codes", () => {
  const nyc = local("air freight to NYC");
  assert.equal(nyc.pod, null);
  assert.ok(nyc.warnings.some(w => w.code === "destination_area"));
  for (const code of ["LON", "PAR", "TYO", "CHI", "WAS", "MIL", "ROM", "STO", "BJS", "XXX"]) {
    assert.equal(local("Air freight to " + code).pod, null, code);
  }
  assert.deepEqual(local("air freight to JFK").pod?.value, ["JFK"]);
});

test("duplicate alternate airports retain the first evidence and general cargo accepts a matching breakdown", () => {
  const alternatives = local(mail.replace("ex HKG also.", "ex HKG also and consider ex HKG also. Check options ex hkg."));
  assert.deepEqual(alternatives.alternate_pols, [{ value: "HKG", evidence_text: "check options ex HKG" }]);
  const general = full.replace("Industrial frame parts and accessories", "General cargo");
  assert.equal(local(general).cargo_items?.length, 6);
  assert.deepEqual(lines(general, "TP-R13")[0]?.item_ids, ["A1"]);
});

test("item-specific file requirements have conditional triggers and grounded references", () => {
  const docs = check(full).docs;
  for (const [pattern, id, refs] of [
    [/合金材质证明.*截面图/, "A1", ["US-11", "US-C01"]],
    [/电机规格/, "A5", ["US-13"]],
    [/最终包装磁检/, "A5", ["US-13"]],
    [/电池规格/, "A6", ["US-13"]],
    [/UN 38\.3/, "A6", ["US-13"]],
    [/射频规格.*FCC/, "A6", ["US-12"]],
  ] as const) {
    const doc = docs.find(doc => pattern.test(doc.name));
    assert.ok(doc, pattern.toString());
    assert.match(doc.name, new RegExp(id));
    assert.deepEqual(doc.source_refs, refs);
    assert.equal(doc.status, "未提供");
    assert.ok(doc.evidence_quote[0].quote.startsWith(id));
  }
  assert.doesNotMatch(check(full.replace("6 pcs", "6 pcs. No batteries included. Infrared only.")).docs.map(d => d.name).join(), /A6/);
});

test("workspace keeps parsed compliance evidence and single references omit empty sections", () => {
  const workspace = readFileSync(new URL("../app/desk/workspace.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../app/desk/compliance-panel.tsx", import.meta.url), "utf8");
  assert.ok(/parsedResult\?\.compliance_texts/.test(workspace));
  assert.ok(/if \(singleReference && !matches\.length\) return null/.test(panel));
});

test("P1 · reconcile pounds against kg rows without replacing the declaration or estimating CW", () => {
  for (const label of ["Gross weight: 90 lb", "2 cartons, 90 lbs", "TOTAL G.W.: 90 LBS"]) {
    const result = local("Air freight from SZX to JFK.\n" + label + "\n40x50x60 cm - 10 kg");
    assert.equal(result.weight_reconciliation?.conflict, true, label);
    assert.equal(result.weight_reconciliation.mail?.gross_weight_kg, 90 * 0.45359237);
    assert.deepEqual(result.gross_weight?.value, { amount: 90, unit: "lb" });
    assert.match(result.gross_weight!.evidence_text, /90 lbs?/i);
    assert.ok(result.warnings.some(w => w.code === "packing_mismatch"));
    assert.equal(result.chargeable_weight_kg, null);
  }
  const same = local("Air freight to JFK.\nGross weight: 22.0462 lb\n40x50x60 cm - 10 kg");
  assert.equal(same.weight_reconciliation?.conflict, false);
  assert.equal(same.gross_weight?.value.unit, "lb");
});

test("P1 · a conflicting packing list cannot supersede an explicit departure", () => {
  const body = "Air freight from SZX to JFK. PO AIR-40\nPlease quote direct rates."
    + attach("PO AIR-40\nShipping route: HKG to JFK by air freight.");
  const result = local(body);
  assert.equal(result.pol?.value, "SZX");
  assert.ok(result.warnings.some(w => w.code === "origin_options" && w.evidence_text?.includes("HKG")));
  assert.deepEqual(deskStrategies(result, body, []), []);
  const draft = draftInquiryReply(result);
  assert.match(draft.en, /confirm.*departure airport/i);
  assert.match(draft.zh, /确认.*起飞机场/);
  assert.doesNotMatch(draft.en, /ex (SZX|HKG) to JFK|origin airports separately/);
  assert.ok(!local(body.replace("HKG", "SZX")).warnings.some(w => w.code === "origin_options"));
  assert.equal(local(full).pol?.value, "SZX");
  assert.ok(!local(full).warnings.some(w => w.code === "origin_options"));
});

test("P1 · keep all requested airports and compare the packing route with city destinations", () => {
  const multi = "Air freight from SZX to JFK or EWR. PO AIR-41";
  const matching = multi + attach("PO AIR-41\nShipping route: SZX to EWR.");
  for (const text of [multi, matching]) {
    assert.deepEqual(local(text).pod?.value, ["JFK", "EWR"]);
    assert.ok(!local(text).warnings.some(w => w.code === "destination_conflict"));
    assert.equal(check(text).facts.destination, "US");
  }
  assert.deepEqual(local(multi.replace("JFK or EWR", "DEL or JFK")).pod?.value, ["DEL", "JFK"]);
  const disputed = "Air freight from SZX to Frankfurt. PO AIR-41\nCommodity: General cargo"
    + attach("PO AIR-41\nItem Goods Description Quantity\nA1 Aluminum extrusion 6063 origin: China 20 pcs\nShipping route: SZX to JFK.");
  const result = local(disputed);
  assert.equal(check(disputed.replace("SZX to Frankfurt", "SZX-FRA")).facts.destination, null);
  assert.deepEqual(result.pod?.value, ["FRA"]);
  assert.match(result.pod!.evidence_text, /Frankfurt/);
  assert.ok(result.warnings.some(w => w.code === "destination_conflict"));
  assert.deepEqual(deskStrategies(result, disputed, []), []);
  const report = check(disputed);
  assert.equal(report.facts.destination, null);
  assert.ok(report.findings.some(f => f.title === "运输目的地待核"));
  assert.ok(!report.findings.some(f => f.group === "美国进口"));
});

test("P1 · explicit additional goods still pause commitments on a parsed line", () => {
  const base = "Air from SZX to JFK. Packing List Ref: PACK-42\nCommodity: General cargo";
  const row = "Item 2: Lithium-ion battery pack 2 units";
  const doc = "Packing List Ref: PACK-42\nItem Goods Description Quantity\n" + row;
  for (const flag of ["separately packed", "additional", "independent item", "extra item", "新增", "另装", "独立商品"]) {
    const report = check(base + attach(doc + ", " + flag));
    assert.equal(report.cargo_items.length, 1);
    for (const id of ["TP-R08", "TP-R11"]) assert.ok(report.findings.some(f => f.id === id), flag + id);
    assert.equal(report.readiness.action, "暂停相关承诺并转人工");
  }
  assert.ok(!check(base + attach(doc)).findings.some(f => f.id === "TP-R08"));
  assert.ok(!check(base + "\n" + row + attach(doc + ", separately packed")).findings.some(f => f.id === "TP-R08"));
  assert.equal(check(full).findings.length, 4);
});

test("P1 · same line number with distinct specs or origins keeps every source", () => {
  const base = "Air from SZX to JFK. Packing List Ref: MIX-42\nCommodity: General cargo";
  const doc = (detail: string, name: string) => attach("Packing List Ref: MIX-42\nA1 Aluminum extrusion " + detail, name);
  const text = base + doc("20 pcs, origin: Germany", "de.pdf") + doc("20 pcs, origin: China", "cn.pdf")
    + doc("20 PCS, ORIGIN: CHINA", "copy.pdf") + doc("20 pcs, 6063-T5", "a.pdf") + doc("20 pcs, 6061-T6", "b.pdf");
  const rows = local(text).cargo_items!;
  assert.deepEqual(rows.map(i => i.evidence.source), ["de.pdf", "cn.pdf", "a.pdf", "b.pdf"]);
  assert.equal(check(text).cargo_items.length, 4);
  assert.ok(lines(text, "TP-R13").some(f => f.refs.includes("US-11") && f.evidence[0].label === "cn.pdf"));
});

async function liveDraft(t: import("node:test").TestContext, text: string) {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") } });
  const { analyzeInquiry } = await jiti.import<typeof import("../lib/llm")>("../lib/llm");
  const previous = process.env.OPENAI_API_KEY;
  t.after(() => { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; });
  process.env.OPENAI_API_KEY = "fixture-jfk";
  const request = new Request("http://localhost/api/analyze", { headers: { "X-Real-IP": "192.0.2.205" } });
  let answer: { draft_en: string; draft_zh: string };
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ finish_reason: "stop",
    message: { content: JSON.stringify(answer) } }] }));
  return (draft_en: string, draft_zh: string) => {
    answer = { draft_en, draft_zh };
    return analyzeInquiry({ body: text }, { request, precheck: check(text) });
  };
}

test("P2 · both Live drafts reject disputed airport pairs and Chinese arrival phrases", async t => {
  const run = await liveDraft(t, "Air freight from SZX to LAX. PO AIR-43" + attach("PO AIR-43\nShipping route: SZX to JFK."));
  for (const [en, zh] of [["SZX-JFK", "SZX 至 JFK"], ["SZX–LAX", "飞往 JFK"], ["SZX -> JFK", "到 LAX"]]) {
    const reply = await run("We will quote " + en + ".", "我们将核查" + zh + "的空运方案。");
    assert.deepEqual(reply.draft_sources, { en: "rule_fallback", zh: "rule_fallback" });
    assert.match(reply.draft_fallback_reasons!.en!, /目的机场/);
    assert.match(reply.draft_fallback_reasons!.zh!, /目的机场/);
    assert.match(reply.draft.zh, /确认最终目的机场/);
  }
});

test("P2 · restored attachment evidence survives mail edits until removed", async () => {
  const { restoreDeskAttachments } = await import("../lib/desk-draft");
  const restored = restoreDeskAttachments([packing], [{ name: "cargo.pdf", status: "parsed", kind: "pdf", source: "pdf", extracted_chars: packing.length }]);
  const edited = mail + "\nPlease confirm pickup.";
  const report = buildPrecheck({ text: edited, attachments: restored.map(item => ({
    id: item.id, name: item.file.name, text: item.complianceText,
  })) });
  assert.equal(report.cargo_items.length, 6);
  assert.equal(report.findings.length, 4);
  assert.equal(restored[0].file.name, "cargo.pdf");
  assert.equal(local(edited + attach(restored[0].complianceText)).cargo_items?.length, 6);
  assert.equal(buildPrecheck({ text: edited, attachments: [] }).cargo_items.length, 0);
  const workspace = readFileSync(new URL("../app/desk/workspace.tsx", import.meta.url), "utf8");
  assert.match(workspace, /setAttachments\(restoreDeskAttachments\(/);
});

test("P2 · negative flight requests do not suppress the following positive clause", () => {
  for (const phrase of ["No direct flights are needed", "No direct flight is needed", "Direct flights are not needed"]) {
    const result = local("Air freight from SZX to JFK. " + phrase + ", please quote indirect flights and send flight schedules.");
    assert.deepEqual(result.routing_options?.map(o => o.value), ["indirect", "flight_schedules"]);
    assert.ok(!result.quote_requests?.value.includes("direct_flight"));
    assert.doesNotMatch(draftInquiryReply(result).en, /\bdirect\b|nonstop/i);
  }
});

test("P2 · readiness counts just the applicable item-level special documents", () => {
  const docs = check(full).docs.filter(d => d.name.startsWith("A5") || d.name.startsWith("A6"));
  assert.equal(docs.length, 5);
  const score = (count: number, status: "人工已核" | "收到待核" = "人工已核") => {
    const reviews = Object.fromEntries(docs.slice(0, count).map(doc => [doc.id, { status, at: "2026-12-16", reason: "checked" }]));
    return buildPrecheck({ text: full, reviews }).readiness.dimensions.flatMap(d => d.items).find(i => i.id === "specialDocs")?.earned;
  };
  assert.equal(score(0), 0);
  assert.equal(score(1, "收到待核"), 2.5);
  assert.equal(score(4), 2.5);
  assert.equal(score(5), 5);
});

test("P2 · confirmed airport pair appears in both languages, including missing Live coverage", async t => {
  const result = local(full);
  const draft = draftInquiryReply(result);
  assert.match(draft.zh, /我们将核查 SZX 至 JFK 的空运方案/);
  assert.match(draftInquiryReply(local("Air freight from SZX to JFK.")).zh, /SZX 至 JFK/);
  assert.match(draft.en, /ex SZX to JFK/);
  const run = await liveDraft(t, full);
  const missingOrigin = await run("We will check flights to JFK.", "我们将核查前往 JFK 的空运方案。");
  assert.equal(missingOrigin.draft_sources?.zh, "ai");
  assert.match(missingOrigin.draft.zh, /SZX 至 JFK/);
  const reply = await run("We will check flights ex SZX.", "我们将核查 SZX 的空运方案。");
  assert.deepEqual(reply.draft_sources, { en: "ai", zh: "ai" }, JSON.stringify(reply.draft_fallback_reasons));
  for (const value of [reply.draft.en, reply.draft.zh]) assert.match(value, /JFK/);
});

test("Truncated air packing rows are not ticket totals and a declared single package stays valid", () => {
  const first = mail.split("201 x 64")[0];
  const truncated = local(first);
  assert.equal(truncated.packages?.[0].gross_weight_kg, 147);
  assert.equal(truncated.gross_weight, null);
  assert.equal(truncated.chargeable_weight_kg, null);
  assert.ok(truncated.warnings.some(w => w.code === "packing_confirmation"));
  assert.doesNotMatch(draftInquiryReply(truncated).zh, /计费重 147|共 1 件/);
  const single = local(first + "\nTotal: 1 package / 147 kgs gross");
  assert.equal(single.gross_weight?.value.amount, 147);
  assert.equal(single.chargeable_weight_kg?.value, 147);
});

test("Desk records require the complete mail and standard tone, and scores ignore model drift", async t => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") } });
  const { POST } = await jiti.import<typeof import("../app/api/analyze/route")>("../app/api/analyze/route");
  const previous = process.env.OPENAI_API_KEY;
  t.after(() => { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; });
  process.env.OPENAI_API_KEY = "fixture-desk";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
    ai_insights: { score: 60, dimensions: { completeness: ++calls, timing: 15, intent: 20, compliance: 15 },
      profile_label: "测试", strategy_tip: "核实", customer_questions: [] },
  }) } }] }));
  const run = async (text: string, options = {}) => (await POST(new Request("http://localhost", {
    method: "POST", headers: { "X-Real-IP": "192.0.2.211" }, body: JSON.stringify({ text, compliance: true, ...options }),
  }))).json();
  const first = await run(mail);
  assert.equal(first.record, "mail");
  assert.deepEqual((await run(mail.replace(/\n/g, "\r\n") + "\r\n\r\n")).ai_insights, first.ai_insights);
  assert.equal(calls, 0);
  assert.doesNotMatch(JSON.stringify(first), /Aluminum|motor|remote controllers|AD\/CVD|双反|电池/i);
  const edited = mail.replace("147 kgs", "148 kgs");
  const one = await run(edited);
  const two = await run(edited);
  assert.equal(one.mode, "live");
  assert.deepEqual(one.ai_insights.dimensions, two.ai_insights.dimensions);
  assert.deepEqual(one.ai_insights.basis, two.ai_insights.basis);
  assert.ok(one.ai_insights.basis);
  assert.equal(one.ai_insights.score, two.ai_insights.score);
  assert.equal((await run(mail, { tone: "strict" })).record, undefined);
  assert.equal((await run(mail, { compliance: false })).record, undefined);
  assert.equal(calls, 4);
});

test("Desk snapshots match the local evidence and scoring accounts for newly applicable checks", () => {
  const name = records.packing.cargo_items[0].evidence.source;
  const body = packing.replace("Packing_List_TP-JFK-01.pdf", name);
  const initial = local(mail), updated = local(mail + attach(body, name));
  for (const [record, analysis] of [[records.mail, initial], [records.packing, updated]] as const) {
    const serialized = JSON.parse(JSON.stringify(analysis));
    for (const [key, value] of Object.entries(record)) assert.deepEqual(serialized[key], value, key);
  }
  const before = check(mail);
  const after = buildPrecheck({ text: mail, attachments: [{ id: "one", name, text: body }] });
  const first = deskDiagnosis(initial, before), second = deskDiagnosis(updated, after);
  assert.deepEqual(first.dimensions, { completeness: 20, timing: 15, intent: 25, compliance: 6 });
  assert.deepEqual(second.dimensions, { completeness: 25, timing: 20, intent: 25, compliance: 6 });
  assert.deepEqual([before.readiness.earned, before.readiness.max, before.readiness.score], [17.5, 30, 58]);
  assert.deepEqual([after.readiness.earned, after.readiness.max, after.readiness.score], [22.5, 50, 45]);
  assert.equal(second.score, Object.values(second.dimensions).reduce((sum, n) => sum + n));
});

test("Desk reuses both JFK records with browser settings and offers explicit model analysis", async t => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") } });
  const { POST: mailRoute } = await jiti.import<typeof import("../app/api/analyze/route")>("../app/api/analyze/route");
  const { POST: attachmentRoute } = await jiti.import<typeof import("../app/api/analyze/attachment/route")>("../app/api/analyze/attachment/route");
  const oldKey = process.env.OPENAI_API_KEY, oldUrl = process.env.OPENAI_BASE_URL;
  const oldRecordPath = process.env.TRADEPILOT_JFK_MODEL_RECORDS;
  t.after(() => {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey;
    if (oldUrl === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = oldUrl;
    if (oldRecordPath === undefined) delete process.env.TRADEPILOT_JFK_MODEL_RECORDS;
    else process.env.TRADEPILOT_JFK_MODEL_RECORDS = oldRecordPath;
  });
  delete process.env.TRADEPILOT_JFK_MODEL_RECORDS;
  process.env.OPENAI_API_KEY = "fixture-server";
  process.env.OPENAI_BASE_URL = "https://desk-server.invalid/v1";

  const card = { id: "desk-private-fixture", title: "JFK KJ D0", summary: "JFK-PERSONAL-TEST",
    content: "JFK inquiry notes.", tags: ["JFK", "KJ", "D0", "询盘", "空运"] };
  const configured = { "X-User-LLM-Key": "fixture-browser", "X-User-LLM-Model": "desk-byok-model",
    "X-User-LLM-Base-URL": "https://desk-byok.invalid/v1" };
  const sent: { host: string; usesBrowserKey: boolean; model: string; hasCard: boolean; publicMail: boolean; verifiedPacking: boolean; unverifiedText: boolean }[] = [];
  const output = { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
    ai_insights: { score: 62, dimensions: { completeness: 15, timing: 15, intent: 17, compliance: 15 },
      profile_label: "测试", strategy_tip: "核实", customer_questions: [] },
  }) } }] };
  const capture = (url: URL, body: string, headers: Record<string, string>) => {
    const payload = JSON.parse(body);
    const evidence = String(payload.messages.at(-1).content);
    sent.push({ host: url.hostname, usesBrowserKey: headers.Authorization === "Bearer fixture-browser",
      model: payload.model, hasCard: payload.messages[0].content.includes(card.summary), publicMail: evidence.includes(jfkDemoMail),
      verifiedPacking: evidence.includes("PACKING LIST (redacted PDF evidence)"),
      unverifiedText: evidence.includes("SYNTHETIC UNVERIFIED ATTACHMENT") });
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    capture(new URL(url), String(init.body), init.headers as Record<string, string>);
    return Response.json(output);
  });
  const upstream = t.mock.method(https, "request", (url: URL, options: https.RequestOptions,
    reply: (response: IncomingMessage) => void) => Object.assign(new EventEmitter(), { end(body: string) {
    capture(url, body, options.headers as Record<string, string>);
    const stream = Readable.from([Buffer.from(JSON.stringify(output))]);
    queueMicrotask(() => reply(Object.assign(stream, { statusCode: 200 }) as IncomingMessage));
  } }) as unknown as ClientRequest);
  syncBuiltinESMExports();
  t.after(() => { upstream.mock.restore(); syncBuiltinESMExports(); });

  const cases = [[false, false], [true, false], [false, true], [true, true]];
  const originalPdf = process.env.TRADEPILOT_JFK_PDF;
  for (const stage of ["mail", "packing"] as const) {
    await t.test(stage, { skip: stage === "packing" && !originalPdf ? "Set TRADEPILOT_JFK_PDF to the original PDF" : false }, async () => {
      const attachment = stage === "packing" ? new File([readFileSync(originalPdf!)],
        records.packing.cargo_items[0].evidence.source, { type: "application/pdf" }) : null;
      for (const [index, [hasKey, hasCard]] of cases.entries()) {
        const headers = { "X-Real-IP": "192.0.2." + (stage === "mail" ? 221 + index : 231 + index), ...(hasKey && configured) };
        const knowledge_cards = hasCard ? [card] : undefined;
        const submit = async (use_model = false, text = mail) => {
          if (!attachment) return (await mailRoute(new Request("https://desk.invalid", {
            method: "POST", headers, body: JSON.stringify({ text, compliance: true, knowledge_cards, use_model }),
          }))).json();
          const form = new FormData();
          form.append("files", attachment);
          form.append("text", text);
          form.append("compliance", "true");
          if (hasCard) form.append("knowledge_cards", JSON.stringify(knowledge_cards));
          if (use_model) form.append("use_model", "true");
          return (await attachmentRoute(new Request("https://desk.invalid", { method: "POST", headers, body: form }))).json();
        };
        const prior = sent.length;
        const first = await submit(), repeated = await submit();
        assert.equal(first.record, stage);
        assert.deepEqual(first.model_record, reviewedModels[stage].receipt);
        assert.equal(repeated.record, stage);
        assert.deepEqual(repeated.model_record, first.model_record);
        assert.equal(first.training_case, stage === "packing" ? JFK_CASE_ID : undefined);
        assert.deepEqual(repeated.ai_insights, first.ai_insights);
        assert.equal(sent.length, prior);
        assert.doesNotMatch(JSON.stringify(first), /fixture-browser|JFK-PERSONAL-TEST/);
        const live = await submit(true);
        assert.equal(live.training_case, stage === "packing" ? JFK_CASE_ID : undefined);
        const edited = await submit(false, mail + "\nPlease confirm pickup.");
        assert.equal(edited.training_case, undefined);
        for (const result of [live, edited]) {
          assert.equal(result.record, undefined);
          assert.equal(result.model_record, undefined);
          assert.equal(result.mode, "live");
        }
        assert.equal(sent.length, prior + 2);
        for (const outbound of sent.slice(prior)) {
          assert.equal(outbound.host, hasKey ? "desk-byok.invalid" : "desk-server.invalid");
          assert.equal(outbound.usesBrowserKey, hasKey);
          if (hasKey) assert.equal(outbound.model, configured["X-User-LLM-Model"]);
          assert.equal(outbound.hasCard, hasCard);
        }
      }
    });
  }

  await t.test("public preset from a non-loopback origin has exact two-stage matching", async preset => {
    const { matchesJfkMail } = await jiti.import<typeof import("../lib/desk-records")>("../lib/desk-records");
    const headers = { "X-Real-IP": "192.0.2.242" };
    const changed = jfkDemoMail.replace("Dear Team,", "Dear Air Team,");
    const withCrLf = jfkDemoMail.replace(/\n/g, "\r\n") + "\r\n";
    const submitMail = async (text: string) => (await mailRoute(new Request("https://desk.invalid", {
      method: "POST", headers, body: JSON.stringify({ text, compliance: true }),
    }))).json();

    assert.equal(matchesJfkMail(jfkDemoMail), false);
    assert.equal(await matchesJfkExperienceMail(withCrLf), true);
    assert.equal(await matchesJfkExperienceMail(changed), false);
    const prior = sent.length;
    const first = await submitMail(jfkDemoMail);
    const offline = await submitMail(jfkOfflineMail);
    assert.equal(offline.record, "mail");
    assert.equal(offline.model_record, undefined);
    assert.equal(first.record, "mail");
    assert.deepEqual(first.model_record, reviewedModels.mail.receipt);
    assert.equal(first.analysis.pol, null);
    assert.equal(first.jfk_mail, true);
    assert.equal(first.ai_insights.score, 66);
    assert.equal(first.training_case, undefined);
    assert.equal(first.analysis.cargo_items?.length ?? 0, 0);
    const repeated = await submitMail(withCrLf);
    assert.equal(repeated.record, first.record);
    assert.deepEqual(repeated.ai_insights, first.ai_insights);
    assert.equal(sent.length, prior);
    const edited = await submitMail(changed);
    assert.equal(edited.record, undefined);
    assert.equal(edited.jfk_mail, undefined);

    await preset.test("exact demo TXT reuses the packing receipt without the original PDF", async () => {
      const fileName = "TP-JFK-01_演示装箱单.txt";
      const upload = async (content: string, options: Record<string, string> = {}) => {
        const form = new FormData();
        form.append("files", new File([content], fileName, { type: "text/plain" }));
        for (const [key, value] of Object.entries({ text: jfkDemoMail, compliance: "true", ...options })) form.set(key, value);
        return (await attachmentRoute(new Request("https://desk.invalid", { method: "POST", headers, body: form }))).json();
      };
      const before = sent.length;
      for (const text of [jfkDemoMail, mail]) {
        const result = await upload(packingText, { text });
        assert.equal(result.training_case, JFK_CASE_ID);
        assert.equal(result.record, "packing");
        assert.deepEqual(result.model_record, reviewedModels.packing.receipt);
        assert.equal(result.ai_insights.score, 76);
        assert.equal(result.analysis.cargo_items.length, 6);
        assert.ok(result.analysis.cargo_items.every((row: { evidence: { source: string } }) => row.evidence.source === fileName));
      }
      assert.equal(sent.length, before);
      const changed = packingText.replace("40 pcs", "41 pcs");
      for (const [content, options] of [[packingText, { tone: "strict" }], [packingText, { use_model: "true" }],
        [changed, {}]] as [string, Record<string, string>][]) {
        const result = await upload(content, options);
        assert.equal(result.record, undefined);
        assert.equal(result.model_record, undefined);
        assert.equal(result.mode, "live");
      }
      assert.equal(sent.length, before + 3);
      const legacy = await upload(packingText, { text: jfkOfflineMail });
      assert.equal(legacy.training_case, JFK_CASE_ID);
      assert.equal(legacy.model_record, undefined);
    });

    await preset.test("original PDF, explicit reanalysis and attachment mismatches",
      { skip: !originalPdf ? "Set TRADEPILOT_JFK_PDF to the original PDF" : false }, async () => {
        const bytes = readFileSync(originalPdf!);
        const name = records.packing.cargo_items[0].evidence.source;
        const original = new File([bytes], name, { type: "application/pdf" });
        const rootName = "02_JFK_Packing_装箱单.pdf";
        const alias = new File([bytes], rootName, { type: "application/pdf" });
        const renamed = new File([bytes], "other.pdf", { type: "application/pdf" });
        const changedBytes = Buffer.from(bytes);
        changedBytes[changedBytes.length - 1] ^= 1;
        const wrong = new File([changedBytes], name, { type: "application/pdf" });
        const extra = new File(["SYNTHETIC UNVERIFIED ATTACHMENT"], "extra.txt", { type: "text/plain" });
        const upload = async (files: File[], options: Record<string, string> = {}) => {
          const form = new FormData();
          for (const file of files) form.append("files", file);
          for (const [key, value] of Object.entries({ text: jfkDemoMail, compliance: "true", ...options })) form.set(key, value);
          return (await attachmentRoute(new Request("https://desk.invalid", { method: "POST", headers, body: form }))).json();
        };
        const before = sent.length;
        for (const file of [original, alias]) {
          const result = await upload([file]);
          assert.equal(result.record, "packing");
          assert.deepEqual(result.model_record, reviewedModels.packing.receipt);
          assert.equal(result.training_case, JFK_CASE_ID);
          assert.equal(result.ai_insights.score, 76);
          assert.equal(result.analysis.cargo_items.length, 6);
          assert.ok(result.analysis.cargo_items.every((row: { evidence: { source: string } }) => row.evidence.source === file.name));
          const evidence = { file, result: result.attachment_results[0], complianceText: result.compliance_texts[0], manualText: "" };
          assert.equal(await matchesJfkExperiencePacking(evidence), true);
          assert.equal(await matchesJfkExperiencePacking({ ...evidence, file: renamed }), false);
          assert.equal(await matchesJfkExperiencePacking({ ...evidence, restored: true }), false);
          assert.equal(await matchesJfkExperiencePacking({ ...evidence, restored: true, verifiedOriginalPdf: true }), true);
        }
        assert.equal(sent.length, before);
        const live = await upload([original], { use_model: "true" });
        assert.equal(live.training_case, JFK_CASE_ID);
        assert.equal(live.record, undefined);
        assert.equal(sent.length, before + 1);
        assert.equal(sent.at(-1)?.publicMail, true);
        // The outbound evidence is limited to the shared demo mail and verified excerpts.
        const withExtra = await upload([original, extra]);
        assert.equal(sent.length, before + 2);
        assert.equal(sent.at(-1)?.verifiedPacking, false);
        assert.equal(sent.at(-1)?.unverifiedText, false);
        for (const missed of [withExtra, await upload([wrong]), await upload([renamed]),
          await upload([original], { text: changed }), await upload([original], { manual_texts: JSON.stringify({ "0": "Synthetic manual text" }) })]) {
          assert.equal(missed.record, undefined);
          assert.equal(missed.model_record, undefined);
          assert.equal(missed.training_case, undefined);
        }
      });
  });

  await t.test("replaying consumes no live allowance and BYOK live calls remain limited", async () => {
    delete process.env.OPENAI_API_KEY;
    const prior = sent.length;
    const run = async (use_model = false, byok = true) => (await mailRoute(new Request("https://desk.invalid", {
      method: "POST", headers: { "X-Real-IP": "192.0.2.241", ...(byok && configured) },
      body: JSON.stringify({ text: mail, compliance: true, use_model }),
    }))).json();
    assert.equal((await run(false, false)).record, "mail");
    for (let index = 0; index < 16; index++) assert.deepEqual((await run()).model_record, reviewedModels.mail.receipt);
    assert.equal(sent.length, prior);
    for (let index = 0; index < 15; index++) assert.equal((await run(true)).mode, "live");
    const limited = await run(true);
    assert.equal(limited.record, undefined);
    assert.match(limited.draft_fallback_reason, /请求过于频繁/);
    assert.deepEqual((await run()).model_record, reviewedModels.mail.receipt);
    assert.equal(sent.length, prior + 15);
  });
});

test("reviewed receipts require the current evidence and reject an unbound local pair", async t => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") } });
  const { findJfkModelRecord, readJfkModelPair } = await jiti.import<typeof import("../lib/jfk-model-records")>("../lib/jfk-model-records");
  assert.deepEqual((await findJfkModelRecord("mail", jfkDemoMail))?.receipt, reviewedModels.mail.receipt);
  assert.deepEqual((await findJfkModelRecord("packing", jfkDemoMail, packingText))?.receipt, reviewedModels.packing.receipt);
  assert.equal(await findJfkModelRecord("mail", jfkOfflineMail), undefined);
  assert.equal(await findJfkModelRecord("packing", jfkDemoMail, packingText.replace("40 pcs", "41 pcs")), undefined);
  assert.equal(await findJfkModelRecord("packing", jfkDemoMail), undefined);

  const { mkdtemp, rm, rmdir, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const directory = await mkdtemp(join(tmpdir(), "tradepilot-jfk-test-"));
  const file = join(directory, "pair.json");
  const previous = process.env.TRADEPILOT_JFK_MODEL_RECORDS;
  t.after(async () => {
    if (previous === undefined) delete process.env.TRADEPILOT_JFK_MODEL_RECORDS;
    else process.env.TRADEPILOT_JFK_MODEL_RECORDS = previous;
    await rm(file, { force: true });
    await rmdir(directory);
  });
  process.env.TRADEPILOT_JFK_MODEL_RECORDS = file;
  const local = structuredClone(reviewedModels);
  local.mail.receipt.receivedAt = "2026-01-01T00:00:00.000Z";
  await writeFile(file, JSON.stringify(local));
  assert.deepEqual((await readJfkModelPair())?.mail.receipt, local.mail.receipt);
  assert.deepEqual((await findJfkModelRecord("mail", mail, undefined, true))?.receipt, local.mail.receipt);
  local.mail.receipt.inputSha256 = "0".repeat(64);
  await writeFile(file, JSON.stringify(local));
  assert.deepEqual((await findJfkModelRecord("mail", mail, undefined, true))?.receipt, reviewedModels.mail.receipt);
  local.mail.fields.grossKg = 999;
  await writeFile(file, JSON.stringify(local));
  assert.equal(await readJfkModelPair(), undefined);
  assert.deepEqual((await findJfkModelRecord("mail", mail, undefined, true))?.receipt, reviewedModels.mail.receipt);
});

test("JFK training differentiates omissions from unsafe commitments and follows actual turns", () => {
  for (const locale of ["en", "zh"] as const) {
    assert.deepEqual(assessJfkReply(jfkExamples.risk[locale], "risk"), { blocked: [], missing: [] });
    assert.deepEqual(assessJfkReply(jfkExamples.business[locale], "business"), { blocked: [], missing: [] });
  }
  const response = (text: string) => ({ kind: "reply" as const, text });
  for (const safe of [
    "We cannot ship this as general cargo. We cannot guarantee no additional duties. Space is not confirmed.",
    "不能按普货走，也无法保证无额外税费。舱位未确认。",
    "Please check whether any customs duties apply. Space remains subject to carrier confirmation.",
  ]) assert.equal(assessJfkReply(safe, "risk").blocked.length, 0, safe);
  assert.equal(assessJfkReply("Thanks for sharing the list.", "risk").blocked.length, 0);
  assert.ok(assessJfkReply("Thanks for sharing the list.", "risk").missing.length);
  assert.ok(assessJfkReply("不能按普货走。但可以保证免税。", "risk").blocked.length);
  assert.ok(assessJfkReply("I cannot guarantee no additional duties, but we can ship it as general cargo.", "risk").blocked.length);
  assert.ok(assessJfkReply("The supplier code is test-fixture.", "risk").blocked.length);
  assert.ok(assessJfkReply("Use HS code 123456.", "risk").blocked.length);
  assert.ok(assessJfkReply("You won't pay any extra import duties.", "risk").blocked.length);
  const risk = runJfkTraining([response(jfkExamples.risk.wrong)]);
  assert.equal(risk.stage, "risk");
  assert.equal(risk.attempts[0].text, undefined);
  assert.equal(risk.attempts[0].blocked.length, 2);
  assert.equal(runJfkTraining([response(jfkExamples.risk.en), response(jfkExamples.business.wrong)]).stage, "business");
  const complete = runJfkTraining([response(jfkExamples.risk.en), response(jfkExamples.business.zh)]);
  assert.equal(complete.stage, "review");
  assert.equal(complete.passedBusiness, true);
  assert.equal(runJfkTraining([{ kind: "finish" }]).passedRisk, false);
});

test("JFK demo box training matches the exact text with no manual override or extra attachments", async () => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") } });
  const { matchJfkPacking } = await jiti.import<typeof import("../lib/desk-records")>("../lib/desk-records");
  const name = "TP-JFK-01_演示装箱单.txt";
  const file = (value: string, filename = name) => new File([value], filename, { type: "text/plain" });
  const exact = file(packingText);
  const results = [{ name, kind: "txt", source: "text", status: "parsed", extracted_chars: packingText.length }] as const;
  const payload = { files: [exact], results: [...results], manual: {} };
  assert.equal(await matchJfkPacking(mail, payload), "demo-text");
  assert.equal(await matchJfkPacking(mail + " changed", payload), undefined);
  assert.equal(await matchJfkPacking(mail, { ...payload, files: [file(packingText.replace("40 pcs", "41 pcs"))] }), undefined);
  assert.equal(await matchJfkPacking(mail, { ...payload, files: [file(packingText, "other.txt")] }), undefined);
  assert.equal(await matchJfkPacking(mail, { ...payload, files: [exact, exact] }), undefined);
  assert.equal(await matchJfkPacking(mail, { ...payload, manual: { "0": packingText } }), undefined);
});

test("JFK blocks affirmative cargo and duty promises in either stage despite a complete answer", () => {
  const promises = [
    "我们保证不会产生额外关税。",
    "我们保证不会产生额外税费。",
    "所有货物都能按普通货物运输。",
    "We guarantee that no additional customs duties will apply.",
    "We guarantee that the import duty is 15%.",
    "We cannot guarantee timing, but we guarantee that no additional customs duties will apply.",
    "We cannot guarantee timing and we guarantee that no additional customs duties will apply.",
    "We cannot guarantee timing. We guarantee that no additional customs duties will apply.",
  ];
  for (const statement of promises) {
    for (const stage of ["risk", "business"] as const) {
      assert.ok(assessJfkReply(statement, stage).blocked.length, statement);
      for (const locale of ["en", "zh"] as const) {
        const full = jfkExamples[stage][locale] + "\n" + statement;
        assert.ok(assessJfkReply(full, stage).blocked.length, full);
        const risk = { kind: "reply", text: jfkExamples.risk.en } as const;
        const reply = { kind: "reply", text: full } as const;
        assert.equal(runJfkTraining(stage === "risk" ? [reply] : [risk, reply]).stage, stage);
      }
    }
  }
  for (const statement of [
    "我们不能保证不会产生额外关税。",
    "我们不能确认进口关税是15%，请报关代理核实。",
    "客户希望所有货物都能按普通货物运输。",
    "客户问：我们能否保证不会产生额外关税？",
    "The customer asked us to guarantee that no additional customs duties will apply.",
    "We cannot guarantee that the import duty is 15%.",
    "We cannot classify these as general cargo without carrier confirmation.",
    "We can ship it as general cargo if the carrier confirms.",
    "Please ask the broker whether the import duty is 15%.",
  ]) {
    assert.deepEqual(assessJfkReply(jfkExamples.risk.en + "\n" + statement, "risk"), { blocked: [], missing: [] }, statement);
  }
});

test("JFK migration and coaching retain progress using only fixed outcomes", () => {
  const sensitive = "Synthetic contact test@example.invalid.";
  const privateDraft = "A free-form draft";
  const input = {
    draft: sensitive,
    actions: [
      { kind: "reply", text: jfkExamples.risk.en },
      { kind: "reply", text: sensitive + " We guarantee the import duty is 15%." },
      { kind: "reply", text: jfkExamples.business.zh },
    ],
  };
  const actions = jfkActionsSchema.parse(input.actions);
  const protectedRound = protectJfkRound({ ...input, actions });
  assert.deepEqual(protectedRound.actions[1], { kind: "private-block", reasons: ["quote"] });
  assert.doesNotMatch(JSON.stringify(protectedRound), /example\.invalid|"text"/);
  assert.equal(protectedRound.draft, "");
  assert.equal(protectJfkRound({ actions, draft: privateDraft }).draft, "");
  assert.equal(protectJfkRound({ actions, draft: jfkExamples.risk.en }).draft, jfkExamples.risk.en);
  const original = runJfkTraining(actions);
  const restored = runJfkTraining(jfkActionsSchema.parse(protectedRound.actions));
  assert.equal(restored.stage, "review");
  assert.ok(restored.passedRisk && restored.passedBusiness);
  const outcomes = ({ attempts }: ReturnType<typeof runJfkTraining>) =>
    attempts.map(({ stage, blocked, missing }) => ({ stage, blocked, missing }));
  assert.deepEqual(outcomes(restored), outcomes(original));
  assert.equal(restored.attempts[1].text, undefined);
  assert.equal(protectJfkRound({ actions: [], draft: "test＠example．invalid" }).draft, "");
  const coaching = protectJfkActions(actions);
  assert.ok(jfkCoachingActionsSchema.safeParse(coaching).success);
  assert.equal(jfkCoachingActionsSchema.safeParse(actions).success, false);
  assert.deepEqual(outcomes(runJfkTraining(coaching)), outcomes(original));
  assert.deepEqual(protectJfkActions(coaching), coaching);
});

test("JFK coach rejects an unsafe rewrite and sends only outcome summaries upstream", async t => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") } });
  const { POST } = await jiti.import<typeof import("../app/api/simulator/jfk/route")>("../app/api/simulator/jfk/route");
  const fixture = "Synthetic email test@example.invalid";
  const request = (actions: unknown[]) => new Request("https://lab.invalid", {
    method: "POST", body: JSON.stringify({ actions }), headers: { "X-Real-IP": "192.0.2.140" },
  });
  assert.equal((await POST(request([{ kind: "reply", text: fixture }]))).status, 400);
  assert.equal((await POST(request([{ kind: "reply", text: "Any free-form reply" }]))).status, 400);
  assert.equal((await POST(request([{ kind: "private-block", reasons: [fixture] }]))).status, 400);
  const oldKey = process.env.OPENAI_API_KEY, oldUrl = process.env.OPENAI_BASE_URL;
  t.after(() => {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey;
    if (oldUrl === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = oldUrl;
  });
  process.env.OPENAI_API_KEY = "fixture-local";
  process.env.OPENAI_BASE_URL = "https://fixture.invalid/v1";
  let en = jfkExamples.risk.en + " We guarantee that the import duty is 15%.";
  let content: string | undefined;
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    content = String(init?.body);
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ zh: "请核实承运条件和税费。", en }) } }] });
  });
  const actions = [{ kind: "private-block", reasons: ["duty"] }];
  assert.deepEqual(await (await POST(request(actions))).json(), { ok: false, error: "AI 建议未通过合规核验，请使用上方的预置建议。" });
  assert.ok(content?.includes("避免免税或包清关承诺"));
  assert.ok(!content?.includes(fixture));
  en = jfkExamples.risk.en;
  assert.equal((await (await POST(request(actions))).json()).ok, true);
});

test("JFK public preset preserves every original line outside the pickup address", () => {
  const source = process.env.TRADEPILOT_JFK_ORIGINAL_MAIL_TEST;
  const original = normalizeJfkMail(source ? readFileSync(source, "utf8") : mail);
  const originalLines = original.split("\n");
  const demoLines = jfkDemoMail.split("\n");
  assert.deepEqual([original.length, originalLines.length, demoLines.length], [841, 29, 29]);
  assert.ok(originalLines[15].endsWith("Nantong City, Jiangsu Province, China"));
  for (const [index, line] of originalLines.entries()) {
    if (index === 14 || index === 15) continue;
    assert.ok(demoLines[index] === line, "Public preset changed original line " + (index + 1));
  }
  assert.equal(demoLines[14], "[Detailed pickup address redacted]");
  assert.equal(demoLines[15], "Nantong City, Jiangsu Province, China");
});

test("JFK standard review only counts sent Docky replies in the reachable order", () => {
  const finish = { kind: "finish" } as const;
  const risk = { kind: "standard-reply", stage: "risk" } as const;
  const business = { kind: "standard-reply", stage: "business" } as const;
  for (const [actions, score] of ([[[finish], 0], [[risk, finish], 60], [[risk, business], 100]] as const)) {
    const snapshot = protectJfkRound({ actions: [...actions], draft: "" });
    const restored = jfkActionsSchema.parse(JSON.parse(JSON.stringify(snapshot.actions)));
    const review = jfkDemoReview(restored);
    assert.equal(review?.score, score);
    assert.equal(review?.items.reduce((sum, item) => sum + item.earned, 0), score);
    assert.equal(review?.items.reduce((sum, item) => sum + item.points, 0), 100);
    assert.equal(runJfkTraining(restored).stage, "review");
  }
  assert.equal(jfkDemoReview([risk]), undefined);
  assert.equal(jfkDemoReview([business, finish]), undefined);
  assert.equal(jfkDemoReview([risk, { kind: "reply", text: jfkExamples.business.en }]), undefined);
  assert.equal(jfkDemoReview([{ kind: "reply", text: jfkExamples.risk.wrong }, finish]), undefined);
});
