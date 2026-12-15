import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { createJiti } from "jiti";
import { createRequire } from "node:module";
import { InquiryAnalysisSchema, SourcingRequestSchema } from "../shared/schema";
import { analyzeLocally, completeInquiry } from "../lib/rules/inquiry-check";
import { assessCommodityClarity, extractHsCodes, findDraftHsMentions, suggestLocalHs6 } from "../lib/rules/hs-commodity";
import { adoptPrecheck, buildPrecheck } from "../lib/rules/compliance-precheck";
import { draftInquiryReply } from "../lib/rules/inquiry-reply";
import { deskStrategies } from "../lib/desk-business";

const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true, alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
});
const { POST: analyze } = await jiti.import<typeof import("../app/api/analyze/route")>("../app/api/analyze/route");
const { POST: upload } = await jiti.import<typeof import("../app/api/analyze/attachment/route")>("../app/api/analyze/attachment/route");
const mail = "PO TP-1213. Please quote DDP to Ontario, CA 91761, USA via Los Angeles. POL: Yantian. Commodity: Furniture parts. 2 x 40HQ.";
const packing = "PACKING LIST / PO TP-1213. Flat-packed kitchen cabinet sets for permanent wall installation. MDF panels and solid oak doors.";
const attached = (body: string) => mail + "\n--- Attachment: 02_PL.txt ---\n" + body;
const local = (body: string) => InquiryAnalysisSchema.parse(analyzeLocally({ body }));
const post = (text: string, client = "192.0.2.1", compliance?: boolean) => analyze(new Request("https://tradepilot.test/api/analyze", {
  method: "POST", headers: { "x-real-ip": client }, body: JSON.stringify({ text, compliance }),
})).then(response => response.json());

test("HS labels, separators and multiple originals retain exact evidence and distinct six-digit prefixes", () => {
  const source = "HS 8517.62, 9403 40 9060; HS Code: 8517.62.00 / 9403400000. HS6 850760, HTS 8507.20; HTSUS 9403.40.9060.\n"
    + "Tariff 010121; Commodity code 96170000; 税号：851762 海关编码 8517 62 00 商品编码9403400000. PO 111111, 123456 kg.";
  const codes = extractHsCodes(source);
  assert.equal(codes.length, 12);
  for (const code of codes) {
    assert.ok(source.includes(code.evidence_text));
    assert.equal(code.digits, code.raw.replace(/\D/g, ""));
    assert.equal(code.hs6, code.digits.slice(0, 6));
  }
  assert.deepEqual(local(source).hs6_candidates?.value, ["851762", "940340", "850760", "850720", "010121", "961700"]);
});

test("quantity and tariff labels stay out of adjacent fields", () => {
  const analysis = local("Commodity: Kitchen cabinets made of MDF. HTSUS 9403.40.9060.");
  assert.equal(analysis.commodity?.value, "Kitchen cabinets made of MDF");
  assert.equal(extractHsCodes("HS 851762 50 cartons")[0].digits, "851762");
  assert.equal(extractHsCodes("HS 8517 62 50 cartons")[0].digits, "851762");
});

test("explicit chapter 19 and 20 codes take precedence over calendar-shaped numbers", () => {
  for (const [text, digits] of [
    ["HS 2009.12.25", "20091225"], ["HTSUS 2009.12.25", "20091225"], ["HS 20091225", "20091225"],
    ["HS 1901.10.11", "19011011"], ["税号 1905.12.01", "19051201"],
  ]) {
    const result = local(text);
    assert.equal(result.hs_assessment?.source, "explicit", text);
    assert.equal(result.hs_assessment?.codes[0].digits, digits);
    assert.deepEqual(result.hs6_candidates?.value, [digits.slice(0, 6)]);
    assert.deepEqual(findDraftHsMentions(text), [digits]);
  }
  for (const text of ["HS code is 2026-12-15", "HS code is 2026", "HS 1998", "HS 2026年",
    "Under heading, ETD 2026.12.15", "Under heading, ETD 20261215", "税号待核，预计 2026.1.8 发货"]) {
    assert.deepEqual(extractHsCodes(text), [], text);
    assert.deepEqual(findDraftHsMentions(text), [], text);
  }
});

test("short, odd-length and invalid chapter codes require review and never become candidates", () => {
  for (const raw of ["9403", "94034", "9403401", "940340123", "000123", "980100", "9903.88.15"]) {
    const analysis = local("HS " + raw);
    assert.equal(analysis.hs6_candidates, null, raw);
    const review = analysis.warnings.find(item => item.code === "hs_code_review");
    assert.ok(review, raw);
    if (raw.startsWith("98") || raw.startsWith("99")) assert.match(review.message, /01–97/);
  }
});

test("only US-bound longer codes trigger the national suffix warning", () => {
  for (const code of ["94034000", "9403.40.9060"]) {
    const analysis = local("Air to JFK, USA; HTSUS " + code);
    assert.match(analysis.hs_assessment!.cross_border_note!, /后 4 位不可直接互换/);
    assert.equal(analysis.warnings.filter(item => item.code === "hs_code_review").length, 1);
  }
  for (const body of ["Ocean to Hamburg. HS 9403400000", "To USA. HS 851762", "Air to MCT. Commodity: Bluetooth headsets"]) {
    assert.ok(!local(body).warnings.some(item => item.code === "hs_code_review"));
  }
});

test("CBP generic descriptions and placeholders require 3W clarification without a guess", () => {
  for (const term of ["Furniture parts", "apparel", "clothes", "clothing", "garments", "shoes", "spare parts", "auto parts",
    "machinery parts", "accessories", "hardware", "components", "electronics", "consumer electronics", "appliances", "electronic goods",
    "gifts", "gift", "samples", "sample", "general cargo", "general merchandise", "daily necessities", "personal effects",
    "plastic products", "metal", "iron", "chemicals", "chemical products", "hazardous chemicals", "non-hazardous chemicals",
    "as per attached", "see bill of lading", "see B/L", "consolidated", "FAK"]) {
    const analysis = local("Commodity: " + term.toUpperCase());
    assert.equal(analysis.hs6_candidates, null, term);
    assert.equal(analysis.commodity_clarity?.status, "vague", term);
    const warning = analysis.warnings.find(item => item.code === "vague_commodity");
    assert.match(warning!.message, /AMS\/ACAS.*中国出口/);
    if (term === "consolidated") assert.match(warning!.message, /HBL/);
  }
});

test("Chinese generic terms have six different bilingual question sets", () => {
  const prompts = new Set<string>();
  for (const term of "家具 家具配件 服装 衣服 成衣 配件 零件 五金 五金件 机械配件 汽配 电子产品 电器 家电 日用品 礼品 样品 普货 塑料制品 杂货 化工品 化工原料".split(" ")) {
    const clarity = assessCommodityClarity("品名：" + term);
    assert.equal(clarity.status, "vague", term);
    assert.ok(clarity.follow_up?.en && clarity.follow_up.zh && clarity.required_elements.length >= 3);
    prompts.add(clarity.follow_up.zh);
  }
  assert.equal(prompts.size, 6);
});

test("specific goods and qualified generic terms avoid substring false alarms", () => {
  for (const item of ["Apparel: Men's 100% cotton knitted T-shirt", packing, "Cordless drills model D18", "Wi-Fi routers",
    "Bluetooth headsets", "Ex proof flood lights", "Lead-acid batteries", "Steel mold", "Travel cases", "Steel parts on solid wood pallets",
    "metal brackets", "sample: power adapters", "electronics: laptops", "ironwood chairs", "spare parts: brake pads"]) {
    assert.equal(local("Commodity: " + item).commodity_clarity?.status, "specific", item);
  }
});

