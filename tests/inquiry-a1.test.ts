import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { createJiti } from "jiti";
import type { AnalysisResult } from "../lib/desk-draft";
import { parseCustomKnowledgeCards, retrieveKnowledgeContext } from "../lib/knowledge-rag";
import { analyzeLocally, completeInquiry, groundInquiryDetails, inquiryText } from "../lib/rules/inquiry-check";
import { draftInquiryReply } from "../lib/rules/inquiry-reply";
import { checkRisk } from "../lib/rules/risk-check";
import { InquiryAnalysisSchema, InquiryInputSchema, InquiryRecordSchema, InquirySampleSchema, KnowledgeCardSchema } from "../shared/schema";
import reference from "../data/freight-reference-kb.json";

const samples = InquirySampleSchema.array().parse(JSON.parse(readFileSync("data/inquiries/samples.json", "utf8")));
const getSample = (id: string) => samples.find((sample) => sample.id === id)!;
const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
});
const { POST: analyze } = await jiti.import<typeof import("../app/api/analyze/route")>("../app/api/analyze/route");
const { safeCustomerText } = await jiti.import<typeof import("../lib/llm")>("../lib/llm");

test("payment-risk training sample uses a reserved free-mail domain and stays high risk", () => {
  const sample = getSample("payment-change");
  for (const entry of samples) assert.doesNotMatch(JSON.stringify(entry), /@gmail\.com\b/i, entry.id);
  assert.equal(sample.from, "Northstar Retail Group Finance <northstar.retail.ap-demo@freemail.example>");
  const risk = checkRisk(sample);
  assert.equal(risk.level, "high");
  assert.ok(risk.findings.some(({ code }) => code === "free_mail_impersonation"));
  const gmail = checkRisk({ ...sample, from: "Example Finance <risk-test@gmail.com>" });
  assert.ok(gmail.findings.some(({ code }) => code === "free_mail_impersonation"));
});

const istPacking = [
  "广州货好，目的地 IST。请核查运输方案。",
  "11 Pallets / 15.92 CBM / 2020 kg",
  "140 114 104 CM * 8 PALLETS",
  "140 114 80 CM * 2 PALLETS",
  "140 114 70 CM * 3 PALLETS",
  "140 114 75 CM * 2 PALLETS",
  "140 114 83 CM * 1 PALLET",
].join("\n");
const delPacking = "深圳到DEL，电子料普货，42箱，60×40×30cm，1000kgs，3CBM。请优先查询直飞航班、舱位和价格。";

test("IST pallet rows retain counts and flag incompatible header figures without inferring air", () => {
  const analysis = analyzeLocally({ body: istPacking });
  assert.equal(analysis.transport_mode, null);
  assert.equal(analysis.dimensions, null);
  assert.equal(analysis.pieces?.value, 11);
  assert.equal(analysis.volume?.value.amount, 15.92);
  assert.deepEqual(analysis.dimension_groups?.map(({ value }) => value.pieces), [8, 2, 3, 2, 1]);
  assert.ok(analysis.dimension_groups?.every(({ evidence_text }) => istPacking.includes(evidence_text)));
  const warning = analysis.warnings.find(({ code }) => code === "packing_mismatch");
  assert.match(warning?.message ?? "", /16.*22\.90.*11.*15\.92/);
  assert.ok(warning?.evidence_text && istPacking.includes(warning.evidence_text));
  assert.match(draftInquiryReply(analysis, "compliance").en.split("\n- ")[1], /16.*22\.90.*11.*15\.92/);
});

test("DEL direct-flight request acknowledges declared general cargo and checks special handling", () => {
  const analysis = analyzeLocally({ body: delPacking });
  assert.equal(analysis.transport_mode?.value, "air");
  assert.equal(analysis.pol?.value, "SZX");
  assert.deepEqual(analysis.pod?.value, ["DEL"]);
  assert.ok(analysis.quote_requests?.value.includes("direct_flight"));
  assert.match(analysis.quote_requests?.evidence_text ?? "", /直飞航班/);
  assert.ok(analysis.missing_fields.includes("无线、锂电池及磁性属性"));
  assert.ok(!analysis.warnings.some(({ code }) => code === "packing_mismatch"));
  const rounded = analyzeLocally({ body: "空运深圳到 DEL，2 托，3 CBM\n120 100 125 CM * 1 PALLET\n120 100 127 CM * 1 PALLET" });
  assert.equal(rounded.dimension_groups?.length, 2);
  assert.ok(!rounded.warnings.some(({ code }) => code === "packing_mismatch"));
  const draft = draftInquiryReply(analysis);
  assert.match(draft.zh, /直飞航班与舱位.*中转备选/);
  assert.match(draft.zh, /客户声明的普货.*电池.*磁性.*无线/);
  assert.doesNotMatch(draft.zh, /FCC|ISF/);
  assert.match(draft.en, /÷6000/);
  const volumetric = analyzeLocally({ body: "EXW Guangzhou to IST. Total: 11 pallets, 2020 kg, 15.92 cbm." });
  assert.match(draftInquiryReply(volumetric).en, /2653\.34 kg chargeable by air \(÷6000\)/);
});

test("model drafts retain reproducible IST and DEL calculations and mirror customer checks", async t => {
  const previousKey = process.env.OPENAI_API_KEY;
  const previousUrl = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_API_KEY = "fixture-packing-test";
  process.env.OPENAI_BASE_URL = "https://api.deepseek.com";
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    if (previousUrl === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = previousUrl;
  });
  const delQuestion = "请确认货物是否含电池、磁性部件或无线功能。";
  const fixtures = [
    {
      source: istPacking,
      en: "The first group measures 1.660 cbm per pallet, with 13.279 cbm for that group. All groups add up to 16 pallets and 22.90 cbm. If shipped by air, the detail volume suggests about 3824 kg at 1:167. The density from the header is about 127 kg/m³.",
      zh: "第一组每托约 1.660 cbm，小计 13.279 cbm。明细共 16 托、22.90 cbm。若走空运，按明细体积和 1:167 估算约 3824 kg，抬头数据的货物密度约 127 kg/m³。",
    },
    {
      source: delPacking,
      en: "We'll check nonstop flights, space and rates, with a connecting option for comparison. Each carton is 0.072 cbm, for 3.024 cbm in total, 0.024 cbm or about 0.8% above the declaration. The volumetric weight is about 505 kg at 1:167. The 1000 kg gross weight remains the estimated chargeable weight, with an average of 23.81 kg per carton. Please confirm whether the general cargo contains batteries, magnetic parts or wireless functions.",
      zh: "优先核查直飞航班、舱位与运价，并提供中转对比。每箱 0.072 cbm，复算共 3.024 cbm，与口报相差 0.024 cbm，约 0.8%。按 1:167 估算泡重约 505 kg，预估计费重以实重 1000 kg 为准，平均每箱 23.81 kg。暂按声明的普货核查。" + delQuestion,
    },
  ];
  let flatten = false;
  const upstream = t.mock.method(globalThis, "fetch", async (_url: string, request: RequestInit) => {
    const { messages } = JSON.parse(String(request.body));
    const fixture = fixtures.find(({ source }) => messages[1].content.includes(source));
    assert.ok(fixture);
    const ist = fixture.source === istPacking;
    if (ist) assert.match(messages[0].content, /First clarification before any quote.*16.*22\.90/);
    const content = JSON.stringify({
      draft_en: fixture.en + (flatten ? " The pallets are each measuring 140 × 114 × 104 cm." : ""),
      draft_zh: fixture.zh,
      ...(ist ? {
        transport_mode: { value: "air", evidence_text: "IST" },
        dimensions: { value: { length: 140, width: 114, height: 104, unit: "cm" }, evidence_text: "140 114 104 CM" },
      } : {}),
      ai_insights: {
        score: 75, dimensions: { completeness: 20, timing: 15, intent: 20, compliance: 20 },
        profile_label: "询价", strategy_tip: "核对货况", customer_questions: [delQuestion, "请提供 MSDS。"],
      },
    });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
  });
  for (const [i, fixture] of fixtures.entries()) {
    const response = await analyze(new Request("https://tradepilot.test/api/analyze", {
      method: "POST", headers: { "X-Real-IP": "192.0.2." + (91 + i) }, body: JSON.stringify({ text: fixture.source }),
    }));
    const result: AnalysisResult = await response.json();
    assert.equal(result.draft_source, "ai", result.draft.en);
    assert.match(result.draft.en, new RegExp(i === 0 ? "16 pallets and 22[.]90 cbm.*3824.*127" : "0[.]072 cbm.*3[.]024 cbm.*505"));
    assert.ok(result.draft.zh.includes(fixture.zh));
    if (i === 0) {
      assert.equal(result.analysis.transport_mode, null);
      assert.equal(result.analysis.dimensions, null);
      assert.ok(result.draft.zh.startsWith("明细合计"));
      assert.match(result.ai_insights!.customer_questions[0], /16.*22\.90.*11.*15\.92/);
    } else assert.deepEqual(result.ai_insights?.customer_questions, [delQuestion]);
  }
  flatten = true;
  const phrased = await postInquiry(istPacking);
  assert.equal(phrased.draft_source, "ai");
  assert.match(phrased.draft.en, /each measuring 140 × 114 × 104 cm/);
  assert.equal(upstream.mock.callCount(), 3);
});

test("LLM-first retains both drafts for packing and transport warnings and allows reasoning and date proposals", async t => {
  const cases = [
    [
      istPacking + "\nHS 8504",
      "packing_mismatch",
      "The difference is 5 pallets, or 44%. The first two lines total 10 pallets and 15.83 cbm. I suggest checking December 10 as a possible option and allowing 3-5 days for booking.",
      "相差 5 托，约 44%。前两行合计 10 托、15.83 cbm。建议提前 3-5 天准备订舱，预留 2-3 个工作日，可参考 HS 8504 并核实归类。",
    ],
    [
      "Please quote air freight from SZX to DXB.\nPacking List:\nOcean freight shipment. 20 cartons, 150 kg.",
      "transport_conflict",
      "Please confirm whether to ship the 20 cartons (150 kg gross, averaging 7.5 kg per carton) by air or ocean. I suggest checking December 10 and allowing 3-5 days.",
      "请确认这批 20 箱、总毛重 150 kg（平均每箱 7.5 kg）货物走空运还是海运。建议预留 2-3 个工作日准备。",
    ],
    [
      "Please quote ocean freight from Shanghai to Los Angeles. Total: 1 carton, 20 kg, 20 CBM. HS 8504.",
      "packing_confirmation",
      "Please double-check the packing totals of 1 carton, 20 kg, and 20 cbm (about 3340 kg if estimated at 1:167). Allow 3-5 days for confirmation.",
      "请复核 1 箱、20 kg 却有 20 cbm 的货况数据（按 1:167 折算约 3340 kg），建议参考 HS 8504 并预留 2-3 个工作日。",
    ],
  ] as const;
  const ask = mockDeskDraft(t, text => {
    const normalized = text.replace(/\s+/g, " ");
    const item = cases.find(([source]) => normalized.includes(source.replace(/\s+/g, " ")));
    return item ? { draft_en: item[2], draft_zh: item[3], pieces: "invalid structured field" } : {};
  });
  for (const [text, warning, en, zh] of cases) {
    const result = await ask(text);
    assert.ok(result.analysis.warnings.some(({ code }) => code === warning), warning);
    assert.equal(result.draft_source, "ai", warning);
    assert.deepEqual(result.draft_sources, { en: "ai", zh: "ai" }, warning);
    assert.ok(result.draft.en.includes(en), result.draft.en);
    assert.ok(result.draft.zh.includes(zh), result.draft.zh);
  }
});

