import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createJiti } from "jiti";
import { analyzeLocally } from "../lib/rules/inquiry-check";
import { buildPrecheck, findingFingerprint, adoptPrecheck } from "../lib/rules/compliance-precheck";
import { draftInquiryReply } from "../lib/rules/inquiry-reply";
import { orderNumber, suggestLocalHs6 } from "../lib/rules/hs-commodity";
import { InquiryAnalysisSchema } from "../shared/schema";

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
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
    draft_en: draft, draft_zh: draft, cargo_items: demo.analysis.cargo_items!.map(({ line_id, raw_name, category, subcategory, quantity, unit }, i) =>
      ({ line_id, raw_name, category, subcategory, quantity: i === 1 ? 500 : quantity, unit: i === 2 ? "pairs" : unit })),
  }) } }] }));
  const live = await run();
  assert.equal(live.mode, "live");
  assert.deepEqual(live.draft_sources, { en: "ai", zh: "ai" });
  assert.deepEqual(live.analysis.cargo_items?.slice(0, 3).map(item => item.classification_source), ["ai", "local", "local"]);
  for (draft of ["HTM MBS LLC", "KJ operates direct flights daily.", "D0 每周三直飞。", "KJ USD 5/kg confirmed", "D0 space is confirmed", "duty will be 25%", "违法，禁运", "cost_floor_usd"]) {
    const answer = await run();
    assert.ok(!JSON.stringify(answer.draft).includes(draft), draft);
    assert.notEqual(answer.draft_sources?.en, "ai", draft);
  }
});