test("same PO packing clarifies TP-1213 and removal recalculates from scratch", () => {
  const first = local(mail);
  assert.equal(first.commodity_clarity?.status, "vague");
  assert.equal(first.hs6_candidates, null);
  const next = local(attached(packing));
  assert.equal(next.commodity_clarity?.status, "clarified_by_attachment");
  assert.deepEqual(next.hs6_candidates?.value, ["940340"]);
  assert.ok(!next.warnings.some(w => w.code === "vague_commodity"));
  assert.equal(completeInquiry({ body: mail }, next).hs6_candidates, null);
  const check = buildPrecheck({ text: mail, attachments: [{ id: "pl", name: "02_PL.txt", text: packing }] });
  assert.equal(check.commodityReview.commodity_clarity.status, "clarified_by_attachment");
  assert.ok(!check.questions.some(q => q.id === "commodity-clarity"));
});

test("a different product on the same order does not clarify furniture parts", () => {
  const analysis = local(attached("PO TP-1213. Additional item: Wi-Fi routers."));
  assert.equal(analysis.commodity_clarity?.status, "vague");
  assert.equal(analysis.hs6_candidates, null);
});

test("unrelated PO cannot supply either product detail or a code", () => {
  const source = attached(packing.replace("TP-1213", "TP-9999") + " HS 9403400000");
  assert.equal(local(source).commodity_clarity?.status, "vague");
  assert.equal(local(source).hs6_candidates, null);
  assert.deepEqual(extractHsCodes(source), []);
  assert.equal(buildPrecheck({ text: source }).commodityReview.commodity_clarity.status, "vague");
});

test("original codes override the reference table without silencing a vague product warning", () => {
  for (const body of ["WiFi routers", "Furniture parts"]) {
    const analysis = local(body + " HS 123456");
    assert.equal(analysis.hs_assessment?.source, "explicit");
    assert.deepEqual(analysis.hs6_candidates?.value, ["123456"]);
    assert.equal(suggestLocalHs6(body + " HS 123456"), null);
  }
  assert.equal(local(mail + " HS 123456").commodity_clarity?.status, "vague");
});

test("local reference codes are grounded in named products", () => {
  for (const [name, code] of Object.entries({
    "WiFi routers": "851762", "network switches": "851762", "木制橱柜": "940340", "lithium-ion batteries": "850760",
    "铅酸电池": "850720", "cordless drills": "846721", "Ex proof flood lights": "940542", "音箱": "851822",
    "Bluetooth headsets": "851830", "Power adapters": "850440", "tablet PCs": "847130", "Steel mold": "848071",
    "Travel cases": "420212", "纯棉纱线": "520511", "floor lamps": "940521", "灯罩": "940599", "插座": "853669", "不锈钢保温杯": "961700",
  })) {
    const analysis = local(name);
    assert.equal(analysis.hs_assessment?.source, "local_reference", name);
    assert.deepEqual(analysis.hs6_candidates?.value, [code], name);
    assert.ok(name.includes(analysis.hs6_candidates!.evidence_text));
  }
});

test("bilingual 3W questions precede signatures and are idempotent across adoption", () => {
  const initial = draftInquiryReply(local(mail));
  const { questions } = buildPrecheck({ text: mail });
  const clarity = questions.filter(q => q.id === "commodity-clarity");
  assert.equal(clarity.length, 1);
  const adopted = adoptPrecheck(initial, questions);
  assert.deepEqual(adoptPrecheck(adopted, questions), adopted);
  for (const lang of ["en", "zh"] as const) {
    const question = clarity[0][lang];
    assert.ok(initial[lang].includes(question));
    assert.equal(adopted[lang].split(question).length, 2);
    assert.ok(adopted[lang].indexOf(question) < adopted[lang].indexOf(lang === "en" ? "Best regards" : "顺祝商祺"));
    assert.doesNotMatch(adopted[lang], /罚款|走私|违法|cost_floor_usd|smuggl|illegal|penalt|USD\s*\d/i);
  }
});

function mockLive(t: TestContext, answer: (user: string) => object) {
  const key = process.env.OPENAI_API_KEY;
  const url = process.env.OPENAI_BASE_URL;
  t.after(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
    if (url === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = url;
  });
  process.env.OPENAI_API_KEY = "fixture-hs-test";
  process.env.OPENAI_BASE_URL = "https://api.deepseek.com";
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const content = JSON.stringify(answer(JSON.parse(String(init?.body)).messages[1].content));
    return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
  });
}

test("mock Live uses validated long-tail references only, rejects customer claims and respects deterministic precedence", async t => {
  mockLive(t, () => ({
    hs_reference: { hs6: ["990100", "000000", "12345678", "123.45", "961700", "961700"], declaration_elements: ["材质", "保温结构", "保证清关"] },
    draft_en: "We guarantee customs clearance.", draft_zh: "保证清关，最终税率为 3%。",
  }));
  const product = "304 stainless steel vacuum insulated water bottles";
  const live = await post("Commodity: " + product);
  assert.equal(live.mode, "live");
  assert.deepEqual(live.analysis.hs6_candidates, { value: ["961700"], evidence_text: "Commodity: " + product });
  assert.equal(live.analysis.hs_assessment.source, "ai_reference");
  assert.deepEqual(live.analysis.hs_assessment.declaration_elements, ["材质", "保温结构"]);
  assert.doesNotMatch(JSON.stringify(live.draft), /guarantee|保证清关|税率/);
  assert.equal((await post(mail)).analysis.hs6_candidates, null);
  assert.deepEqual((await post("WiFi routers")).analysis.hs6_candidates.value, ["851762"]);
  assert.deepEqual((await post("Commodity: " + product + ". HS 123456")).analysis.hs6_candidates.value, ["123456"]);
});

const bottle = "Commodity: 304 stainless steel vacuum insulated water bottles";
test("Live blocks date-shaped chapter 19 and 20 codes in declarations but allows shipment dates", async t => {
  let draft_en = "";
  let draft_zh = "";
  mockLive(t, () => ({ reply_priority: "shipment", draft_en, draft_zh }));
  for (const code of ["2009.12.25", "20091225", "1901.10.11", "19051231", "2001.01.01"]) {
    draft_en = "Please enter " + code + " on the customs declaration.";
    draft_zh = "请在报关单填写 " + code + "。";
    const result = await post(bottle, "192.0.2.8");
    assert.equal(result.mode, "live");
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" }, code);
    assert.ok(!result.draft.en.includes(code) && !result.draft.zh.includes(code));
  }
  for (const date of ["2026.12.15", "20261215", "2009.12.25", "19051231"]) {
    draft_en = "Under heading, ETD " + date + ".";
    draft_zh = "税号待核，预计 " + date + " 发货。";
    const result = await post(bottle, "192.0.2.8");
    assert.deepEqual(result.draft_sources, { en: "ai", zh: "ai" }, date);
  }
  for (const phrase of ["税号待核，预计 2026.1.8 发货", "HS code is 2026-12-15", "Under heading, ETD 2009.12.25",
    "Customs declaration, ETA: 20091225", "税号待核，交期：1901.10.11", "Under heading, 1906.12.25", "Under heading, 20100101"]) {
    assert.deepEqual(findDraftHsMentions(phrase), [], phrase);
  }
});

test("Live separates document references from customs questions and still rejects bare codes on a new line", async t => {
  let draft_en = "";
  let draft_zh = "";
  mockLive(t, () => ({ hs_reference: { hs6: ["961700"] }, draft_en, draft_zh }));
  const input = bottle + ". Order number 961700.";
  for (const [en, zh] of [["\n", "！"], ["\r\n", "？"], ["\r", "\n"]]) {
    draft_en = "Order number 961700" + en + "Please confirm customs broker details.";
    draft_zh = "订单号 961700" + zh + "请确认清关行。";
    const result = await post(input, "192.0.2.9");
    assert.deepEqual(result.analysis.hs6_candidates.value, ["961700"]);
    assert.deepEqual(result.draft_sources, { en: "ai", zh: "ai" });
  }
  draft_en = "Please enter on the customs declaration:\r\n961700";
  draft_zh = "请在报关单填写：\n961700";
  const result = await post(input, "192.0.2.9");
  assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" });
  assert.doesNotMatch(result.draft.en + result.draft.zh, /961700/);
});