test("LLM-first keeps the safe language and falls back only for missing text or hard red lines", async t => {
  const text = "Please quote air freight from SZX to DXB.";
  const safeEn = "Could you send the cargo details so I can check the available options?";
  const safeZh = "您好，请提供货况信息，我会核查舱位。";
  let drafts: Record<string, unknown> = { draft_zh: safeZh };
  const ask = mockDeskDraft(t, () => drafts);
  const fallback = draftInquiryReply(analyzeLocally({ body: text }));
  for (const unsafe of [undefined, "The cost_floor is USD 1,950.", "Use supplier_code SUP-12.",
    "Internal approval code APP-99.", "synthetic-llm-first-key", "synthetic-llm-first-ke&#121;", "Our rate is USD 2,200.", "Space is locked.",
    "Our indicative rate is USD 500, subject to confirmation.", "We noted 10 cbm.", "We'll check this shipment of 999 kg."]) {
    drafts = { draft_en: unsafe, draft_zh: safeZh };
    const result = await ask(text);
    assert.equal(result.draft_source, "ai", unsafe);
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "ai" }, unsafe);
    assert.ok(result.draft_fallback_reasons?.en, unsafe);
    assert.equal(result.draft_fallback_reasons?.zh, undefined, unsafe);
    assert.equal(result.draft_fallback_reason, undefined, unsafe);
    assert.equal(result.draft.en, fallback.en, unsafe);
    assert.ok(result.draft.zh.includes(safeZh), unsafe);
  }
  drafts = { draft_en: safeEn, draft_zh: "审批内码 APP-66。", ai_insights: { cost_floor: "123" }, unknown: "supplier_code" };
  const reversed = await ask(text);
  assert.deepEqual(reversed.draft_sources, { en: "ai", zh: "rule_fallback" });
  assert.ok(reversed.draft_fallback_reasons?.zh);
  assert.ok(reversed.draft.en.includes(safeEn));
  assert.equal(reversed.draft.zh, fallback.zh);
  for (const [unsafe, reason, source = text] of [
    ["Use supplier_code SUP-12.", /泄露/],
    ["Our rate is USD 2,200.", /报价/],
    ["Space is locked.", /承诺/],
    ["The vessel will depart on December 10.", /承诺/, text + " Cargo details: 4 cartons."],
    ["We noted 20 cartons.", /货况/],
  ] as const) {
    drafts = { draft_en: unsafe };
    const result = await ask(source);
    assert.equal(result.draft_source, "rule_fallback", unsafe);
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" }, unsafe);
    assert.deepEqual(result.draft, draftInquiryReply(analyzeLocally({ body: source })));
    assert.match(result.draft_fallback_reason ?? "", reason);
    assert.ok(!result.draft.en.includes(unsafe));
  }
});

test("structured fields require matching units or terminal evidence before merging", async t => {
  const source = "12 cartons";
  const ask = mockDeskDraft(t, () => ({
    transport_mode: { value: "ocean", evidence_text: source },
    pieces: { value: 12, evidence_text: source },
    gross_weight: { value: { amount: 12, unit: "kg" }, evidence_text: source },
    volume: { value: { amount: 12, unit: "cbm" }, evidence_text: source },
    dimensions: { value: { length: 12, width: 12, height: 12, unit: "cm" }, evidence_text: source },
    pol: { value: "SZX", evidence_text: source },
    pod: { value: ["LAX"], evidence_text: source },
  }));
  const { analysis } = await ask(source);
  assert.equal(analysis.transport_mode, null);
  assert.equal(analysis.pieces?.value, 12);
  assert.equal(analysis.gross_weight, null);
  assert.equal(analysis.volume, null);
  assert.equal(analysis.dimensions, null);
  assert.equal(analysis.pol, null);
  assert.equal(analysis.pod, null);
  assert.ok(analysis.missing_fields.includes("总毛重及单位"));
  assert.ok(analysis.missing_fields.includes("起运港／机场"));
  assert.ok(analysis.missing_fields.includes("目的港／机场"));
});

test("per-language draft cargo check rejects 999 kg in English while preserving verified Chinese conversion", async t => {
  const source = "Please quote air freight from SZX to LAX, 50 kg.";
  const zh = "您好，已记录深圳 SZX 至洛杉矶 LAX 的 50 kg（约合 110.23 lb、0.05 吨）货物，我们会尽快核查运价与舱位。";
  const ask = mockDeskDraft(t, () => ({
    draft_en: "Thank you for your inquiry from SZX to LAX. We noted 999 kg gross.",
    draft_zh: zh,
  }));
  const fallback = draftInquiryReply(analyzeLocally({ body: source }));
  const result = await ask(source);
  assert.equal(result.mode, "live");
  assert.equal(result.draft_source, "ai");
  assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "ai" });
  assert.match(result.draft_fallback_reasons?.en ?? "", /货况数字/);
  assert.equal(result.draft_fallback_reasons?.zh, undefined);
  assert.equal(result.draft_fallback_reason, undefined);
  assert.equal(result.draft.en, fallback.en);
  assert.doesNotMatch(result.draft.en, /999\s*kg/);
  assert.ok(result.draft.zh.includes(zh));
});

test("model draft cargo numbers stay in the units that the evidence supports", async t => {
  let draft_en = "";
  let draft_zh = "";
  const ask = mockDeskDraft(t, () => ({ draft_en, draft_zh }));
  for (const [source, badEn, badZh] of [
    ["12 cartons.", "We noted 12 kg gross.", "已记录 12 公斤毛重。"],
    ["12 cartons, 50 kg.", "We noted 50 lb gross.", "已记录 999 公斤毛重。"],
    ["12 cartons, 50 kg.", "We noted 12 cbm.", "已记录 50 方。"],
  ]) {
    draft_en = badEn;
    draft_zh = badZh;
    const result = await ask("Please quote air freight from SZX to LAX. " + source);
    assert.deepEqual(result.draft_sources, { en: "rule_fallback", zh: "rule_fallback" });
  }
});

const almatyInquiry = [
  "Please quote EXW China - Almaty.",
  "Invoice 9400241137, value: 5,302.84 USD.",
  "(размеры в mm)",
  "1. 1 package 430 x 430 x 270",
  "2. 1 package 800 x 700 x 350",
  "3. 1 package 800 x 700 x 450",
  "4. 1 package 800 x 780 x 501",
  "5. 1 package 900 x 900 x 350",
  "In total 5 package / 637kg gross weight / 1,1 m3",
  "package #1~4   No. 9 WenZhu Road, Wuxi, Jiangsu, China",
  "package #5   No.3 Tiangang Road, Wuxi, Jiangsu, China",
].join("\n");
const karachiInquiry = (port: string, each: number) =>
  `Please quote from ${port} to Karachi. 5*40, ${each} kgs / cntr. Can you check 24/07 lal cutoff?`;

test("EXW Wuxi–Almaty preserves both collection points and metric packing totals", () => {
  const analysis = analyzeLocally({ body: almatyInquiry });
  assert.equal(analysis.transport_mode, null);
  assert.deepEqual(analysis.volume?.value, { amount: 1.1, unit: "cbm" });
  assert.deepEqual(analysis.gross_weight?.value, { amount: 637, unit: "kg" });
  assert.equal(analysis.dimension_groups?.length, 5);
  assert.deepEqual(analysis.dimension_groups?.[0].value, { pieces: 1, length: 43, width: 43, height: 27, unit: "cm" });
  assert.equal(analysis.destination_location?.value, "Almaty");
  const pickup = analysis.pickup_location!;
  assert.match(pickup.value, /WenZhu Road, Wuxi[\s\S]*Tiangang Road, Wuxi/);
  assert.ok(almatyInquiry.includes(pickup.evidence_text));
  assert.ok(!analysis.missing_fields.some(field => ["单件尺寸及单位", "提货地址", "总毛重及单位"].includes(field)));
  const draft = draftInquiryReply(analysis);
  assert.match(draft.en, /air freight, road freight, or rail/);
  assert.match(draft.zh, /空运、卡航陆运或铁运/);
  assert.doesNotMatch(draft.en, /ocean freight or air freight|by ocean LCL/);
  assert.match(retrieveKnowledgeContext(almatyInquiry), /\[KB-Airport\] ALA.*Almaty/);
  const mixedUnits = analyzeLocally({ body: "(dimensions in mm)\n1. 1 package 430 x 430 x 270\n2. 1 package 43 x 43 x 27 cm" });
  assert.deepEqual(mixedUnits.dimension_groups?.[0].value, mixedUnits.dimension_groups?.[1].value);
});

test("Karachi FCL inquiries separate box size, package count and per-container gross weight", () => {
  for (const [port, each, total] of [["Qingdao", 26_000, 130_000], ["Ningbo", 24_000, 120_000]] as const) {
    const body = karachiInquiry(port, each);
    const analysis = analyzeLocally({ body });
    assert.equal(analysis.transport_mode?.value, "ocean");
    assert.equal(analysis.ocean_load?.value, "fcl");
    assert.equal(analysis.pieces, null);
    assert.deepEqual(analysis.container, { value: { quantity: 5, unit_type: "40'（GP/HQ 待确认）" }, evidence_text: "5*40" });
    assert.deepEqual(analysis.gross_weight?.value, { amount: total, unit: "kg" });
    assert.ok(body.includes(analysis.gross_weight!.evidence_text));
    assert.ok(!analysis.missing_fields.includes("整柜或拼箱"));
    for (const priority of ["shipment", "compliance"] as const) {
      const draft = draftInquiryReply(analysis, priority);
      assert.match(draft.en, new RegExp(`5 × 40'.*${each} kg.*${total} kg`));
      assert.match(draft.en, /40'GP.*40'HQ/);
      assert.match(draft.en, /payload.*VGM/);
      assert.doesNotMatch(draft.en, /packages/);
      assert.equal(draft.en.split("\n- ").length, draft.zh.split("\n- ").length);
      assert.match(draft.en, /24\/07.*CY cut-off.*ETD.*lal/);
    }
  }
  const explicit = analyzeLocally({ body: "Ocean freight: 2x40HC and 120 kg / carton." });
  assert.equal(explicit.container?.value.unit_type, "40HQ");
  assert.equal(explicit.gross_weight, null);
  assert.equal(analyzeLocally({ body: "Ocean freight: 26,000 kgs / cntr." }).gross_weight, null);
  assert.equal(analyzeLocally({ body: "Please quote. 5*40 x 50 x 60 cm." }).container, null);
  assert.equal(analyzeLocally({ body: "Cargo ready on 2/20." }).container, null);
  assert.equal(analyzeLocally({ body: "Please quote for 2x20 ft." }).container?.value.unit_type, "20'（GP/HQ 待确认）");
  const attached = { body: "Ocean freight, 5×40'.\n--- Attachment: packing.txt ---\n26,000 kg / container." };
  const attachedWeight = analyzeLocally(attached).gross_weight!;
  assert.equal(attachedWeight.value.amount, 130_000);
  assert.ok(attached.body.includes(attachedWeight.evidence_text));
  const context = retrieveKnowledgeContext("Ocean freight to Karachi, PKKHI or Port Qasim PKQAS.");
  assert.match(context, /\[KB-Seaport\] PKKHI.*PKQAS/);
  assert.match(context, /\[KB-Seaport\] PKQAS.*Port Qasim/);
});

test("draft guard admits evidenced invoice value and equivalent dates while rejecting price and fabricated dates", () => {
  for (const draft of ["Value USD 5,302.84", "Invoice value: 5,302.84 USD", "申报价值为 5,302.84 美元。"]) {
    assert.equal(safeCustomerText(draft, almatyInquiry), true, draft);
  }
  for (const draft of ["Our rate is USD 2,200.", "USD 5/kg", "Value USD 5,302.84 per container.", "Invoice value USD 5,302.85.", "Our rate is USD 5,302.84.", "Value USD 5,302.84. Our rate is USD 2,200.", "Invoice USD 5,302.84 for freight."]) {
    assert.equal(safeCustomerText(draft, almatyInquiry), false, draft);
  }
  for (const date of ["July 24", "Jul 24", "24 July", "7月24日", "7月24号"]) {
    assert.equal(safeCustomerText(date, "24/07 lal cutoff"), true, date);
  }
  assert.equal(safeCustomerText("March 4 or April 3?", "03/04"), true);
  assert.equal(safeCustomerText("December 10", "Please check the cutoff"), false);
  assert.equal(safeCustomerText("2027-07-24", "2026-07-24"), false);
  assert.equal(safeCustomerText("Invoice value USD 5,302.84", "That is not the cargo value: USD 5,302.84"), false);
});