test("a matching order number never authorizes a candidate on a customs declaration", async t => {
  mockLive(t, () => ({ hs_reference: { hs6: ["961700"] },
    draft_en: "Please enter 961700 on the customs declaration.", draft_zh: "请在报关单填写 961700。" }));
  const result = await post(bottle + ". Order number 961700.", "192.0.2.5");
  assert.equal(result.mode, "live");
  assert.equal(result.analysis.hs_assessment.source, "ai_reference");
  assert.deepEqual(result.analysis.hs6_candidates.value, ["961700"]);
  assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" });
  assert.doesNotMatch(result.draft.en + result.draft.zh, /961700/);
  for (const label of ["customs declaration", "报关单", "报关编码", "申报编码"]) {
    assert.deepEqual(findDraftHsMentions(label + " 123456"), ["123456"], label);
    assert.deepEqual(findDraftHsMentions(label + " for Invoice 123456"), [], label);
  }
});

test("Live allows only the same document number in a non-customs sentence", async t => {
  let draft_en = "";
  let draft_zh = "";
  mockLive(t, () => ({ hs_reference: { hs6: ["961700"] }, draft_en, draft_zh }));
  for (const [source, en, zh, expected] of [
    ["Order number 961700", "We noted Order number 961700 and will check the shipment.", "已收到订单号 961700，我们会核对货况。", "ai"],
    ["Invoice 961700", "We noted Invoice 961700.", "已收到发票号 961700。", "ai"],
    ["PO 961700", "We noted PO 961700.", "已收到采购单号 961700。", "ai"],
    ["Order number 961700", "Please use 961700.", "请填 9617.00。", "rule_fallback"],
    ["Invoice 961700", "Please use 9617 00.", "请填 96170000。", "rule_fallback"],
    ["Invoice 961700", "We noted Order number 961700.", "已收到订单号 961700。", "rule_fallback"],
    ["Order number 961700", "Enter Order number 961700 for customs.", "清关请填订单号 961700。", "rule_fallback"],
    ["Order number 961700", "Use Order No. 961700 as the HS code.", "按订单号 961700 申报。", "rule_fallback"],
    ["Order number 961700", "Order number 961700. Please use 961700.", "订单号 961700。请填 961700。", "rule_fallback"],
  ]) {
    draft_en = en;
    draft_zh = zh;
    const result = await post(bottle + ". " + source + ".", "192.0.2.6");
    assert.deepEqual(result.analysis.hs6_candidates.value, ["961700"]);
    assert.deepEqual(result.draft_sources, { en: expected, zh: expected }, en);
  }
});

const hsDraftProbes = [
  ["HS编码：123456", "123456"],
  ["HS 编码为 123456", "123456"],
  ["HTS编码 9403.40", "940340"],
  ["The HS code for this item is 123456.", "123456"],
  ["The HS code appears to be 123456.", "123456"],
  ["HS code = 123456", "123456"],
  ["税号预计为 123456", "123456"],
  ["税号大概是 123456", "123456"],
  ["税号可以填 123456", "123456"],
  ["Use 123456 as the HS code.", "123456"],
  ["用 123456 作为税号", "123456"],
  ["按 9617.00 申报税号", "961700"],
] as const;

test("draft HS context catches all variants before and after the code label", async t => {
  for (const [draft, digits] of hsDraftProbes) assert.deepEqual(findDraftHsMentions(draft), [digits], draft);
  let draft = "";
  mockLive(t, () => ({ reply_priority: "shipment", draft_en: draft, draft_zh: draft }));
  for (const [probe] of hsDraftProbes) {
    draft = probe;
    const result = await post(bottle, "192.0.2.4");
    assert.equal(result.draft_source, "rule_fallback", probe);
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" }, probe);
    assert.ok(!result.draft.en.includes(probe) && !result.draft.zh.includes(probe), probe);
  }
});

test("draft HS context catches codes adjacent to Chinese text without blocking logistics references", () => {
  for (const [draft, digits] of [
    ["税号预计为123456", "123456"],
    ["用123456作为税号", "123456"],
    ["建议归入961700", "961700"],
    ["按9617.00申报税号", "961700"],
    ["税号大概是123456", "123456"],
  ]) assert.deepEqual(findDraftHsMentions(draft), [digits], draft);

  for (const draft of ["订单号19617001，请确认税号", "共1200件，请确认税号", "2026年请确认税号", "型号D1800请确认税号"]) {
    assert.deepEqual(findDraftHsMentions(draft), [], draft);
  }
});

test("explicit Chinese HS labels preserve the original code, evidence and six-digit prefix", () => {
  for (const [label, raw, digits] of [
    ["HS编码：", "9403.40.9060", "9403409060"], ["HS 编码为 ", "123456", "123456"],
    ["HTS编码 ", "9403.40", "940340"], ["tariff编码：", "940340", "940340"],
    ["HScodes = ", "123456", "123456"],
  ]) {
    const text = label + raw;
    assert.deepEqual(extractHsCodes(text).map(c => [c.raw, c.digits, c.hs6, c.evidence_text]), [[raw, digits, digits.slice(0, 6), text]]);
    assert.equal(local(text).hs_assessment?.source, "explicit");
  }
  const packed = local(attached("PO TP-1213. HS编码 #9403.40.9060.\n" + packing));
  assert.equal(packed.commodity_clarity?.status, "clarified_by_attachment");
  assert.deepEqual(packed.hs6_candidates?.value, ["940340"]);
});

test("draft HS context stops at clause boundaries and filters logistics numbers on either side", async t => {
  const en = "For 50 cartons, please confirm the HS code.";
  const zh = "订单号 19617001，请确认税号。";
  for (const draft of [en, zh, "For 123456 cartons, please confirm the HS code.", "Please confirm the HS code for USD 123456.",
    "For $123456, confirm the HS code.", "On 2026-12-15 confirm the HS code.", "In 2026 confirm the HS code.",
    "On 2026.1.8 confirm the HS code.",
    "Invoice No. 123456, confirm the HS code.", "发票号 123456，请确认税号。", "PO 123456, confirm the HS code.",
    "Please confirm the classification for 123456 kg.", "请确认 123456 件的税号", "请确认 123456箱的税号",
    "123456；请确认税号", "123456\nPlease confirm the HS code.", "Please confirm the HS code. Ref 123456",
    "Please confirm the HS code!" + "123456"]) {
    assert.deepEqual(findDraftHsMentions(draft), [], draft);
  }
  assert.deepEqual(findDraftHsMentions("9617.00 as the HS code; classification might reasonably be 9403.40.9060"), ["961700", "9403409060"]);
  mockLive(t, () => ({ draft_en: en, draft_zh: zh }));
  const result = await post(bottle + ". 50 cartons. Order number 19617001.", "192.0.2.4");
  assert.deepEqual(result.draft_sources, { en: "ai", zh: "ai" });
});

test("natural language labels preserve the original digits and verbatim evidence", () => {
  for (const label of ["HS code is", "HTS number is", "HTSUS could be", "HS6 should be", "tariff code no.",
    "customs code (", "commodity code as", "税号建议填", "税则编码拟用", "海关编码可能是", "商品编码（"]) {
    const sentence = label + " 9403.40.9060)";
    const codes = extractHsCodes(sentence);
    assert.deepEqual(codes.map(code => code.digits), ["9403409060"], label);
    assert.ok(sentence.includes(codes[0].evidence_text));
  }
});

test("classification context detects headings within the configured window and filters logistics numbers", () => {
  for (const prefix of ["classified under", "classify under", "under heading", "subheading", "tariff heading", "归类为", "归入", "归到", "品目", "税目"]) {
    assert.deepEqual(findDraftHsMentions(prefix + " (proposed) 9403.40.9060"), ["9403409060"], prefix);
  }
  assert.deepEqual(findDraftHsMentions("Classified under heading 9617.00."), ["961700"]);
  assert.deepEqual(findDraftHsMentions("Under heading 9403 40 9060 or 8517.62"), ["9403409060", "851762"]);
  assert.deepEqual(findDraftHsMentions("归类" + "请".repeat(40) + "123456"), ["123456"]);
  assert.deepEqual(findDraftHsMentions("归类" + "请".repeat(41) + "123456"), []);
  for (const phrase of ["2026-12-15", "2026", "1998", "USD 123456", "123456 USD", "$123456", "PO #123456", "PO TP-1213",
    "订单号 19617001", "PO 9617 00 0090", "123456 kg", "123456 cbm", "123456 pcs", "123456 cartons", "123456 件", "123456箱", "123456托"]) {
    assert.deepEqual(findDraftHsMentions("Under heading " + phrase), [], phrase);
    assert.deepEqual(extractHsCodes("HS code is " + phrase), [], phrase);
  }
});

test("label separators and nearby dates or quantities do not truncate a valid code", () => {
  assert.deepEqual(findDraftHsMentions("HS6-123456"), ["123456"]);
  assert.deepEqual(findDraftHsMentions("HS 851762. 2026-12-15"), ["851762"]);
  assert.deepEqual(findDraftHsMentions("HS 851762 2026-12-15"), ["851762"]);
  assert.deepEqual(findDraftHsMentions("HS 851762/940340"), ["851762", "940340"]);
  assert.deepEqual(findDraftHsMentions("HS code is 9403.40 or 123456"), ["940340", "123456"]);
  assert.deepEqual(findDraftHsMentions("HS 851762 50 pieces"), ["851762"]);
});

for (const [en, zh] of [
  ["The HS code is 123456.", "税号为 123456。"],
  ["The HS code should be 9617.00.", "海关编码可能是 9617.00。"],
  ["Classified under heading 9617.00.", "建议归入 961700。"],
  ["HS code (123456)", "商品编码（123456）"],
  ["Please use 96170000.", "请用 9617.00.00。"],
  ["Please use 9617000090.", "请用 9617 00 0090。"],
]) {
  test("Live rejects ungrounded bilingual classification: " + en, async t => {
    mockLive(t, () => ({ hs_reference: { hs6: ["961700"] }, draft_en: en, draft_zh: zh }));
    const result = await post(bottle, "192.0.2.2");
    assert.equal(result.mode, "live");
    assert.deepEqual(result.analysis.hs6_candidates.value, ["961700"]);
    assert.equal(result.draft_source, "rule_fallback");
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" });
    assert.doesNotMatch(result.draft.en + result.draft.zh, /123456|9617[. ]?00/);
  });
}

test("Live may repeat an explicit natural-language code in both languages", async t => {
  mockLive(t, () => ({ draft_en: "The HS code is 9403.40.", draft_zh: "税号为 940340。" }));
  for (const text of ["The HS code is 9403.40.", "税号为 940340"]) {
    const result = await post(text, "192.0.2.2");
    assert.equal(result.analysis.hs_assessment.source, "explicit");
    assert.deepEqual(result.analysis.hs6_candidates.value, ["940340"]);
    assert.deepEqual(result.draft_sources, { en: "ai", zh: "ai" });
    assert.match(result.draft.en, /9403\.40/);
    assert.match(result.draft.zh, /940340/);
  }
});
for (const code of ["HS 961700", "961700", "9617.00", "9617 00"]) {
  test("Live preserves the internal candidate but rejects both customer drafts containing " + code, async t => {
    mockLive(t, () => ({
      hs_reference: { hs6: ["961700"] },
      draft_en: "Please check " + code + ".", draft_zh: "请核对" + code + "。",
    }));
    const result = await post(bottle);
    assert.equal(result.analysis.hs_assessment.source, "ai_reference");
    assert.deepEqual(result.analysis.hs6_candidates.value, ["961700"]);
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" });
    assert.doesNotMatch(result.draft.en + result.draft.zh, /9617[. ]?00/);
  });
}

test("the second internal candidate is guarded without blocking longer unrelated numbers", async t => {
  mockLive(t, () => ({ hs_reference: { hs6: ["732393", "961700"] },
    draft_en: "Please verify 9617 00.", draft_zh: "请核对订单编号 19617001。" }));
  const result = await post(bottle + ". Order number 19617001.");
  assert.deepEqual(result.analysis.hs6_candidates.value, ["732393", "961700"]);
  assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "ai" });
});

test("local bare codes and ungrounded partial codes are blocked independently by language", async t => {
  mockLive(t, () => ({ draft_en: "Please verify 8517.62.", draft_zh: "请核对税号 8504。" }));
  const result = await post("Commodity: Wi-Fi routers");
  assert.equal(result.analysis.hs_assessment.source, "local_reference");
  assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" });
  const original = await post("Commodity: Wi-Fi routers. HS 8504. Invoice 18517620.");
  assert.deepEqual(original.draft_sources, { en: "rule_fallback", zh: "ai" });
});

test("original codes may be repeated but another six-digit code is not authorized", async t => {
  mockLive(t, () => ({ draft_en: "Please verify HS 961700.", draft_zh: "请核对税号 123456。" }));
  const result = await post(bottle + ". HS 9617.00.");
  assert.deepEqual(result.draft_sources, { en: "ai", zh: "rule_fallback" });
});

const cabinet = "Flat-packed kitchen cabinet sets for permanent wall installation. MDF panels and solid oak doors.";
const order = (line: string, rows: string) => "PO TP-1213. " + line + ": Furniture parts\n--- Attachment: 02_PL.txt ---\nPO TP-1213. " + rows;

test("packing line prefixes across languages isolate other rows and link equivalent line numbers", () => {
  for (const first of [
    "Item No. 1", "Line No. 1", "Line Item No. 1", "Line 1", "Line #1", "Line No 1", "Line Number 1",
    "Line Item 1", "Line Item #1", "Item 1", "Item #1", "Item No 1", "Item Number 1",
    "Row 1", "Row #1", "Row No. 1", "Row Number 1", "第 1 行", "第 1 项", "第 1 条", "行号 1", "项号：1", "序号：1",
    "Line No.:#1", "Item No.1", "Item. 1", "ROW NUMBER: 1", "序号1",
  ]) {
    const other = first.replace("1", "2") + ": " + cabinet + " HS 940340";
    const input = order(first, other);
    const result = local(input);
    assert.equal(result.commodity_clarity?.status, "vague", first);
    assert.equal(result.hs6_candidates, null, first);
    assert.deepEqual(extractHsCodes(input), [], first);
    assert.doesNotMatch(buildPrecheck({ text: input }).modelEvidence, /cabinet|940340/i, first);

    const linked = local(order(first, "Line No. 1: " + cabinet + "\n" + other.replace("940340", "851762")));
    assert.equal(linked.commodity_clarity?.status, "clarified_by_attachment", first);
    assert.deepEqual(linked.hs6_candidates?.value, ["940340"], first);
  }
});

test("Item No. and Item # retain full alphanumeric and segmented SKUs", () => {
  for (const [first, other] of [
    ["FP-01", "CAB-02"], ["10-A", "10-B"], ["10A", "10B"], ["10.1", "10.2"], ["10/1", "10/2"], ["10_1", "10_2"],
  ]) {
    for (const prefix of ["Item No. ", "Item #"]) {
      const input = order(prefix + first, prefix + other + ": " + cabinet + " HS 940340");
      assert.equal(local(input).commodity_clarity?.status, "vague", input);
      assert.deepEqual(extractHsCodes(input), [], input);
      assert.doesNotMatch(buildPrecheck({ text: input }).modelEvidence, /cabinet|940340/i, input);
      const matching = local(order(prefix + first, "SKU: " + first + ": " + cabinet + " HS 940340"));
      assert.equal(matching.commodity_clarity?.status, "clarified_by_attachment", first);
      assert.deepEqual(matching.hs6_candidates?.value, ["940340"], first);
    }
  }
});