test("mock DeepSeek preserves bilingual drafts with grounded conversions, invoice value and cut-off dates", async (t) => {
  const cases = [
    {
      text: almatyInquiry + "\nHS code 9400.11",
      en: "We noted invoice 9400241137 and cargo value USD 5,302.84. For the two Wuxi pickups, can you confirm whether one truck can consolidate both? Total gross: 637 kg and declared volume: 1.1 cbm. The first package is 43 × 43 × 27 cm. The dimensions give 1.094 cbm, or about 183 kg volumetric at 1:167. Please verify HS code 9400.11.",
      zh: "已记录发票 9400241137、申报货值 5,302.84 美元、整票毛重 637 kg 和申报体积 1.1 cbm。无锡两点提货能否一车集拼？首件尺寸为 43 × 43 × 27 cm。复算体积为 1.094 cbm，按 ÷6000 计算的泡重约 183 kg。",
      container: null,
    },
    ...([["Qingdao", 26_000, "130,000", 130], ["Ningbo", 24_000, "120,000", 120]] as const).map(([port, each, total, tonnes]) => ({
      text: karachiInquiry(port, each),
      en: `We noted 5 × 40' containers with ${each} kg each, ${total} kg (${tonnes} tonnes) total. For 24 July, is that the CY cut-off or ETD, and which carrier or service does lal mean? Please confirm 40GP/40HQ and verify the payload and VGM.`,
      zh: `已记录 5 × 40 英尺柜，每柜 ${each} kg，整票毛重 ${total} kg。7月24日指 CY 截关还是 ETD？请确认 lal 对应的承运人和 40GP/40HQ，并核对载重与 VGM。`,
      container: { value: { quantity: 5, unit_type: "40HQ" }, evidence_text: "5*40" },
    })),
  ];
  const previousKey = process.env.OPENAI_API_KEY;
  const previousUrl = process.env.OPENAI_BASE_URL;
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    if (previousUrl === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = previousUrl;
  });
  process.env.OPENAI_API_KEY = "fixture-deepseek-key";
  process.env.OPENAI_BASE_URL = "https://api.deepseek.com";
  const mocked = t.mock.method(globalThis, "fetch", async (_url: string, request: RequestInit) => {
    const { messages } = JSON.parse(String(request.body));
    const fixture = cases.find(({ text }) => messages[1].content.includes(text));
    assert.ok(fixture);
    assert.match(messages[0].content, /Preliminary local hints \(verify against the raw inquiry first/);
    const content = JSON.stringify({
      draft_en: fixture.en, draft_zh: fixture.zh, container: fixture.container,
      ...(fixture.container ? { pieces: { value: 5, evidence_text: "5*40" } } : {}),
    });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
  });
  for (const [index, fixture] of cases.entries()) {
    const response = await analyze(new Request("https://tradepilot.test/api/analyze", {
      method: "POST",
      headers: { "x-forwarded-for": `192.0.2.${61 + index}` },
      body: JSON.stringify({ text: fixture.text }),
    }));
    const result = await response.json() as AnalysisResult;
    assert.equal(result.mode, "live");
    assert.ok(result.draft.en.includes(fixture.en), result.draft.en);
    assert.ok(result.draft.zh.includes(fixture.zh), result.draft.zh);
    if (fixture.container) {
      assert.equal(result.analysis.pieces, null);
      assert.equal(result.analysis.container?.value.unit_type, "40'（GP/HQ 待确认）");
    }
  }
  assert.equal(mocked.mock.callCount(), cases.length);
});

test("freight reference includes the source carrier lists, terms and compatibility codes", () => {
  assert.deepEqual(reference.ocean_carriers.map(({ rank }) => rank), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.ok(reference.ocean_carriers.every(({ as_of }) => as_of === "2026-12-06"));
  const airlineCodes = "CA CK CZ O3 CF Y8 HT GI JG YG MU KY 3U MF ZH SC FM D0 QY FX 5X 5Y CV LH CX KE KJ LD KZ CI BR EK QR TK EY ET SV AF KL SQ";
  assert.equal(reference.airlines.map(({ iata }) => iata).join(" "), airlineCodes);
  assert.equal(reference.airlines.find(({ iata }) => iata === "KJ")?.code_collision, true);
  assert.equal(reference.incoterms.filter(({ nonstandard }) => !nonstandard).map(({ code }) => code).join(" "), "EXW FCA FAS FOB CPT CIP CFR CIF DAP DPU DDP");
  assert.equal(reference.incoterms.filter(({ nonstandard }) => nonstandard).length, 6);
  assert.equal(new Set(reference.airports.map(({ iata }) => iata)).size, reference.airports.length);
  for (const code of "PVG SHA PEK PKX CTU TFU JFK EWR LGA LAX ONT DXB DWC LHR LGW STN NRT HND ICN GMP".split(" ")) {
    assert.equal(reference.airports.find(({ iata }) => iata === code)?.multi_airport_city, true, code);
  }
  for (const [modern, legacy] of [["CNSHG", "CNSHA"], ["CNNBG", "CNNGB"], ["CNSZP", "CNSZX"], ["CNQDG", "CNTAO"], ["CNDAG", "CNDLC"], ["CNXMG", "CNXMN"]]) {
    assert.ok(reference.seaports.find(({ locode }) => locode === modern)?.legacy_aliases?.includes(legacy), legacy);
  }
  assert.deepEqual(reference.seaports.filter(({ locode }) => ["VNSGN", "VNCLI", "VNTOT", "VNCMT"].includes(locode ?? "")).length, 4);
});

test("RAG prioritizes complete freight facts and keeps US-only cards out of other lanes", () => {
  const air = retrieveKnowledgeContext("FOB Shanghai airport to MCT via 5Y or KJ. Can you check FCC and ISF 10+2 applicability?");
  assert.ok(air.startsWith("[KB-Incoterm] FOB Airport"));
  assert.match(air, /保留原文，不自动改写为 FCA/);
  assert.match(air, /\[KB-Airport\] MCT .*Muscat/);
  assert.match(air, /\[KB-Airline\] 5Y Atlas Air/);
  assert.match(air, /\[KB-Airline\] KJ AIRZETA/);
  assert.doesNotMatch(air, /ISF 10\+2|\bFCC\b|\[KB-Airport\] CAN/);
  const ocean = retrieveKnowledgeContext("SEA FREIGHT from CNSHA to VNSGN / Cai Mep using MSC. No ISF 10+2.");
  assert.match(ocean, /\[KB-Seaport\] CNSHG.*CNSHA/);
  assert.match(ocean, /\[KB-Seaport\] VNSGN/);
  assert.match(ocean, /\[KB-Seaport\] VNTOT .*Cai Mep/);
  assert.match(ocean, /\[KB-Carrier\] MSC Mediterranean Shipping Company/);
  assert.doesNotMatch(ocean, /ISF 10\+2|\bFCC\b/);
  assert.match(retrieveKnowledgeContext("CIF Air to DUB. Check KJ* KlasJet and D0."), /^\[KB-Incoterm\] CIF Air[\s\S]*\[KB-Airline\] D0[^\n]*数字零[\s\S]*\[KB-Airline\] KJ\* KlasJet/);
  assert.doesNotMatch(retrieveKnowledgeContext("Please quote IN or AT the airport."), /\[KB-Airline\]/);
  assert.match(retrieveKnowledgeContext("Ocean freight to USLAX: ISF 10+2 and AMS"), /ISF 10\+2/);
});

test("RAG reserves space for exact hits before card text and accepts longer user cards", () => {
  const cards = parseCustomKnowledgeCards([{ id: "fixture", title: "MCT terminal details", summary: "MCT handover check", content: "MCT cargo. " + "x".repeat(3500), tags: ["MCT"] }]);
  assert.equal(cards.length, 1);
  assert.match(retrieveKnowledgeContext("MCT", cards), /MCT terminal details/);
  const context = retrieveKnowledgeContext("MSC 5Y KJ VNSGN Cai Mep FOB Shanghai airport MCT", cards, 980);
  assert.ok(context.length <= 980);
  for (const fact of ["FOB Airport", "MSC", "5Y", "KJ", "VNSGN", "Cai Mep", "MCT"]) {
    assert.ok(context.split("\n").some(line => line.startsWith("[KB-") && line.includes(fact)), fact);
  }
});

test("local rules supplement only explicit mode-appropriate route codes with original evidence", () => {
  const air = analyzeLocally({ body: "Air freight from EHU to HEL. 40 kg." });
  assert.deepEqual(air.pol, { value: "EHU", evidence_text: "EHU" });
  assert.deepEqual(air.pod, { value: ["HEL"], evidence_text: "HEL" });
  const ocean = analyzeLocally({ body: "Ocean freight\nPOL: CNSHG\nPOD: VNTOT" });
  assert.deepEqual(ocean.pol, { value: "CNSHG", evidence_text: "CNSHG" });
  assert.deepEqual(ocean.pod, { value: ["VNTOT"], evidence_text: "VNTOT" });
  const noMode = analyzeLocally({ body: "EXW EHU to HEL, please quote." });
  assert.equal(noMode.pol, null);
  assert.equal(noMode.pod, null);
  assert.equal(analyzeLocally({ body: "Air freight from TFU to HEL." }).pol, null);
  assert.equal(analyzeLocally({ body: "Air freight from EHU to NYC. Check HEL connections." }).pol, null);
  assert.equal(analyzeLocally({ body: "Air freight from EHU to HEL. Packing list: marked as ocean freight." }).pol, null);
  assert.equal(analyzeLocally({ body: "Ocean freight from CNSHA to USLAX." }).pol?.value, "CNSHA");
});

test("hub has seven valid aggregate cards and unique ids", () => {
  const cards = KnowledgeCardSchema.array().parse(JSON.parse(readFileSync("data/cards.json", "utf8")));
  assert.equal(cards.length, 54);
  assert.equal(new Set(cards.map(({ id }) => id)).size, cards.length);
  assert.deepEqual(cards.filter(({ id }) => id.startsWith("kb-")).map(({ id }) => id), [
    "kb-ocean-carriers-top20", "kb-airlines-cargo-40", "kb-airports-cn-us-eu", "kb-airports-asia-me-global",
    "kb-seaports-global-clusters", "kb-incoterms-2020-matrix", "kb-incoterms-nonstandard-fees",
  ]);
  assert.ok(cards.filter(({ id }) => id.startsWith("kb-")).every(({ content }) => content.includes("\n\n")));
});

test("compliance cards keep legal references and settlement examples separate from live inquiries", () => {
  const cards = KnowledgeCardSchema.array().parse(JSON.parse(readFileSync("data/cards.json", "utf8")));
  const added = cards.filter(c => c.id.startsWith("trade-"));
  assert.equal(added.length, 25);
  assert.equal(cards.filter(c => c.tags.includes("出海合规")).length, 26);
  assert.ok(added.every(c => c.source_type === "system" && c.official_url?.startsWith("https://") && c.content.length <= 360));
  const cases = added.filter(c => c.id.startsWith("trade-case-"));
  assert.equal(cases.length, 3);
  assert.ok(cases.every(c => new URL(c.official_url!).hostname === "ofac.treasury.gov" && c.content.includes("和解")));
  assert.match(retrieveKnowledgeContext("美国 DDP 到门，没有进口商"), /谁担任 IOR/);
  assert.match(retrieveKnowledgeContext("欧盟 ICS2 申报 MRN"), /拿到 MRN/);
  assert.match(retrieveKnowledgeContext("中国出口磁性材料"), /磁性材料要办出口许可/);
  assert.doesNotMatch(retrieveKnowledgeContext("DDP to Hamburg, Germany"), /谁担任 IOR|先问哪几句/);
  assert.doesNotMatch(retrieveKnowledgeContext("美国海运共用集装箱，最低报价？"), /低报货值|进口商抬头|美国进口估价/);
  assert.match(retrieveKnowledgeContext("USA - please declare a lower value"), /低报货值/);
  assert.doesNotMatch(retrieveKnowledgeContext("美国 OFAC Pegasus Fracht Key Holding 急单"), /175,015|1,610,775|608,825/);
});

const iorCard = /谁担任 IOR/;
const euEnsCard = /谁提交 ICS2 数据/;
const euMrnCard = /拿到 MRN/;
const falseValueCard = /客户要求低报货值/;
const usValuationCard = /美国进口估价/;
const outOfScopeUs = /谁担任 IOR|先问哪几句|美国进口估价|ISF 10\+2 申报/;
const ragPr30Cases = [
  { name: "US origin is not US import", text: "DDP New York → Hamburg, Germany. Do we need an importer? Please verify ISF 10+2.", absent: [outOfScopeUs] },
  { name: "GB-only UK declarations are not EU ICS2", text: "Imports to London only. UK MRN and GB EORI are available.", absent: [euEnsCard, euMrnCard] },
  { name: "generic declaration acronyms do not establish jurisdiction", text: "Check the MRN, EORI, ENS and DNL. Destination pending.", absent: [euEnsCard, euMrnCard] },
  { name: "US destination supports IOR", text: "Ocean freight from Shanghai to New York. DDP. Please confirm the importer.", present: [iorCard] },
  { name: "US origin does not override the named import country", text: "POD: USNYC\nCountry of import: United Kingdom. DDP, check IOR.", absent: [iorCard] },
  { name: "EU destination supports ENS and MRN", text: "From New York to Hamburg, Germany. Please verify ENS and MRN.", present: [euEnsCard, euMrnCard], absent: [iorCard] },
  { name: "explicit ICS2 is enough when nothing contradicts it", text: "ICS2 filing submitted; check our MRN.", present: [euEnsCard, euMrnCard] },
  { name: "EU transit is distinct from UK declarations", text: "China to London via Rotterdam. Please verify EU ENS, UK MRN and GB EORI.", present: [euEnsCard], absent: [euMrnCard] },
  { name: "confirmed EU entry is not negated by UK final delivery", text: "Destination: London, UK. EU first entry: Rotterdam, then London. Please check EU ENS and EU MRN.", present: [euEnsCard, euMrnCard] },
  { name: "Northern Ireland is not GB-only", text: "Great Britain to Belfast, Northern Ireland. ICS2 filing, MRN.", present: [euEnsCard, euMrnCard] },
  { name: "UK-only not using ICS2", text: "DDP to London, UK. We do not use ICS2; GB EORI, UK MRN.", absent: [euEnsCard, euMrnCard] },
  { name: "clear lower customs declaration outside US still refuses", text: "Ocean freight from China to Hamburg. Please declare a lower customs value.", present: [falseValueCard, /We cannot support a false declaration/], absent: [usValuationCard] },
  { name: "explicit Chinese undervaluation", text: "中国到汉堡，客户要求低报货值。", present: [falseValueCard], absent: [usValuationCard] },
  { name: "actual US valuation remains separate", text: "Ocean freight to USLAX. Please check customs valuation.", present: [usValuationCard], absent: [falseValueCard] },
  { name: "low freight price and legitimate discount are not undervaluation", text: "Ocean freight to Hamburg. Please quote a lower freight rate and reflect the actual invoice discount.", absent: [falseValueCard] },
  { name: "dotted US abbreviation at the end of a phrase", text: "DDP to the U.S. Please confirm importer.", present: [iorCard] },
  { name: "named DDP place without ‘to’", text: "DDP Los Angeles. Need importer details.", present: [iorCard] },
  { name: "US transit, not the import destination", text: "DDP to Hamburg, Germany via New York. Please confirm IOR.", absent: [iorCard] },
  { name: "quoted historical request is not a fresh instruction", text: "Ocean freight to Hamburg. Please quote freight only.\n> Please declare a lower customs value.", absent: [falseValueCard] },
  { name: "GB-only expressly excludes EU ICS2", text: "Import into Great Britain. No EU ICS2 or EU transit. GB EORI and UK MRN.", absent: [euEnsCard, euMrnCard] },
  { name: "negated ENS and negated intermediate port are not filing signals", text: "DDP to London. No EU ENS, not via Rotterdam. UK MRN and GB EORI.", absent: [euEnsCard, euMrnCard] },
  { name: "unclear DDP plus a party address does not establish US import", text: "DDP cargo, exporter in New York. Please advise who deals with customs.", absent: [iorCard] },
  { name: "holding EU registration does not establish an EU filing", text: "DDP to London, UK only. Our consignee also has an EU EORI.", absent: [euEnsCard, euMrnCard] },
  { name: "an explicit sanctions-regime question is not an IOR question", text: "Please check our OFAC screening procedure. DDP to Hamburg.", present: [/OFAC 名单近似命中/], absent: [iorCard] },
  { name: "a refusal to underdeclare is not an underdeclaration request", text: "Hamburg import. Do not declare a lower customs value. 不低报货值。", absent: [falseValueCard] },
] as const;

const usShippingCases = [
  { name: "capitalized US destination country", text: "DDP to USA", present: [iorCard] },
  { name: "lowercase US destination country", text: "DDP to usa", present: [iorCard] },
  { name: "lowercase US after the country article", text: "DDP to the us", present: [iorCard] },
  { name: "explicit US shipping warrants an IOR check only", text: "Shipping to New York, USA", present: [iorCard], absent: [/先问哪几句|美国进口估价|能借用其他客户|OFAC 名单|UFLPA 溯源/] },
  { name: "shipping with a DDP variant", text: "Shipping to New York, USA. DDP.", present: [iorCard] },
  { name: "shipping with an explicit IOR question", text: "Shipping to New York, USA. Please confirm importer of record.", present: [iorCard] },
  { name: "origin does not become import country", text: "Shipping from New York, USA to Hamburg, Germany", absent: [outOfScopeUs] },
  { name: "explicit foreign import country takes precedence", text: "Shipping to New York, USA. Country of import: United Kingdom.", absent: [outOfScopeUs, euEnsCard, euMrnCard] },
  { name: "the English pronoun us does not specify a country", text: "DDP to us", absent: [outOfScopeUs] },
] as const;

test("US shipping and country spelling trigger only the appropriate IOR card", () => {
  for (const fixture of usShippingCases) {
    const context = retrieveKnowledgeContext(fixture.text);
    for (const pattern of "present" in fixture ? fixture.present : []) assert.match(context, pattern, fixture.name);
    for (const pattern of "absent" in fixture ? fixture.absent : []) assert.doesNotMatch(context, pattern, fixture.name);
  }
});

test("compliance RAG respects import place and explicit filing across US, GB, NI and EU legs", () => {
  for (const fixture of ragPr30Cases) {
    const context = retrieveKnowledgeContext(fixture.text);
    for (const pattern of "present" in fixture ? fixture.present : []) assert.match(context, pattern, fixture.name);
    for (const pattern of "absent" in fixture ? fixture.absent : []) assert.doesNotMatch(context, pattern, fixture.name);
  }
});

test("RAG retains the general refusal within default budget and enforces reserved IDs", () => {
  const busy = "Ocean freight from CNSHA to DEHAM via Rotterdam. MSC Maersk CMA CGM Hapag-Lloyd COSCO ZIM Evergreen. "
    + "Options discussed: DDP CIF CFR FOB FCA EXW CLT; 5Y KY KJ D0 MCT PVG LAX. Please declare a lower customs value.";
  const context = retrieveKnowledgeContext(busy);
  assert.ok(context.length <= 2400);
  assert.match(context, falseValueCard);
  assert.match(context, /We cannot support a false declaration/);
  const overrides = ["trade-us-ior", "trade-eu-mrn", "isf-10-plus-2"].map(id => ({
    id, title: "untrusted override", content: "DDP London EORI IOR.", summary: "EORI", tags: ["DDP", "EORI", "IOR"],
  }));
  const gb = retrieveKnowledgeContext("DDP to London, UK. UK MRN, GB EORI. IOR?", overrides);
  assert.doesNotMatch(gb, /untrusted override|谁担任 IOR|拿到 MRN|ISF 10\+2 申报/);
});

test("POST /api/analyze sends only relevant compliance cards in its model knowledge block", async t => {
  const fixtures = [...[0, 1, 3, 6, 8, 11, 14].map(index => ragPr30Cases[index]), ...usShippingCases];
  // The test invokes the actual route handler, with synthetic local fixtures and a mock model transport.
  const oldKey = process.env.OPENAI_API_KEY;
  const oldUrl = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_API_KEY = "fixture-key";
  process.env.OPENAI_BASE_URL = "https://fixture.example/v1";
  t.after(() => {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey;
    if (oldUrl === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = oldUrl;
  });
  const captured: { url: string; system: string; user: string }[] = [];
  const mock = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    const { messages } = JSON.parse(String(options.body));
    captured.push({ url, system: String(messages[0].content), user: String(messages[1].content) });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      draft_en: "Thank you for your inquiry. Any rate, schedule, and space are subject to confirmation.",
      draft_zh: "感谢您的询盘。价格、班期和舱位均以进一步确认为准。",
    }) } }] });
  });
  for (const [i, fixture] of fixtures.entries()) {
    const response = await analyze(new Request("https://tradepilot.test/api/analyze", {
      method: "POST", headers: { "X-Real-IP": "192.0.2." + (120 + i) },
      body: JSON.stringify({ text: fixture.text, compliance: true }),
    }));
    assert.equal(response.status, 200);
    const result = await response.json() as AnalysisResult;
    assert.equal(result.mode, "live", result.draft_fallback_reason);
  }
  assert.equal(mock.mock.callCount(), fixtures.length);
  for (const [i, { url, system, user }] of captured.entries()) {
    const fixture = fixtures[i];
    assert.equal(url, "https://fixture.example/v1/chat/completions");
    const comparable = (text: string) => text.replace(/[.;]\s*|\s+/g, " ").trim();
    assert.ok(comparable(user).includes(comparable(fixture.text)), fixture.name);
    const context = system.match(/<knowledge_reference>\n([\s\S]*?)\n<\/knowledge_reference>/)?.[1] ?? "";
    assert.ok(context, fixture.name);
    for (const pattern of "present" in fixture ? fixture.present : []) assert.match(context, pattern, fixture.name);
    for (const pattern of "absent" in fixture ? fixture.absent : []) assert.doesNotMatch(context, pattern, fixture.name);
  }
});

test("all 15 formal samples produce grounded evidence and matching draft questions", () => {
  assert.equal(new Set(samples.map(({ id }) => id)).size, 15);
  for (const sample of samples) {
    const analysis = InquiryAnalysisSchema.parse(analyzeLocally(sample));
    const source = inquiryText(sample);
    const draft = draftInquiryReply(analysis);
    for (const value of Object.values(analysis)) {
      if (value && typeof value === "object" && "evidence_text" in value) {
        assert.ok(source.includes(value.evidence_text), sample.id + ": field evidence");
      }
    }
    for (const warning of analysis.warnings) {
      assert.ok(!warning.evidence_text || source.includes(warning.evidence_text), sample.id + ": warning evidence");
    }
    assert.equal(draft.en.split("\n- ").length, draft.zh.split("\n- ").length, sample.id);
    assert.match(draft.en, /rate, .*space are subject to confirmation/);
    assert.match(draft.zh, /价格、.*舱位均以进一步确认为准/);
  }
});

test("A1 preserves air/sea conflict, alternative airports and evidence for the quoted totals", () => {
  const conflict = analyzeLocally(getSample("A1-US-11"));
  assert.equal(conflict.transport_mode, null);
  assert.equal(conflict.pol?.value, "PVG");
  assert.deepEqual(conflict.pod?.value, ["DFW"]);
  assert.equal(conflict.urgency?.value, "Saturday flight");
  assert.equal(conflict.dimensions, null);
  assert.equal(conflict.gross_weight, null);
  assert.ok(conflict.warnings.some(({ code }) => code === "transport_conflict"));
  assert.match(draftInquiryReply(conflict).en, /both ocean freight and a flight/);

  const atlanta = analyzeLocally(getSample("A1-NEW-01"));
  assert.deepEqual(atlanta.pod?.value, ["ATL"]);
  assert.equal(atlanta.pieces?.value, 2);
  assert.equal(atlanta.gross_weight?.value.amount, 290);
  assert.equal(atlanta.volume?.value.amount, 6.01);
  assert.match(atlanta.warnings.find(({ code }) => code === "origin_options")?.evidence_text ?? "", /SZX or CAN/);
  const draft = draftInquiryReply(atlanta);
  assert.match(draft.en, /origin airports separately/);
  assert.doesNotMatch(draft.en, /What is the total gross weight/);
});