test("document numbers stay outside the packing line namespace", () => {
  for (const reference of ["Order No. 961700", "Invoice No. 202601", "Suite #200", "UN No. 3481", "B.L. No. 5566", "Ref. No. 8899"]) {
    const input = attached(packing).replace("Commodity:", reference + ". Commodity:");
    assert.equal(local(input).commodity_clarity?.status, "clarified_by_attachment", reference);
  }
  for (const first of ["No. 1", "#1"]) {
    assert.deepEqual(local(order(first, "Item No. 1: " + cabinet)).hs6_candidates?.value, ["940340"]);
  }
});

const singlePacking = (name: string, row: string) =>
  "PO TP-1213. Commodity: " + name + ".\n--- Attachment: PL.txt ---\nPO TP-1213. " + row;

test("shared HS6 never transfers another product's packing quantities in either direction", () => {
  for (const [requested, sku, listed, amounts] of [
    ["Wi-Fi routers", "SW-01", "network switches", "76 cartons, 810 kg"],
    ["laptops", "TB-01", "tablet computers", "30 cartons, 200 kg"],
    ["laptops", "IP-01", "iPads", "30 cartons, 200 kg"],
    ["LED lights", "FL-01", "explosion-proof floodlights", "20 cartons, 150 kg"],
    ["electrical plugs", "SK-01", "electrical sockets", "40 cartons, 300 kg"],
    ["ceramic coffee mugs", "PT-01", "ceramic coffee pots", "10 cartons, 120 kg"],
  ]) {
    const marker = "Line 1 SKU " + sku + ": ";
    for (const input of [singlePacking(requested, marker + listed + ", " + amounts),
      singlePacking(marker + requested, listed + ", " + amounts)]) {
      const result = local(input);
      assert.equal(result.pieces, null, input);
      assert.equal(result.gross_weight, null, input);
      assert.ok(!buildPrecheck({ text: input }).modelEvidence.includes(amounts), input);
    }
  }
});

test("the same product retains packing quantities across plurals, capitalization and hyphens", () => {
  for (const [name, listed] of [
    ["Wi-Fi router", "Wi-Fi routers"], ["Li-ion battery", "Li-ion batteries"], ["Cordless drill", "Cordless drills"],
    ["Wi Fi routers", "WI-FI ROUTER"], ["ceramic coffee mug", "Ceramic-coffee  mugs"],
  ]) {
    const marker = "Line 1 SKU WRT-A: ";
    for (const input of [singlePacking(name, marker + listed + ", 120 cartons, 600 kg"),
      singlePacking(marker + listed, name + ", 120 cartons, 600 kg")]) {
      const result = local(input);
      assert.equal(result.pieces?.value, 120, input);
      assert.deepEqual(result.gross_weight?.value, { amount: 600, unit: "kg" }, input);
    }
  }
});

test("item identifiers retain internal dots and slashes but stop before sentence punctuation", () => {
  for (const [first, other] of [["SKU: CAB.01", "SKU: CAB.02"], ["型号：A/1", "型号：A/2"],
    ["Model A/1", "Model A/2"], ["Style CAB.01", "Style CAB.02"], ["SKU X_A/1.2-B", "SKU X_A/1.3-B"]]) {
    const input = order(first, other + ": " + cabinet + " HS 940340");
    const result = local(input);
    assert.equal(result.commodity_clarity?.status, "vague", input);
    assert.equal(result.hs6_candidates, null);
    assert.deepEqual(extractHsCodes(input), []);
    assert.doesNotMatch(buildPrecheck({ text: input }).modelEvidence, /cabinet|940340/i);
    assert.equal(local(order(first, first + ": " + cabinet)).commodity_clarity?.status, "clarified_by_attachment");
  }
  const matching = local(order("SKU: FP-01.", "SKU FP-01: " + cabinet));
  assert.equal(matching.commodity_clarity?.status, "clarified_by_attachment");
  assert.deepEqual(matching.hs6_candidates?.value, ["940340"]);
});

test("document and address numbers never discard a single packing list", () => {
  for (const reference of ["Order No. 961700", "Invoice No. 202601", "Ship to Ontario, CA 91761, Suite #200",
    "P.O. No. 961700", "B.L. #1440", "Ref. No. 1234", "Tel. #4567", "UN No. 3481", "Unit #31",
    "Apt. #200", "Bldg. #200", "Container No. 6789", "Seal #45", "Flight No. 6677", "Tracking #8989",
    "HS #851762", "HTS No. 851762", "tariff #851762", "订单 #2026", "发票 No. 202601", "编码 #851762", "税号 #851762"]) {
    const input = "PO TP-1213. " + reference + ". Commodity: Wi-Fi routers.\n--- Attachment: PL.txt ---\n"
      + "PO TP-1213. Wi-Fi routers, 120 cartons, 600 kg.";
    const result = local(input);
    assert.equal(result.pieces?.value, 120, reference);
    assert.deepEqual(result.gross_weight?.value, { amount: 600, unit: "kg" }, reference);
  }
});

test("standalone No. and # markers still associate an explicit product line", () => {
  for (const prefix of [". ", "\n", ". (", ". [", "；"]) {
    for (const marker of ["No. 1", "#1"]) {
      const input = order("Line 1", marker + ": " + cabinet + "\nLine 2: Wi-Fi routers HS 851762")
        .replace("PO TP-1213. " + marker, "PO TP-1213" + prefix + marker);
      assert.deepEqual(local(input).hs6_candidates?.value, ["940340"], input);
    }
  }
});

test("single-item packing may omit the mail's identifier only for the same specific goods", () => {
  const input = (name: string, row: string) => "PO TP-8890. Commodity: " + name
    + "\n--- Attachment: PL.txt ---\nPO TP-8890. " + row + ", 56 cartons, 18,200 kg";
  const drills = "Cordless drills packed with Li-ion battery";
  for (const name of ["Cordless drills (model D18) packed with Li-ion battery", "Line 1: Cordless drills", "SKU D18: Cordless drills"]) {
    const result = local(input(name, drills));
    assert.equal(result.pieces?.value, 56, name);
    assert.deepEqual(result.gross_weight?.value, { amount: 18200, unit: "kg" }, name);
    assert.deepEqual(result.hs6_candidates?.value, ["846721"]);
  }
  const other = cabinet + " HS 940340";
  const vague = local(input("SKU FP-01: Furniture parts", other));
  assert.equal(vague.commodity_clarity?.status, "vague");
  for (const result of [vague, local(input("SKU WB-01: insulated water bottles", other)),
    local(input("Bluetooth headsets (model BT10) packed with Li-ion battery", drills)),
    local(input("Line 2: Cordless drills", drills)), local(input("Cordless drills model D18", "Cordless drills model D19")),
    local(input("SKU D18: Cordless drills", "Line 2: " + drills))]) {
    assert.equal(result.pieces, null);
    assert.equal(result.gross_weight, null);
    assert.deepEqual(result.hs_assessment?.codes, []);
  }
  const mugs = local(input("SKU M/1: Ceramic coffee mugs", "Ceramic coffee mugs"));
  assert.equal(mugs.pieces?.value, 56);
  assert.equal(mugs.hs6_candidates, null);
});

test("Chinese model and material identifiers isolate mismatched packing evidence including model input", async t => {
  const requests: string[] = [];
  mockLive(t, user => {
    requests.push(user);
    return { draft_en: "Please confirm the furniture components." };
  });
  for (const label of ["型号：", "型号 ", "型号", "品号", "产品编号", "物料编码"]) {
    const input = order(label + "A1", label + "B2 木制橱柜 HS 940340").replace(": Furniture parts", " 家具配件");
    const result = local(input);
    assert.equal(result.commodity_clarity?.status, "vague", input);
    assert.ok(result.warnings.some(w => w.code === "vague_commodity"));
    assert.equal(result.hs6_candidates, null);
    assert.deepEqual(extractHsCodes(input), []);
    assert.doesNotMatch(buildPrecheck({ text: input }).modelEvidence, /B2|木制橱柜|940340/);
    const matching = local(input.replace("B2", "A1"));
    assert.equal(matching.commodity_clarity?.status, "clarified_by_attachment");
    assert.deepEqual(matching.hs6_candidates?.value, ["940340"]);
    if (label === "型号：") {
      for (const compliance of [false, true]) await post(input, "192.0.2.7", compliance);
    }
  }
  assert.equal(requests.length, 2);
  for (const user of requests) {
    assert.match(user, /型号.*A1/);
    assert.doesNotMatch(user, /B2|木制橱柜|940340/);
  }
});