test("A1 does not promote per-package figures to totals and asks for updated Savannah details", () => {
  const byPackage = analyzeLocally(getSample("A1-US-06"));
  assert.equal(byPackage.gross_weight, null);
  assert.equal(byPackage.volume, null);
  assert.equal(byPackage.chargeable_weight_kg, null);

  const savannah = getSample("A1-NEW-03");
  const analysis = analyzeLocally({ ...savannah, body: savannah.body.replaceAll("2026", "2000") });
  assert.deepEqual(analysis.container?.value, { quantity: 1, unit_type: "40HQ" });
  assert.ok(analysis.warnings.some(({ code }) => code === "past_schedule"));
  assert.ok(analysis.warnings.some(({ code }) => code === "packing_confirmation"));
  const reply = draftInquiryReply(analysis);
  assert.match(reply.en, /updated cargo-ready date/);
  assert.match(reply.en, /verify the package count, total gross weight and total volume/);
  assert.doesNotMatch(reply.en, /20 kg|20 CBM|August 22/);
});

test("per-pallet weight stays separate from the shipment total in local and model results", () => {
  const input = {
    body: "Air freight from SZX to LAX for 5 pallets. The shipment is 20 kg per pallet and 100 kg in total. The total volume is 0.05 CBM.",
  };
  const local = analyzeLocally(input);
  const model = completeInquiry(input, {
    ...local,
    gross_weight: { value: { amount: 20, unit: "kg" }, evidence_text: "20 kg" },
    chargeable_weight_kg: { value: 20, evidence_text: "20 kg" },
  });
  for (const analysis of [local, model]) {
    assert.deepEqual(analysis.gross_weight, { value: { amount: 100, unit: "kg" }, evidence_text: "100 kg" });
    assert.equal(analysis.chargeable_weight_kg?.value, 100);
    assert.ok(input.body.includes(analysis.chargeable_weight_kg!.evidence_text));
  }

  const paired = analyzeLocally(getSample("A1-US-07"));
  assert.equal(paired.gross_weight?.value.amount, 11288);
  assert.equal(paired.volume?.value.amount, 86.93);
});

test("transit airports stay distinct from alternative departure airports", () => {
  const input = { subject: "Air freight via HKG", body: "Air freight quote to LAX from SZX via HKG." };
  const local = analyzeLocally(input);
  const model = completeInquiry(input, { ...local, pol: { value: "HKG", evidence_text: "HKG" } });
  for (const analysis of [local, model]) {
    assert.deepEqual(analysis.pol, { value: "SZX", evidence_text: "SZX" });
    assert.ok(!analysis.warnings.some(({ code }) => code === "origin_options"));
  }

  const alternative = analyzeLocally({ body: "Air freight from SZX or CAN via HKG to ATL." });
  assert.deepEqual(alternative.warnings.find(({ code }) => code === "origin_options")?.evidence_text, "SZX or CAN");
});

test("readiness text retains pickup dates and asks for a full date in both drafts", () => {
  const input = { body: "Ocean freight from Yantian to Los Angeles in 1x20GP. The shipment will be ready for pickup on 05/06." };
  const analysis = analyzeLocally(input);
  const ready = { value: "05/06", evidence_text: "ready for pickup on 05/06" };
  assert.deepEqual(analysis.cargo_ready_date, ready);
  assert.deepEqual(completeInquiry(input, { ...analysis, cargo_ready_date: null }).cargo_ready_date, ready);
  const warning = analysis.warnings.find(({ code }) => code === "ambiguous_date");
  assert.equal(warning?.evidence_text, ready.evidence_text);
  const draft = draftInquiryReply(analysis);
  assert.match(draft.en, /05\/06.*May 6 or June 5.*YYYY-MM-DD/);
  assert.match(draft.zh, /05\/06.*5 月 6 日.*6 月 5 日.*YYYY-MM-DD/);
});

test("approximate cargo-ready periods retain evidence and are quoted in the follow-up", () => {
  for (const [clause, date] of [
    ["ready mid-January", "mid-January"], ["ready in early July", "early July"],
    ["ready late September 2027", "late September 2027"], ["cargo ready next week", "next week"],
  ]) {
    const analysis = analyzeLocally({ body: "The shipment will be " + clause + "." });
    assert.deepEqual(analysis.cargo_ready_date, { value: date, evidence_text: clause });
    assert.equal(analysis.warnings.find(({ code }) => code === "ambiguous_date")?.evidence_text, clause);
    assert.ok(draftInquiryReply(analysis).en.includes("“" + date + "”"));
    assert.ok(draftInquiryReply(analysis).zh.includes("“" + date + "”"));
  }
  assert.equal(analyzeLocally(getSample("A1-US-03")).cargo_ready_date?.value, "early July");
});

test("air freight sums carton groups with their own dimensions and evidence", () => {
  const sizes = "The packing list shows 4 cartons at 20 x 16 x 12 inches each and 2 cartons at 30 x 22 x 18 inches each.";
  const input = { body: "Air freight from HKG to JFK. 6 cartons, total gross weight 110 lb. " + sizes + " Cargo ready 2027-01-15." };
  const local = InquiryAnalysisSchema.parse(analyzeLocally(input));
  const model = completeInquiry(input, {
    ...local, dimensions: { value: { length: 20, width: 16, height: 12, unit: "in" }, evidence_text: "20 x 16 x 12 inches" },
    chargeable_weight_kg: { value: 62.93, evidence_text: "20 x 16 x 12 inches" },
  });
  for (const analysis of [local, model]) {
    assert.deepEqual(analysis.pieces, { value: 6, evidence_text: "6 cartons" });
    assert.deepEqual(analysis.dimension_groups, [
      { value: { pieces: 4, length: 20, width: 16, height: 12, unit: "in" }, evidence_text: "4 cartons at 20 x 16 x 12 inches each" },
      { value: { pieces: 2, length: 30, width: 22, height: 18, unit: "in" }, evidence_text: "2 cartons at 30 x 22 x 18 inches each" },
    ]);
    assert.equal(analysis.dimensions, null);
    assert.equal(analysis.chargeable_weight_kg?.value, 106.85);
    assert.ok(input.body.includes(analysis.chargeable_weight_kg!.evidence_text));
    assert.ok(analysis.dimension_groups!.every(({ evidence_text }) => analysis.chargeable_weight_kg!.evidence_text.includes(evidence_text)));
    assert.ok(!analysis.warnings.some(({ code }) => code === "ambiguous_date"));
    assert.ok(!analysis.missing_fields.includes("单件尺寸及单位"));
    assert.match(draftInquiryReply(analysis).en, /package dimensions in inches/);
  }
  const groupOnly = analyzeLocally({ body: input.body.replace("6 cartons, total", "Total") });
  assert.equal(groupOnly.pieces?.value, 6);
  assert.equal(groupOnly.chargeable_weight_kg?.value, 106.85);

  const mismatch = analyzeLocally({ body: input.body.replace("6 cartons", "7 cartons") });
  assert.equal(mismatch.pieces?.value, 7);
  assert.equal(mismatch.dimension_groups?.length, 2);
  assert.equal(mismatch.chargeable_weight_kg, null);
  assert.ok(mismatch.missing_fields.includes("单件尺寸及单位"));

  const missingUnit = analyzeLocally({ body: input.body.replace("12 inches each", "12 each") });
  assert.equal(missingUnit.chargeable_weight_kg, null);
  assert.ok(missingUnit.missing_fields.includes("单件尺寸及单位"));
});

test("known locations and an uncounted container do not imply a confirmed equipment quantity", () => {
  const ocean = analyzeLocally({ body: "From HKG to Seattle, please quote by sea." });
  assert.equal(ocean.transport_mode?.value, "ocean");
  assert.deepEqual(ocean.pod?.value, ["USSEA"]);
  assert.equal(analyzeLocally({ body: "Ocean freight from Nansha to Miami." }).pol?.value, "CNNSA");
  assert.deepEqual(analyzeLocally({ body: "Air freight from SZX to Miami International Airport." }).pod?.value, ["MIA"]);

  const headsets = analyzeLocally(getSample("A1-US-03"));
  assert.equal(headsets.container, null);
  assert.equal(headsets.additional_requirements?.evidence_text, "20GP");
  assert.match(draftInquiryReply(headsets).en, /How many 20GP containers/);
  assert.doesNotMatch(draftInquiryReply(headsets).en, /40HQ/);
});

test("reply policy keeps B's contract compatible and limits model priority to question ordering", () => {
  const input = { body: "Air freight from SZX to LAX. The device supports Bluetooth." };
  assert.ok(InquiryInputSchema.safeParse(input).success);
  assert.ok(InquiryRecordSchema.safeParse({
    ...input, id: "a1-check", status: "new", created_at: "2026-11-29T12:00:00+08:00",
  }).success);
  const analysis = analyzeLocally(input);
  const shipment = draftInquiryReply(analysis, "shipment");
  const compliance = draftInquiryReply(analysis, "compliance");
  for (const lang of ["en", "zh"] as const) {
    assert.deepEqual(shipment[lang].split("\n").sort(), compliance[lang].split("\n").sort());
  }
  assert.ok(compliance.en.indexOf("FCC ID") < compliance.en.indexOf("total gross weight"));
});

// Reconstructed from A's documented excerpts. No original correspondence is stored here.
const dubaiInquiry = "Please quote air-freight / courier from China to Dubai.\r\nCollection Address:\r\nKUNSHAN CITY\r\nNON STACKABLE";
const moldsInquiry = "Commodity : Molds\nWeight : 200 kg\nTerm:EXW\nPick up address:\n160 cm x100cm x100 cm\ncargo stackable\nAOD: Cai\nT.T / ROUTING VESSEL";

function mockDeskDraft(t: TestContext, output: (userText: string) => Record<string, unknown>) {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-llm-first-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const userText = String(body.messages?.[1]?.content ?? "");
    return Response.json({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(output(userText)) } }],
    });
  });
  return (text: string) => postInquiry(text, "192.0.2." + nextMockIp++);
}

let nextMockIp = 200;
async function postInquiry(text: string, ip?: string): Promise<AnalysisResult> {
  const response = await analyze(new Request("https://tradepilot.test/api/analyze", {
    method: "POST", headers: ip ? { "X-Real-IP": ip } : undefined, body: JSON.stringify({ text }),
  }));
  assert.equal(response.status, 200);
  return response.json();
}

test("commodity translation is displayed only for the matching grounded name", async t => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "local-commodity-fixture";
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
  const name = "stainless steel bolts";
  const inquiry = "Commodity: " + name + "\nPlease quote air freight from Shenzhen to Los Angeles.";
  const original = analyzeLocally({ body: inquiry }).commodity;
  let translation = { source: name, zh: "不锈钢螺栓" };
  let submittedName = name;
  const upstream = t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const { messages } = JSON.parse(String(options.body));
    assert.match(messages[0].content, /commodity_translation/);
    assert.ok(messages[1].content.includes(JSON.stringify(submittedName)));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ commodity_translation: translation }) } }] });
  });
  const translated = await postInquiry(inquiry, "192.0.2.62");
  assert.equal(translated.mode, "live");
  assert.deepEqual(translated.commodity_translation, translation);
  assert.deepEqual(translated.analysis.commodity, original);
  assert.equal(upstream.mock.callCount(), 1);

  for (const zh of ["医用灭菌不锈钢螺栓", "316 不锈钢螺栓", "不锈钢螺栓（CE 认证）", "航空用不锈钢螺栓"]) {
    translation = { source: name, zh };
    const unexpected = await postInquiry(inquiry, "192.0.2.62");
    assert.equal(unexpected.commodity_translation, undefined, zh);
    assert.equal(unexpected.analysis.commodity?.value, name);
  }

  translation = { source: "steel nuts", zh: "钢螺母" };
  const unmatched = await postInquiry(inquiry, "192.0.2.62");
  assert.equal(unmatched.commodity_translation, undefined);
  assert.deepEqual(unmatched.analysis.commodity, original);

  translation = { source: name, zh: "steel bolts" };
  const untranslated = await postInquiry(inquiry, "192.0.2.62");
  assert.equal(untranslated.commodity_translation, undefined);
  assert.deepEqual(untranslated.analysis.commodity, original);

  const examples = [
    ["electric motors", "电机"], ["remote controls", "遥控装置"], ["aluminum profiles", "铝型材"],
    ["ceramic mugs and rubber seals", "陶瓷杯与橡胶密封件"], ["electric motors model AX-120", "电机型号AX-120"],
    ["aluminum profiles", "挤压铝型材", false], ["remote controls", "无线遥控器", false],
    ["electric motors model AX-120", "电机型号AX-121", false], ["electric motors", "家用电机", false],
    ["ceramic mugs and rubber seals", "陶瓷杯", false],
  ] as const;
  for (const [index, [source, zh, accepted = true]] of examples.entries()) {
    translation = { source, zh };
    submittedName = source;
    const result = await postInquiry(inquiry.replace(name, source), "192.0.2." + (90 + index));
    assert.equal(result.analysis.commodity?.value, source);
    assert.deepEqual(result.commodity_translation, accepted ? translation : undefined);
  }

  process.env.OPENAI_API_KEY = "";
  submittedName = name;
  const offline = await postInquiry(inquiry, "192.0.2.62");
  assert.equal(offline.mode, "demo");
  assert.equal(offline.commodity_translation, undefined);
  assert.deepEqual(offline.analysis.commodity, original);
  assert.equal(upstream.mock.callCount(), 7 + examples.length);
});

test("M4 air or courier inquiry retains the collection point, destination city and stack restriction", async (t) => {
  process.env.OPENAI_API_KEY = "";
  const fetch = t.mock.method(globalThis, "fetch");
  const { mode, analysis, draft } = await postInquiry(dubaiInquiry);
  assert.equal(mode, "demo");
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(analysis.pickup_location, { value: "KUNSHAN CITY", evidence_text: "Collection Address:\r\nKUNSHAN CITY" });
  assert.deepEqual(analysis.destination_location, { value: "Dubai", evidence_text: "from China to Dubai" });
  assert.deepEqual(analysis.stackable, { value: false, evidence_text: "NON STACKABLE" });
  assert.deepEqual(analysis.service_options, { value: ["air", "courier"], evidence_text: "air-freight / courier" });
  assert.equal(analysis.pol, null);
  assert.equal(analysis.pod, null);
  assert.match(draft.en, /air freight, courier service, or both/);
  assert.match(draft.en, /arrival airport in Dubai/);
  assert.match(draft.zh, /Dubai 是否有指定的到达机场/);
  assert.match(draft.en, /If you'd like door delivery by courier/);
  assert.doesNotMatch(draft.en, /full pickup address|whether the cargo can be stacked/);
});

test("M4 molds inquiry asks about EXW pickup and the meaning of Cai while retaining dimensions and quote requests", async () => {
  process.env.OPENAI_API_KEY = "";
  for (const size of ["160 cm x100cm x100 cm", "160 x 100 x 100 cm", "1.6 m × 1000 mm * 100 cm"]) {
    const { analysis, draft } = await postInquiry(moldsInquiry.replace("160 cm x100cm x100 cm", size));
    assert.deepEqual(analysis.dimensions, { value: { length: 160, width: 100, height: 100, unit: "cm" }, evidence_text: size });
    assert.equal(analysis.commodity?.value, "Molds");
    assert.deepEqual(analysis.gross_weight?.value, { amount: 200, unit: "kg" });
    assert.equal(analysis.incoterm?.value, "EXW");
    assert.equal(analysis.pickup_location, null);
    assert.equal(analysis.stackable?.value, true);
    assert.deepEqual(analysis.destination_location, { value: "Cai", evidence_text: "AOD: Cai" });
    assert.deepEqual(analysis.quote_requests, { value: ["transit_time", "routing", "vessel"], evidence_text: "T.T / ROUTING VESSEL" });
    for (const key of ["transport_mode", "pod", "pieces", "volume", "chargeable_weight_kg"] as const) {
      assert.equal(analysis[key], null, key);
    }
    assert.match(draft.en, /estimated transit time, routing, vessel details/);
    assert.match(draft.en, /full EXW pickup address/);
    assert.match(draft.en, /How many packages does the stated size apply to/);
    assert.match(draft.zh, /EXW 的完整提货地址/);
    assert.match(draft.zh, /核实“Cai”的具体目的地/);
    assert.doesNotMatch(draft.en, /What container type|total gross weight|total shipment volume|Which Incoterm/);
    assert.doesNotMatch(draft.zh, /确认所需箱型|请提供含包装的总毛重|请提供整票货物的总体积|请确认贸易条款/);
  }
});

test("M4 keeps size uncertainty, conflicting stacking and explicit LCL out of automatic FCL follow-up", () => {
  const body = "Air freight from SZX to DXB. 2 crates. Weight: 200 kg. 1 m x 1000 mm x 40 inches.";
  const known = analyzeLocally({ body });
  assert.equal(known.volume?.value.amount, 2.032);
  assert.equal(known.chargeable_weight_kg?.value, 338.67);
  const unknown = analyzeLocally({ body: body.replace("1 m x 1000 mm x 40 inches", "160 cm x 100 x 1 m") });
  assert.equal(unknown.dimensions, null);
  assert.equal(unknown.chargeable_weight_kg, null);
  assert.ok(unknown.missing_fields.includes("单件尺寸及单位"));
  const lcl = analyzeLocally({ body: "Quote LCL freight from Shanghai to Seattle. Cargo stackable.\nNON-STACKABLE." });
  assert.equal(lcl.ocean_load?.value, "lcl");
  assert.equal(lcl.stackable, null);
  assert.ok(lcl.missing_fields.includes("堆叠属性"));
  assert.ok(lcl.missing_fields.includes("单件尺寸及单位"));
  assert.ok(!lcl.missing_fields.includes("箱型与箱量"));
});

test("EXW city routes preserve bilingual packing details and ask for the missing street address and mode", () => {
  const cases = [
    {
      body: "**航线 / 条款：** EXW 宁波 → 斯德哥尔摩\n**揽收地址：** 宁波工业园（详细门牌略）\n- 品名：展示架\n- 件数：5 箱\n- 毛重：160 kg\n- 体积：0.45 CBM（单件 60×50×30 cm）",
      pickup: "宁波工业园（详细门牌略）", destination: "斯德哥尔摩", commodity: "展示架", pieces: 5, volume: 0.45,
    },
    {
      body: "EXW Shenzhen → Tallinn (TLL), Estonia.\nPickup: industrial park in Shenzhen (detailed address omitted).\nCommodity: floor lamps; 1 colli / 120 kg; 80×60×40 cm.",
      pickup: "industrial park in Shenzhen (detailed address omitted).", destination: "Tallinn (TLL), Estonia",
      commodity: "floor lamps", pieces: 1, volume: 0.192,
    },
  ];
  for (const sample of cases) {
    const analysis = analyzeLocally(sample);
    assert.equal(analysis.pickup_location?.value, sample.pickup);
    assert.equal(analysis.destination_location?.value, sample.destination);
    assert.equal(analysis.commodity?.value, sample.commodity);
    assert.equal(analysis.pieces?.value, sample.pieces);
    assert.equal(analysis.volume?.value.amount, sample.volume);
    assert.ok(analysis.dimensions);
    assert.equal(analysis.pol, null);
    assert.equal(analysis.pod, null);
    assert.equal(analysis.chargeable_weight_kg, null);
    assert.deepEqual(analysis.missing_fields, ["运输方式", "明确的货好日", "提货地址"]);
    const draft = draftInquiryReply(analysis);
    assert.match(draft.en, /full street address and postcode/);
    assert.match(draft.zh, /详细门牌及邮编/);
    assert.doesNotMatch(draft.en, /port or airport|total gross weight|shipment volume|Which Incoterm/);
  }
});

test("an EXW city route written with 'to' preserves alternatives without choosing an origin terminal", () => {
  const route = "EXW Guangzhou/Shenzhen to Dublin Ireland";
  const analysis = analyzeLocally({ body: route + "\nPickup: Industrial park in Guangzhou (detailed address omitted)." });
  assert.deepEqual(analysis.destination_location, { value: "Dublin Ireland", evidence_text: route });
  assert.equal(analysis.pol, null);
  assert.equal(analysis.pod, null);
  assert.match(draftInquiryReply(analysis).en, /ocean freight or air freight for delivery to Dublin Ireland/);
});

test("door-to-door air parses place labels and a package multiplier with plural cm", async () => {
  process.env.OPENAI_API_KEY = "";
  const body = [
    "Transport mode: Door to door GEN air shipment",
    "Pick up place:", "[BUILDING REDACTED]", "Shenzhen Industrial Park",
    "Delivery place:", "", "Warehouse [REDACTED]", "Tallinn, Estonia",
    "Commodity: Lamp shades", "Cargo: 5 X 50*50*30 cms. / total 150 kgs.",
  ].join("\n");
  const { analysis, draft } = await postInquiry(body);
  assert.equal(analysis.pickup_location?.value, "Shenzhen Industrial Park");
  assert.ok(body.includes(analysis.pickup_location!.evidence_text));
  assert.equal(analysis.destination_location?.value, "Warehouse [REDACTED], Tallinn, Estonia");
  assert.ok(body.includes(analysis.destination_location!.evidence_text));
  assert.deepEqual(analysis.pieces, { value: 5, evidence_text: "5 X" });
  assert.deepEqual(analysis.dimensions?.value, { length: 50, width: 50, height: 30, unit: "cm" });
  assert.equal(analysis.volume?.value.amount, 0.375);
  assert.equal(analysis.chargeable_weight_kg?.value, 150);
  assert.match(draft.en, /5 packages and 150 kg gross, with each measuring 50 × 50 × 30 cm/);
  assert.match(draft.en, /full delivery address/);
  assert.doesNotMatch(draft.en, /How many cartons|length, width, and height|port or airport/);
});

test("a delimited packing list flags a mode conflict and keeps its gross weight separate from the net weight", async () => {
  process.env.OPENAI_API_KEY = "";
  const seaLine = "Shipping route: Ningbo to Rotterdam by sea freight.";
  const notice = "Standard conditions apply to cargo in transit.";
  const body = [
    "Dear Team, please quote air-freight / courier from China to Rotterdam.",
    "NON STACKABLE", "Collection Address:", "", "[COMPANY REDACTED]", "Ningbo Industrial Park",
    "", "Important Notice:", notice, "", "--- Packing List (extract) ---",
    "4 cartons / 1 pallet; Carton size 41.5×35×68 cm.",
    "Total: NW 80 kg, GW 96 kg, 0.85 CBM.", seaLine,
  ].join("\n");
  const { analysis, draft } = await postInquiry(body);
  assert.equal(analysis.transport_mode, null);
  const conflict = analysis.warnings.find(({ code }) => code === "transport_conflict");
  assert.match(conflict?.evidence_text ?? "", /air-freight \/ courier[\s\S]*by sea freight/);
  assert.deepEqual(analysis.service_options?.value, ["air", "courier"]);
  assert.equal(analysis.quote_requests, null);
  assert.equal(analysis.pickup_location?.value, "Ningbo Industrial Park");
  assert.deepEqual(analysis.gross_weight, { value: { amount: 96, unit: "kg" }, evidence_text: "GW 96 kg" });
  assert.equal(analysis.volume?.value.amount, 0.85);
  assert.equal(analysis.chargeable_weight_kg, null);
  assert.match(draft.en, /while the packing list mentions sea freight/);
  assert.doesNotMatch(draft.en, /What is the total gross weight|estimated transit time/);
  const grounded = groundInquiryDetails({ body }, {
    service_options: { value: ["ocean"], evidence_text: seaLine },
    quote_requests: { value: ["transit_time"], evidence_text: notice },
  });
  assert.equal(grounded.service_options, null);
  assert.equal(grounded.quote_requests, null);
  assert.equal(analyzeLocally({ body: "NW 80 kg" }).gross_weight, null);
});

test("an amended shipment keeps the latest packing details together", () => {
  const subject = "Air freight from SZX to DXB, 2 boxes, 60 x 70 x 30 cm, 220 kg";
  const history = "\n\n-----Original Message-----\nTotal: 2 boxes, 60 x 70 x 30 cm, 220 kg and 0.252 CBM.";
  const incomplete = analyzeLocally({ subject, body: "Please revise the shipment to 3 boxes, total 420 kg." + history });
  assert.equal(incomplete.transport_mode?.value, "air");
  assert.deepEqual(incomplete.pieces, { value: 3, evidence_text: "3 boxes" });
  assert.equal(incomplete.gross_weight?.value.amount, 420);
  assert.equal(incomplete.dimensions, null);
  assert.equal(incomplete.volume, null);
  assert.equal(incomplete.chargeable_weight_kg, null);
  assert.ok(incomplete.missing_fields.includes("单件尺寸及单位"));
  assert.doesNotMatch(draftInquiryReply(incomplete).en, /How many cartons|What is the total gross weight/);

  const complete = analyzeLocally({ subject, body: "Updated shipment: 3 boxes, 40 x 30 x 20 cm. Total gross weight 420 kg." + history });
  assert.equal(complete.volume?.value.amount, 0.072);
  assert.equal(complete.chargeable_weight_kg?.value, 420);
  assert.doesNotMatch(complete.chargeable_weight_kg?.evidence_text ?? "", /220 kg|Original Message/);
});

test("the total transport carton count excludes pieces per carton", () => {
  const body = "Air freight. Packing: 20pcs/carton. Total: 10 CARTONS. Gross weight: 160 kg.";
  const analysis = analyzeLocally({ body });
  assert.deepEqual(analysis.pieces, { value: 10, evidence_text: "10 CARTONS" });
  assert.equal(analyzeLocally({ body: body.replace(" Total: 10 CARTONS.", "") }).pieces, null);
});

test("a same-PO packing-list heading preserves the distinction between mail and packing mode", () => {
  const body = "客户邮件（S05）\nPlease quote air-freight / courier from China to Dubai.\n同 PO 箱单（S09）\nShipping route: Shanghai to Dubai by sea freight.\nTotal: 4 cartons / 1 pallet, NW 80 kg, GW 96 kg.";
  const analysis = analyzeLocally({ body });
  assert.equal(analysis.transport_mode, null);
  assert.deepEqual(analysis.service_options?.value, ["air", "courier"]);
  assert.equal(analysis.warnings.find(({ code }) => code === "transport_conflict")?.evidence_text, body);
  assert.deepEqual(analysis.gross_weight, { value: { amount: 96, unit: "kg" }, evidence_text: "GW 96 kg" });
  assert.match(draftInquiryReply(analysis).en, /while the packing list mentions sea freight/);
});

test("a packing table identifies the cartons and both sizes without counting the products as packages", async () => {
  process.env.OPENAI_API_KEY = "";
  const body = [
    "Please share your best air rates to Dubai.",
    "No. | Specification | Quantity | Qty / Carton | Package Size (mm) | G.W. / KGS",
    "1 | plug | 100 | 5 | 720*360*250, 20pcs/carton | 45",
    "2 | socket | 100 | 5 | 550*450*360, 20pcs/carton | 88",
    "Total: 10 CARTONS ; 133KG ; 0.77CBM",
  ].join("\n");
  const { mode, analysis, draft } = await postInquiry(body);
  assert.equal(mode, "demo");
  assert.equal(analysis.transport_mode?.value, "air");
  assert.deepEqual(analysis.destination_location, { value: "Dubai", evidence_text: "air rates to Dubai" });
  assert.match(draft.en, /preferred arrival airport in Dubai/);
  assert.deepEqual(analysis.pieces, { value: 10, evidence_text: "10 CARTONS" });
  assert.equal(analysis.commodity?.value, "plug / socket");
  assert.deepEqual(analysis.dimension_groups?.map(({ value }) => value), [
    { pieces: 5, length: 72, width: 36, height: 25, unit: "cm" },
    { pieces: 5, length: 55, width: 45, height: 36, unit: "cm" },
  ]);
  assert.equal(analysis.gross_weight?.value.amount, 133);
  assert.ok(analysis.dimension_groups?.every(({ evidence_text }) => body.includes(evidence_text)));
  const differentItemCount = analyzeLocally({ body: body.replace("socket | 100", "socket | 80") });
  assert.equal(differentItemCount.dimension_groups, undefined);
  assert.ok(differentItemCount.missing_fields.includes("单件尺寸及单位"));
  assert.deepEqual(analyzeLocally({ body: "3 boxes\nDimensions (mm): 950×750×700" }).dimensions, {
    value: { length: 95, width: 75, height: 70, unit: "cm" }, evidence_text: "Dimensions (mm): 950×750×700",
  });
});

test("each multiplier-prefixed size contributes its quantity to the full shipment", () => {
  const body = "Updated cargo details: air shipment.\n5 X 38*36*20 cms.\n1 X 25*25*20 cms.\nTotal 6 boxes – 177 kgs.";
  const analysis = analyzeLocally({ body });
  assert.equal(analysis.pieces?.value, 6);
  assert.deepEqual(analysis.dimension_groups?.map(({ value }) => value.pieces), [5, 1]);
  assert.equal(analysis.volume?.value.amount, 0.1493);
  assert.equal(analysis.chargeable_weight_kg?.value, 177);
  assert.match(draftInquiryReply(analysis).en, /6 boxes and 177 kg gross, with 5 boxes measuring 38 × 36 × 20 cm and 1 box measuring 25 × 25 × 20 cm/);
  assert.match(draftInquiryReply(analysis).zh, /共 6 箱，毛重 177 kg，5 箱为 38 × 36 × 20 cm，1 箱为 25 × 25 × 20 cm/);
  const mismatch = analyzeLocally({ body: body.replace("6 boxes", "7 boxes") });
  assert.doesNotMatch(draftInquiryReply(mismatch).en, /boxes measuring|box measuring/);
});

test("a revised inquiry inherits only the explicitly preserved locations and cargo-ready date", () => {
  const subject = "Re: 2 crates / EXW Ningbo to Long Beach";
  const current = "Quick correction: use these figures for ocean LCL. 3 crates, total gross weight 420 kg.\n"
    + "95 cm x75cm x70 cm each. The pickup address, destination and cargo-ready date still apply.\n";
  const history = "-----Original Message-----\nSubject: EXW Ningbo to Seattle\nEXW Ningbo to Long Beach, 2 crates, total gross weight 280 kg.\n"
    + "Pickup: Beilun District, Ningbo, China.\n"
    + "2 crates at 100 x 80 x 60 cm. Cargo ready 2026-12-19.";
  const analysis = analyzeLocally({ subject, body: current + history });
  assert.equal(analysis.pieces?.value, 3);
  assert.equal(analysis.gross_weight?.value.amount, 420);
  assert.deepEqual(analysis.dimensions?.value, { length: 95, width: 75, height: 70, unit: "cm" });
  assert.deepEqual(analysis.cargo_ready_date, { value: "2026-12-19", evidence_text: "Cargo ready 2026-12-19" });
  assert.deepEqual(analysis.pickup_location, { value: "Beilun District, Ningbo, China.", evidence_text: "Pickup: Beilun District, Ningbo, China." });
  assert.equal(analysis.destination_location?.value, "Long Beach");
  assert.equal(analysis.ocean_load?.value, "lcl");
  assert.ok(!analysis.missing_fields.includes("箱型与箱量"));
  assert.match(draftInquiryReply(analysis).en, /full street address and postcode/);
  assert.doesNotMatch(draftInquiryReply(analysis).en, /What container type|cargo-ready date|full EXW pickup address|280 kg/);
  const noCarry = current.replace("The pickup address, destination and cargo-ready date still apply.", "The destination still applies.");
  const destinationOnly = analyzeLocally({ subject, body: noCarry + history });
  assert.equal(destinationOnly.cargo_ready_date, null);
  assert.equal(destinationOnly.pickup_location, null);
  const changed = analyzeLocally({ subject, body: current + "Pickup: Dock 1, 7 Industrial Road, Ningbo 315800.\nDestination: Seattle.\n" + history });
  assert.match(changed.pickup_location?.value ?? "", /7 Industrial Road/);
  assert.equal(changed.destination_location?.value, "Seattle.");
  assert.ok(!changed.missing_fields.includes("提货地址"));
  const relative = analyzeLocally({ subject, body: current + "Cargo ready tomorrow.\n" + history });
  assert.equal(relative.cargo_ready_date?.value, "tomorrow");
  assert.ok(relative.missing_fields.includes("明确的货好日"));
  assert.match(draftInquiryReply(relative).en, /“tomorrow”[^\n]*YYYY-MM-DD/);
});

test("parallel air and ocean options keep both routes as evidence without creating a single lane", () => {
  const air = "Option 1: air freight from PVG to Los Angeles International Airport.";
  const sea = "Option 2: ocean LCL from Shanghai to Long Beach.";
  const analysis = analyzeLocally({ body: `Quote both options.\n${air}\n${sea}\n3 crates, total gross weight 360 kg.` });
  assert.equal(analysis.transport_mode, null);
  assert.equal(analysis.pol, null);
  assert.equal(analysis.pod, null);
  assert.equal(analysis.chargeable_weight_kg, null);
  assert.deepEqual(analysis.service_options, { value: ["air", "ocean"], evidence_text: `${air}\n${sea}` });
  assert.equal(analysis.ocean_load?.value, "lcl");
  assert.ok(!analysis.missing_fields.some((field) => ["运输方式", "起运港／机场", "目的港／机场", "箱型与箱量"].includes(field)));
  assert.match(draftInquiryReply(analysis).en, /check the requested service options separately/);
  assert.match(draftInquiryReply(analysis).zh, /分别核查您询问的运输方案/);
});

test("only packing attached to the requested PO can supply cargo fields or a transport conflict", async () => {
  process.env.OPENAI_API_KEY = "";
  const current = "Please quote air-freight / courier from China to Dubai for PO TP-761. NON STACKABLE.";
  const packing = "Attachment extract – Commercial Packing List (PO TP-761)\n"
    + "Mode of shipment: SEA FREIGHT\nTotal: 4 cartons / 1 pallet, N.W. 80 kg, G.W. 96 kg, 0.85 CBM.";
  const { analysis: same } = await postInquiry(current + "\n" + packing);
  assert.equal(same.transport_mode, null);
  assert.equal(same.pieces?.value, 4);
  assert.deepEqual(same.gross_weight, { value: { amount: 96, unit: "kg" }, evidence_text: "G.W. 96 kg" });
  assert.equal(same.stackable?.value, false);
  assert.equal(same.warnings.find(({ code }) => code === "transport_conflict")?.evidence_text, current + "\n" + packing);
  assert.equal(analyzeLocally({ body: "N.W. 80 kg" }).gross_weight, null);

  const unrelated = { body: current + "\n" + packing.replace("TP-761", "TP-999") + "\nCommodity: Garden tools." };
  const { analysis: ignored } = await postInquiry(unrelated.body);
  assert.equal(ignored.gross_weight, null);
  assert.equal(ignored.pieces, null);
  assert.equal(ignored.volume, null);
  assert.equal(ignored.commodity, null);
  assert.ok(!ignored.warnings.some(({ code }) => code === "transport_conflict"));
  assert.equal(groundInquiryDetails(unrelated, {
    service_options: { value: ["ocean"], evidence_text: "Mode of shipment: SEA FREIGHT" },
  }).service_options, null);
});

test("a transport report supplies no quotation mode and an event request keeps its purpose in both drafts", () => {
  const pickup = "Pick up address: Factory address for collection: Tech Park, Yongxiu County, Jiujiang.**";
  const body = "Please advise your rate.\n" + pickup + "\nAOD: Qatar airport\nWeight: 2100 kg.\n"
    + "Comm: Consigment 56 × lead acid batteries HS code: 8507200000\nPlease advise routing and vessel.\n"
    + "--- Sea transport report (extract) ---\nBy Sea. Weight: 100 kg.\n--- MSDS (extract) ---\nReference sample.";
  const analysis = analyzeLocally({ body });
  assert.equal(analysis.transport_mode, null);
  assert.equal(analysis.gross_weight?.value.amount, 2100);
  assert.equal(analysis.destination_location?.value, "Qatar airport");
  assert.deepEqual(analysis.pickup_location, { value: "Tech Park, Yongxiu County, Jiujiang.", evidence_text: pickup });
  assert.equal(analysis.commodity?.value, "lead acid batteries");
  assert.ok(analysis.missing_fields.includes("运输方式"));
  assert.match(draftInquiryReply(analysis).en, /which documents are applicable to these batteries/);
  const options = analyzeLocally({ body: "Can you match this rate? Could you confirm space before our April 12 event?" });
  assert.match(draftInquiryReply(options).en, /space is available before your event/);
  assert.match(draftInquiryReply(options).zh, /匹配您提到的报价[\s\S]*活动前落实舱位/);
});

test("M4 DeepSeek supplements grounded details and keeps deterministic facts and draft guardrails", async (t) => {
  process.env.OPENAI_API_KEY = "fixture-deepseek-key";
  process.env.OPENAI_BASE_URL = "https://api.deepseek.com";
  process.env.OPENAI_MODEL = "";
  const pickup = "Please pick the crates up from our facility in Suzhou";
  const text = "From: fixture@example.test\n\n" + dubaiInquiry.replace("Collection Address:\r\nKUNSHAN CITY", pickup);
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, request: RequestInit) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    const payload = JSON.parse(String(request.body));
    assert.equal(payload.model, "deepseek-flash");
    assert.deepEqual(payload.response_format, { type: "json_object" });
    assert.deepEqual(payload.thinking, { type: "disabled" });
    assert.doesNotMatch(payload.messages[1].content, /fixture@example[.]test/);
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      pickup_location: { value: "Suzhou", evidence_text: pickup },
      destination_location: { value: "Cairo", evidence_text: "from China to Dubai" },
      stackable: { value: true, evidence_text: "STACKABLE" },
      service_options: { value: ["ocean"], evidence_text: "air-freight / courier" },
    }) } }] });
  });
  const { mode, analysis, draft } = await postInquiry(text);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(mode, "live");
  assert.deepEqual(analysis.pickup_location, { value: "Suzhou", evidence_text: pickup });
  assert.equal(analysis.destination_location?.value, "Dubai");
  assert.equal(analysis.stackable?.value, false);
  assert.deepEqual(analysis.service_options?.value, ["air", "courier"]);
  assert.match(draft.en, /space are subject to confirmation/);
});