test("ordinary model and style questions do not turn connecting words into SKUs", () => {
  for (const phrase of ["Please confirm the model and size", "style or color", "model of the item", "style for this item",
    "model the customer chose", "model is pending", "style to confirm", "model with accessories", "model: and size"]) {
    const input = attached(packing).replace("Furniture parts.", "Furniture parts. " + phrase + ".");
    assert.equal(local(input).commodity_clarity?.status, "clarified_by_attachment", phrase);
  }
  for (const label of ["Model: ABC", "Style #ABC", "Model No. ABC", "SKU X", "model D18"]) {
    assert.equal(local(order(label, cabinet)).commodity_clarity?.status, "vague", label);
  }
});

test("a single packing SKU or first line retains quantities only for the same specific goods", () => {
  const input = (name: string, row: string) => "PO TP-1213. Ocean Yantian to Los Angeles. Commodity: " + name
    + ".\n--- Attachment: 02_PL.txt ---\nPO TP-1213. " + row + ", 120 cartons, 600 kg.";
  for (const marker of ["Line 1 SKU WRT-A", "SKU WRT-A", "Line 1"]) {
    const result = local(input("Wi-Fi routers", marker + ": Wi-Fi routers"));
    assert.equal(result.pieces?.value, 120, marker);
    assert.deepEqual(result.gross_weight?.value, { amount: 600, unit: "kg" });
    assert.deepEqual(result.hs6_candidates?.value, ["851762"]);
  }
  const mugs = local(input("Ceramic coffee mugs", "Line 1 SKU CUP: CERAMIC  COFFEE MUGS"));
  assert.equal(mugs.pieces?.value, 120);
  assert.equal(mugs.hs6_candidates, null);
  assert.equal(local(input("Ceramic coffee mugs", "Line 1 SKU CUP: Ceramic coffee pots")).pieces, null);
  const other = "Line 1 SKU CAB-02: kitchen cabinet sets MDF HS 940340";
  const vague = local(input("Furniture parts", other));
  assert.equal(vague.commodity_clarity?.status, "vague");
  for (const result of [vague, local(input("304 stainless steel vacuum insulated water bottles", other))]) {
    assert.equal(result.hs6_candidates, null);
    assert.equal(result.pieces, null);
  }
  assert.equal(local(input("Wi-Fi routers", "Line 2 SKU WRT-A: Wi-Fi routers")).pieces, null);
});

test("Chinese item identifiers and English model or style labels isolate conflicting rows", () => {
  for (const [first, other] of [
    ["款号 FP-01", "款号 CAB-02"], ["Model A1", "Model B2"], ["Model No. A1", "Model No. B2"],
    ["Style No. A1", "Style B2"], ["料号 FP-01", "料号 CAB-02"], ["货号 FP-01", "货号 CAB-02"],
    ["商品编号 FP-01", "商品编号 CAB-02"],
  ]) {
    for (const rowPrefix of ["", "Line 1 "]) {
      const input = order(rowPrefix + first, rowPrefix + other + ": " + cabinet + " HS 9403.40.9060");
      assert.equal(local(input).commodity_clarity?.status, "vague", input);
      assert.equal(local(input).hs6_candidates, null, input);
      assert.deepEqual(extractHsCodes(input), [], input);
    }
    const matching = order(first, first + ": " + cabinet + " HS 9403.40.9060");
    assert.equal(local(matching).commodity_clarity?.status, "clarified_by_attachment", matching);
    assert.deepEqual(local(matching).hs6_candidates?.value, ["940340"], matching);
  }
  const drills = local("Commodity: Cordless drills model D18");
  assert.equal(drills.commodity_clarity?.status, "specific");
  assert.deepEqual(drills.hs6_candidates?.value, ["846721"]);
});

test("an unrelated explicit cabinet code never authorizes a vague line", () => {
  const first = "Line 1 (SKU FP-01)";
  const second = "Line 2 (SKU CAB-02): " + cabinet + " HS 940340";
  for (const rows of [second, first + ": Furniture parts\n" + second]) {
    const input = order(first, rows);
    const result = local(input);
    assert.deepEqual(extractHsCodes(input), []);
    assert.equal(result.commodity_clarity?.status, "vague");
    assert.equal(result.hs_assessment?.source, "missing");
    assert.equal(result.hs6_candidates, null);
    assert.ok(result.warnings.some(w => w.code === "vague_commodity"));
    assert.equal(buildPrecheck({ text: input }).commodityReview.hs6_candidates, null);
  }
  for (const identifier of ["Line 2", "SKU CAB-02", "Line 1 (SKU CAB-02)"]) {
    assert.deepEqual(extractHsCodes(order("Commodity", identifier + ": " + cabinet + " HS 940340")), []);
  }
});

test("a specific long-tail SKU cannot inherit the name, explicit code or local reference of another row", () => {
  const name = "304 stainless steel vacuum insulated water bottles";
  for (const other of [cabinet, cabinet + " HS 940340", "Wi-Fi routers HS 851762"]) {
    const input = order("Line 1 (SKU WB-01)", "Line 2 (SKU CAB-02): " + other).replace("Furniture parts", name);
    const result = local(input);
    assert.equal(result.commodity?.value, name);
    assert.deepEqual(extractHsCodes(input), []);
    assert.equal(result.hs6_candidates, null);
    assert.equal(suggestLocalHs6(input), null);
    assert.equal(result.hs_assessment?.source, "missing");
  }
});

test("Chinese and case-insensitive attachment headings keep the same SKU boundary in precheck", () => {
  for (const heading of ["附件：", "attachment:", "ATTACHMENT:"]) {
    const text = order("Line 1 (SKU FP-01)", "Line 2 (SKU CAB-02): " + cabinet + " HS 940340").replace("Attachment:", heading);
    const check = buildPrecheck({ text });
    assert.deepEqual(extractHsCodes(text), []);
    assert.equal(local(text).hs6_candidates, null);
    assert.equal(check.commodityReview.hs6_candidates, null);
    assert.doesNotMatch(check.modelEvidence, /CAB-02|cabinet|940340/i);
  }
});

test("a packing table with a different SKU cannot overwrite the original commodity", () => {
  const name = "304 stainless steel vacuum insulated water bottles";
  const input = order("Line 1 (SKU WB-01)", "\nCommodity | Dimensions (cm) | Cartons\nLine 2 (SKU CAB-02) Kitchen cabinet sets MDF | 10x20x30 | 2")
    .replace("Furniture parts", name);
  assert.equal(local(input).commodity?.value, name);
  assert.equal(local(input).hs6_candidates, null);
});

test("Live excludes other packing rows from model input, HS suggestions and draft permissions", async t => {
  const name = "304 stainless steel vacuum insulated water bottles";
  const input = order("Line 1 (SKU WB-01)", "Line 2 (SKU CAB-02): " + cabinet + " HS 940340").replace("Furniture parts", name);
  const requests: string[] = [];
  mockLive(t, user => {
    requests.push(user);
    return { reply_priority: "shipment", commodity: { value: "kitchen cabinet sets", evidence_text: cabinet }, hs_reference: { hs6: ["940340"] },
      draft_en: "HS code is 940340.", draft_zh: "税号为 940340。" };
  });
  for (const compliance of [false, true]) {
    const result = await post(input, "192.0.2.3", compliance);
    assert.equal(result.mode, "live");
    assert.equal(result.analysis.commodity.value, name);
    assert.equal(result.analysis.hs6_candidates, null);
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" });
  }
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.ok(request.includes(name));
    assert.doesNotMatch(request, /CAB-02|cabinet|940340/i);
  }
});