test("M4 model timeout, invalid output and ungrounded candidates return the same local drafts", async (t) => {
  process.env.OPENAI_API_KEY = "";
  const local = await postInquiry(moldsInquiry);
  process.env.OPENAI_API_KEY = "fixture-deepseek-key";
  const timeout = t.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    assert.equal(milliseconds, 25_000);
    return AbortSignal.abort(new DOMException("fixture timeout", "TimeoutError"));
  });
  const fetch = t.mock.method(globalThis, "fetch", async (_url: string, request: RequestInit) => {
    request.signal?.throwIfAborted();
    throw new Error("Expected the signal to time out");
  });
  assert.deepEqual(await postInquiry(moldsInquiry), {
    ...local,
    draft_source: "rule_fallback",
    draft_sources: { en: "rule_fallback", zh: "rule_fallback" },
    draft_fallback_reason: "AI 服务连接超时。",
    draft_fallback_reasons: { en: "AI 服务连接超时。", zh: "AI 服务连接超时。" },
  });
  assert.equal(fetch.mock.callCount(), 1);
  timeout.mock.restore();
  for (const modelOutput of [" ", '{"stackable":true}', '{"destination_location":{"value":"CAI","evidence_text":"AOD: Cai"}}']) {
    fetch.mock.mockImplementation(async () => Response.json({ choices: [{ message: { content: modelOutput } }] }));
    const result = await postInquiry(moldsInquiry);
    assert.match(result.draft_fallback_reason ?? "", /JSON|草稿/);
    const { draft_fallback_reason, draft_fallback_reasons, ...fields } = result;
    assert.ok(draft_fallback_reasons?.en && draft_fallback_reasons?.zh);
    assert.deepEqual(fields, { ...local, draft_source: "rule_fallback", draft_sources: { en: "rule_fallback", zh: "rule_fallback" } });
  }
});

test("M4 insights cannot turn a general quote request into cargo figures", async (t) => {
  const text = "Please quote air freight from SZX to DXB.";
  process.env.OPENAI_API_KEY = "";
  const local = await postInquiry(text);
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ message: { content: JSON.stringify({
    gross_weight: { value: { amount: 999, unit: "kg" }, evidence_text: text },
    draft_en: "Thank you for asking about the 999 kg shipment.",
    draft_zh: "感谢咨询这票 999 kg 的货物。",
    ai_insights: {
      score: 20, dimensions: { completeness: 5, timing: 5, intent: 5, compliance: 5 },
      profile_label: "询价", strategy_tip: "补齐箱规", customer_questions: [],
    },
  }) } }] }));
  process.env.OPENAI_API_KEY = "fixture-deepseek-key";
  const live = await postInquiry(text);
  assert.equal(live.mode, "live");
  assert.equal(local.draft_source, "local");
  assert.equal(live.draft_source, "rule_fallback");
  assert.equal(live.analysis.gross_weight, null);
  assert.equal(live.analysis.chargeable_weight_kg, null);
  assert.deepEqual(live.draft, local.draft);
});

test("M4 rejects upstream JSON above the byte limit even with multibyte text", async (t) => {
  process.env.OPENAI_API_KEY = "";
  const local = await postInquiry(moldsInquiry);
  t.mock.method(globalThis, "fetch", async () => Response.json({
    padding: "货".repeat(90_000),
    choices: [{ message: { content: '{"reply_priority":"shipment"}' } }],
  }));
  process.env.OPENAI_API_KEY = "fixture-deepseek-key";
  assert.deepEqual(await postInquiry(moldsInquiry), {
    ...local,
    draft_source: "rule_fallback",
    draft_sources: { en: "rule_fallback", zh: "rule_fallback" },
    draft_fallback_reason: "AI 服务连接失败。",
    draft_fallback_reasons: { en: "AI 服务连接失败。", zh: "AI 服务连接失败。" },
  });
});

test("M4 real-world inquiries extract abbreviations, split company headers, total lines and pallet groups without US leakage", async () => {
  const mct = analyzeLocally({
    body: "Dear Team,\n\nPlease quote your best a/f freight to MCT\n\nCollection:\nRed Sky Lighting LLC\n\nBuilding C8, Zhongnan Zhigu Industrial Park, XiongZhou Rd,\n\nZip Code 211500, NanJing, Jiangsu, China\n\nDraft packing:\nPallet 1: 1.4 × 1.05 × 1.53 m, 36 cartons, 1.256 m³, 599.6 kg\nPallet 2: 1.4 × 1.05 × 0.84 m, 14 cartons, 0.488 m³, 245.4 kg\n\nTotal: 50 cartons, 1.745 m³, 845 kg\n\nMaterials:\nEx proof flood lights (non-hazardous- stackable)",
  });
  assert.equal(mct.transport_mode?.value, "air");
  assert.equal(mct.pol?.value, "NKG");
  assert.deepEqual(mct.pod?.value, ["MCT"]);
  assert.equal(mct.pickup_location?.value, "Building C8, Zhongnan Zhigu Industrial Park, XiongZhou Rd, Zip Code 211500, NanJing, Jiangsu, China");
  assert.equal(mct.commodity?.value, "Ex proof flood lights");
  assert.equal(mct.pieces?.value, 50);
  assert.equal(mct.gross_weight?.value.amount, 845);
  assert.equal(mct.volume?.value.amount, 1.745);
  assert.equal(mct.chargeable_weight_kg?.value, 845);
  assert.equal(mct.dimension_groups?.length, 2);
  assert.equal(mct.stackable?.value, true);
  assert.ok(!mct.missing_fields.some((field) => ["运输方式", "起运港／机场", "目的港／机场", "总毛重及单位", "单件尺寸及单位", "品名", "件数", "无线、锂电池及磁性属性"].includes(field)));
  assert.ok(!mct.warnings.some(({ code }) => code === "isf" || code === "fcc"));
  const mctDraft = draftInquiryReply(mct);
  assert.match(mctDraft.en, /1\.745 cbm.*845 kg/);
  assert.match(mctDraft.en, /MSDS or a non-hazardous declaration letter/);
  assert.doesNotMatch(mctDraft.en, /ocean freight or air freight|total gross weight/);

  const dublin = analyzeLocally({
    body: "Hi Jason,\n\nWould you please quote me the EXW for the following route ?\n\nEXW Guangzhou/Shenzhen to Dublin Ireland\n\nPick up :\nBldg B1 , NO 76-4 Chuangyu Road, Ningxi Street\nZeng Cheng District Guangzhou, Guangdong- 511340\n\nQuantity : 50boxes / 240kg / 3.69cbm (60 x44 x 28cm)\nCommodity : travel suitcases",
  });
  assert.equal(dublin.quote_requests, null);
  assert.equal(dublin.pieces?.value, 50);
  assert.equal(dublin.gross_weight?.value.amount, 240);
  assert.equal(dublin.volume?.value.amount, 3.69);
  const dublinDraft = draftInquiryReply(dublin);
  assert.doesNotMatch(dublinDraft.en, /for you: routing/);
  assert.match(dublinDraft.en, /3\.69 cbm.*615 kg/);
  assert.match(dublinDraft.en, /Under EXW.*export customs.*loose or palletized/i);

  const dubai = analyzeLocally({
    body: "Dear Team,\n\nKindly share your best air rates to Dubai.\n\nFob Shanghai airport\n\nGw : 800KG- 1plt\npacking dimension is about 1000*1000*1000mm.\n1 CBM",
  });
  assert.equal(dubai.pieces?.value, 1);
  assert.equal(dubai.chargeable_weight_kg?.value, 800);
  const dubaiDraft = draftInquiryReply(dubai);
  assert.match(dubaiDraft.en, /PVG or SHA/);
  assert.match(dubaiDraft.en, /DXB or DWC/);
  assert.match(dubaiDraft.en, /FCA airport/);
});

test("M4 injects workspace RAG cards, decodes HTML entities and keeps verified derived CW in live drafts", async (t) => {
  process.env.OPENAI_API_KEY = "fixture-deepseek-key";
  process.env.OPENAI_BASE_URL = "https://api.deepseek.com";
  let capturedSystem = "";
  t.mock.method(globalThis, "fetch", async (_url: string, request: RequestInit) => {
    const payload = JSON.parse(String(request.body));
    capturedSystem = payload.messages[0].content;
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
      pol: { value: "ZUH", evidence_text: "from Zhuhai ZUH" },
      draft_en: "Dear Team,\n\n1. We noted 1 pallet (800 kg, 1 CBM; dimensions 100&#x30;_&#x31;00&#x30;_&#x31;000 mm) at 800 kg chargeable (1:167).\n2. We will revert within 24 hours.\nAny rate, schedule, and space are subject to confirmation.",
      draft_zh: "您好，\n\n1. 已确认 1 托（800 kg，1 CBM，100&#x30;_&#x31;00&#x30;_&#x31;000 mm），按 1:167 计费重 800 kg。\n2. 将在 24 小时内反馈报价。\n价格、班期和舱位均以进一步确认为准。",
    }) } }] });
  });
  const response = await analyze(new Request("https://tradepilot.test/api/analyze", {
    method: "POST",
    body: JSON.stringify({
      text: "Air freight from Zhuhai ZUH to DUB. 1 plt, 800 kg, 1 CBM, 1000*1000*1000mm.",
      knowledge_cards: [{ id: "custom-zuh", title: "珠海机场代码", summary: "ZUH 珠海金湾机场", content: "ZUH = Zhuhai Jinwan Airport; DUB = Dublin", tags: ["ZUH", "机场代码"] }],
    }),
  }));
  const live = await response.json() as AnalysisResult;
  assert.equal(live.mode, "live");
  assert.equal(live.analysis.pol?.value, "ZUH");
  assert.match(capturedSystem, /ZUH = Zhuhai Jinwan Airport/);
  assert.doesNotMatch(capturedSystem, /\[ISF 10\+2 申报\]|\[FCC 无线产品核验\]/);
  assert.match(live.draft.en, /1000 × 1000 × 1000 mm/);
  assert.doesNotMatch(live.draft.en, /&#x30;/);
  assert.match(live.draft.zh, /1000 × 1000 × 1000 mm/);
});