test("only the exact packing row authorizes its code", () => {
  const input = order("Line 1 (SKU FP-01)", "Line 1 (SKU FP-01): " + cabinet + " HS 9403.40.9060\nLine 2 (SKU X): Wi-Fi routers HS 851762");
  const result = local(input);
  assert.deepEqual(extractHsCodes(input).map(c => c.digits), ["9403409060"]);
  assert.equal(result.hs_assessment?.source, "explicit");
  assert.deepEqual(result.hs6_candidates?.value, ["940340"]);
  assert.equal(result.commodity_clarity?.status, "clarified_by_attachment");
});

test("a single item retains a leading HS line, including code-only and attachment-only documents", () => {
  const input = attached("PO TP-1213. HS 9403.40.9060.\n" + cabinet);
  assert.equal(local(input).commodity_clarity?.status, "clarified_by_attachment");
  assert.equal(local(input).hs_assessment?.codes[0].raw, "9403.40.9060");
  assert.deepEqual(extractHsCodes(attached("PO TP-1213. HS 940340.")).map(c => c.digits), ["940340"]);
  const files = "--- Attachment: a.txt ---\nPO TP-1213. Line 1: HS 940340\n--- Attachment: b.txt ---\nPO TP-1213. Line 2: HS 851762";
  assert.deepEqual(extractHsCodes(files).map(c => c.digits), ["940340", "851762"]);
  assert.deepEqual(local(files).hs6_candidates?.value, ["940340", "851762"]);
});

test("same PO alone cannot connect different lines, conflicting SKUs or an unresolved packing row", () => {
  const first = "Line 1 (SKU FP-01)";
  const second = "Line 2 (SKU CAB-02): " + cabinet;
  for (const [line, rows] of [
    [first, second], [first, first + ": Furniture parts\n" + second],
    [first, "Line 1 (SKU CAB-02): " + cabinet], ["Line 1", "Line 2: " + cabinet],
    ["SKU FP-01", "SKU CAB-02: " + cabinet], ["Commodity", second],
    ["Commodity", "Furniture parts\n" + cabinet], ["Commodity", "Item 1: Furniture parts; Item 2: " + cabinet],
    ["SKU FP-01", cabinet], ["第 1 项", "第2行：" + cabinet],
  ]) {
    const body = order(line, rows);
    const analysis = local(body);
    assert.equal(analysis.commodity_clarity?.status, "vague", body);
    assert.ok(analysis.warnings.some(w => w.code === "vague_commodity"));
    assert.equal(analysis.hs6_candidates, null);
    assert.equal(suggestLocalHs6(body), null);
    const check = buildPrecheck({ text: body });
    assert.ok(check.questions.some(q => q.id === "commodity-clarity" && q.en && q.zh));
  }
});

test("same SKU or line selects that product even when another SKU matches a higher-ranked reference", () => {
  for (const [line, key] of [
    ["Line 1 (SKU FP-01)", "Line 2 (SKU: fp-01)"], ["SKU FP-01", "Item Code: FP-01"],
    ["P/N FP_01", "Part No. FP_01"], ["Item 1", "No. 1"], ["#1", "第1行"], ["第 1 项", "Line 1"],
  ]) {
    const body = order(line, "Line 3 (SKU X): Wi-Fi routers\n" + key + ": " + cabinet);
    const result = local(body);
    assert.equal(result.commodity_clarity?.status, "clarified_by_attachment", body);
    assert.deepEqual(result.hs6_candidates?.value, ["940340"]);
    assert.equal(suggestLocalHs6(body)?.hs6, "940340");
    assert.match(result.commodity!.value, /kitchen cabinet/i);
  }
});

test("a wrapped description follows its SKU but not an unresolved preceding product", () => {
  const body = order("SKU FP-01", "Line 1 (SKU FP-01):\n" + cabinet);
  assert.equal(local(body).commodity_clarity?.status, "clarified_by_attachment");
  assert.equal(suggestLocalHs6(body)?.hs6, "940340");
  assert.equal(suggestLocalHs6(order("Commodity", "Furniture parts\n" + cabinet)), null);
});

test("medicine and unspecified tablets preserve the full commodity without computer guesses", () => {
  for (const name of ["ibuprofen tablets 200 mg", "vitamin C tablets 500mg", "tablets", "aspirin tablets 100mcg", "digital tablets 25 mg"]) {
    const analysis = local("Commodity: " + name);
    assert.equal(analysis.commodity?.value, name);
    assert.equal(analysis.hs6_candidates, null);
  }
});

test("only explicitly identified computers receive the tablet reference", () => {
  for (const name of ["tablet computers", "Android tablets", "平板电脑", "iPads", "tablet PCs", "LCD tablet"]) {
    assert.deepEqual(local("Commodity: " + name).hs6_candidates?.value, ["847130"], name);
  }
});

test("Live cannot restore a computer reference rejected for a medical product", async t => {
  mockLive(t, () => ({ hs_reference: { hs6: ["847130"] }, draft_en: "Please confirm the dosage." }));
  const result = await post("Commodity: ibuprofen tablets 200 mg");
  assert.equal(result.mode, "live");
  assert.equal(result.analysis.hs6_candidates, null);
});

test("JSON and multipart retain old analysis fields and strict sourcing contracts", async t => {
  const key = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  t.after(() => { if (key !== undefined) process.env.OPENAI_API_KEY = key; });
  const form = new FormData();
  form.set("text", mail);
  form.set("compliance", "true");
  form.append("files", new File([packing], "02_PL.txt", { type: "text/plain" }));
  form.append("files", new File(["PO OTHER-22. HS 123456."], "other.txt", { type: "text/plain" }));
  const response = await upload(new Request("https://tradepilot.test/api/analyze/attachment", { method: "POST", body: form }));
  assert.equal(response.status, 200);
  const withFiles = await response.json();
  assert.deepEqual(withFiles.analysis.hs6_candidates.value, ["940340"]);
  assert.equal(withFiles.analysis.commodity_clarity.status, "clarified_by_attachment");
  for (const result of [await post(mail), withFiles]) {
    for (const field of ["analysis", "draft", "risk", "ai_insights"]) assert.ok(Object.hasOwn(result, field));
    const { hs_assessment, commodity_clarity, ...legacy } = result.analysis;
    assert.ok(hs_assessment && commodity_clarity);
    InquiryAnalysisSchema.parse(legacy);
  }
  const body = "Ocean from Yantian to Savannah. 2 x 40HQ. Commodity: Steel parts. HS 7326900000.";
  const lane = deskStrategies(local(body), body, [], "2026-11-29").find(item => item.mode === "外部供应商整合模式");
  assert.ok(lane);
  assert.deepEqual(SourcingRequestSchema.parse(lane.sourcing_request).hs6_candidates, ["732690"]);
});

const multiPacking = "\n--- Attachment: 02_PL.txt ---\nPO ABC-12.\nSKU X: Laptops, 5 cartons, 120 kg\n"
  + "SKU Y: Wi-Fi routers, 10 cartons, 250 kg\nTotal: 15 cartons, 370 kg, 6 CBM";

test("whole-order inquiries retain all same-PO lines and document totals", () => {
  const text = "Please quote freight for PO ABC-12. See attached packing list." + multiPacking
    + "\n--- Attachment: other.txt ---\nPO ABC-99. SKU Z: 99 cartons, 900 kg.";
  const result = local(text);
  assert.equal(result.pieces?.value, 15);
  assert.deepEqual(result.gross_weight?.value, { amount: 370, unit: "kg" });
  assert.deepEqual(result.volume?.value, { amount: 6, unit: "cbm" });
  const evidence = buildPrecheck({ text }).modelEvidence;
  assert.match(evidence, /SKU X[\s\S]*SKU Y[\s\S]*Total: 15 cartons, 370 kg, 6 CBM/);
  assert.doesNotMatch(evidence, /ABC-99|SKU Z/);
  for (const name of ["Commodity: Furniture parts", "Commodity: ceramic mugs", "品名：陶瓷杯"]) {
    assert.equal(local("PO ABC-12. " + name + multiPacking).pieces, null);
  }
});

test("selecting the last SKU excludes document totals but a fully selected document keeps them", () => {
  for (const label of ["Total", "Grand Total", "Subtotal", "合计", "总计", "总件数", "总毛重", "总体积"]) {
    const text = "PO ABC-12. Quote SKU Y." + multiPacking.replace("Total:", label + ":");
    const result = local(text);
    assert.equal(result.pieces?.value, 10, label);
    assert.deepEqual(result.gross_weight?.value, { amount: 250, unit: "kg" }, label);
    assert.equal(result.volume, null, label);
    assert.doesNotMatch(buildPrecheck({ text }).modelEvidence, /SKU X|15 cartons|370 kg|6 CBM/, label);
  }
  const single = singlePacking("SKU Y: laptops", "SKU Y: laptops\nGrand Total: 15 cartons, 370 kg");
  assert.equal(local(single).pieces?.value, 15);
  assert.match(buildPrecheck({ text: single }).modelEvidence, /Grand Total/);
});

test("unmarked packing excludes conflicting products but retains measurements and clarification", () => {
  for (const [name, other] of [["laptops", "Network switches"], ["ceramic mugs", "Commodity: ceramic pots"], ["ceramic mugs", "Ceramic pots"]]) {
    const text = singlePacking(name, other + ", 76 cartons, 810 kg. HS 851762");
    const result = local(text);
    assert.equal(result.pieces, null);
    assert.equal(result.gross_weight, null);
    assert.deepEqual(result.hs6_candidates?.value, name === "laptops" ? ["847130"] : undefined);
    assert.doesNotMatch(buildPrecheck({ text }).modelEvidence, /switches|pots|76 cartons|851762/);
  }
  for (const prefix of ["", "Laptop, "]) {
    const result = local(singlePacking("laptops", prefix + "20 cartons, 300 kg"));
    assert.equal(result.pieces?.value, 20);
    assert.equal(result.gross_weight?.value.amount, 300);
  }
  assert.equal(local("Commodity: laptops\n--- Attachment: PL.txt ---\nTotal: 15 cartons, 370 kg.").pieces?.value, 15);
  assert.equal(local(attached(packing)).commodity_clarity?.status, "clarified_by_attachment");
});

test("each single-item attachment independently contributes its matching cargo or explicit code", () => {
  const text = singlePacking("laptops", "Laptops, 20 cartons, 300 kg").replace("PL.txt", "02_PL.txt")
    + "\n--- Attachment: 03_CI.txt ---\nPO TP-1213. Laptops HS 8471300000";
  const result = local(text);
  assert.equal(result.pieces?.value, 20);
  assert.deepEqual(result.gross_weight?.value, { amount: 300, unit: "kg" });
  assert.equal(result.hs_assessment?.source, "explicit");
  assert.equal(result.hs_assessment?.codes[0].digits, "8471300000");
  assert.match(buildPrecheck({ text }).modelEvidence, /20 cartons, 300 kg[\s\S]*8471300000/);
  const repeated = attached(packing) + "\n--- Attachment: 03_CI.txt ---\n" + packing + " HS 9403400000.";
  assert.equal(local(repeated).commodity_clarity?.status, "clarified_by_attachment");
  assert.equal(local(repeated).hs_assessment?.source, "explicit");
});

test("spaced HS 6 labels, multiline codes and three-dot HTSUS preserve the complete original", () => {
  for (const [text, digits] of [["HS 6: 630260", "630260"], ["HS 630260", "630260"],
    ["HS code:\n940340", "940340"], ["税号：\r\n  940340", "940340"], ["HTSUS 9403.40.90.60", "9403409060"]]) {
    const result = local(text);
    assert.equal(result.hs_assessment?.source, "explicit", text);
    assert.equal(result.hs_assessment?.codes[0].digits, digits, text);
    assert.deepEqual(result.hs6_candidates?.value, [digits.slice(0, 6)], text);
    assert.deepEqual(findDraftHsMentions(text), [digits], text);
  }
});

test("Live rejects unverified multiline, three-dot and declaration-context codes", async t => {
  let draft_en = "", draft_zh = "";
  mockLive(t, () => ({ reply_priority: "shipment", draft_en, draft_zh }));
  for ([draft_en, draft_zh] of [
    ["Please declare under 940340.", "请按940340申报。"],
    ["Please use HTSUS 9403.40.90.60.", "申报为 940340。"],
    ["HS code:\n940340", "税号：\n940340"],
    ["Filed under 940340.", "按 9403 申报。"],
    ["Entered under 940340.", "申报为940340。"],
  ]) {
    const result = await post(bottle, "192.0.2.10");
    assert.equal(result.mode, "live");
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" }, draft_en);
    assert.doesNotMatch(JSON.stringify(result.draft), /9403/);
  }
});

test("Live rejects spelled-out rates and modified clearance guarantees in both languages", async t => {
  let draft_en = "", draft_zh = "";
  mockLive(t, () => ({ reply_priority: "shipment", draft_en, draft_zh }));
  for ([draft_en, draft_zh] of [
    ["Your duty rate will be 25 percent.", "关税税率为百分之二十五。"],
    ["The tariff is 25 per cent.", "关税为25％。"],
    ["The tax for this shipment is 25 pct.", "关税上调两个百分点。"],
    ["We guarantee smooth customs clearance.", "保证顺利清关。"],
    ["We guarantee fast and smooth clearance.", "我们承诺快速清关。"],
  ]) {
    const result = await post(bottle, "192.0.2.11");
    assert.equal(result.mode, "live");
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" }, draft_en);
  }
});

test("shipping and quote wording never creates a vague item but generic goods still do", () => {
  for (const request of ["Please quote consolidated shipping.", "Please send a sample quote.",
    "Consolidated LCL service, sample pricing.", "Consolidated freight, sample email."]) {
    const result = local("Commodity: laptops\n" + request);
    assert.equal(result.commodity_clarity?.status, "specific", request);
    assert.deepEqual(result.hs6_candidates?.value, ["847130"]);
    assert.ok(!result.warnings.some(w => w.code === "vague_commodity"));
  }
  assert.equal(local("Commodity: electronics: laptops\nPlease quote consolidated shipping.").commodity_clarity?.status, "specific");
  for (const text of ["Commodity: consolidated", "HBL: consolidated", "Commodity: samples", "Goods: gift samples", "品名：样品"]) {
    assert.ok(local(text).warnings.some(w => w.code === "vague_commodity"), text);
  }
});

test("the first main product takes precedence over accompanying batteries and later references", () => {
  const laptops = local("Commodity: laptops with built-in lithium-ion batteries");
  assert.equal(laptops.commodity?.value, "laptops");
  assert.deepEqual(laptops.hs6_candidates?.value, ["847130"]);
  for (const text of ["lithium-ion batteries", "Li-ion batteries for laptops"]) {
    assert.deepEqual(local("Commodity: " + text).hs6_candidates?.value, ["850760"]);
  }
  for (const text of ["with a Li-ion battery, cordless drills", "installed lithium-ion batteries, cordless drills",
    "内置锂离子电池的电动手钻", "Cordless drills with integrated lithium-ion batteries"]) {
    assert.equal(suggestLocalHs6(text)?.hs6, "846721", text);
  }
  assert.equal(suggestLocalHs6("laptops and Wi-Fi routers")?.hs6, "847130");
});

test("desk session stores the reviewed result after attachment removal", () => {
  const source = readFileSync(new URL("../app/desk/workspace.tsx", import.meta.url), "utf8");
  assert.ok(/writeDeskSession\(\{[^}]*\bresult\s*,[^}]*\}\);\s*\}, \[[^\]]*\bresult\b/.test(source));
  const review = buildPrecheck({ text: mail, attachments: [] }).commodityReview;
  const restored = InquiryAnalysisSchema.parse({ ...local(attached(packing)), ...review });
  assert.equal(restored.commodity?.value, "Furniture parts");
  assert.equal(restored.commodity_clarity?.status, "vague");
  assert.equal(restored.hs6_candidates, null);
  assert.ok(restored.warnings.some(w => w.code === "vague_commodity"));
});
