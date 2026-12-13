import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createJiti } from "jiti";
import { CASES, getCase } from "../lib/data/incotermsCases";
import { COMMON_TERMS, getFees, getRoleSegments, getRule, RULES, TERM_CODES } from "../lib/rules/incoterms";
import { getAnswer, gradeIncoterms } from "../lib/rules/incotermsAnswers";
import { ASK_HANDOVER, handoffOffer, mergeHandoff, negotiationIdentity, NEGOTIATION_LIMIT } from "../lib/rules/incotermsHandoff";
import { evaluateQuote, type ApprovedQuote, type QuotedLine, type QuoteScope } from "../lib/rules/incotermsPricing";

test("R01: all eleven terms, seven air-compatible and six main exercises", () => {
  assert.equal(Object.keys(RULES).length, 11);
  assert.equal(TERM_CODES.filter(t => getRule(t, { mode: "air" }).risk).length, 7);
  assert.deepEqual(CASES.filter(c => c.kind === "main").map(c => c.term), COMMON_TERMS);
  assert.equal(CASES.length, 7);
  for (const term of TERM_CODES) {
    const rule = getRule(term);
    assert.ok(rule.risk?.evidence && rule.basis);
    assert.equal(rule.exportBy, term === "EXW" ? "买方" : "卖方");
    assert.equal(rule.importBy, term === "DDP" ? "卖方" : "买方");
    const fees = getFees(term);
    assert.equal(new Set(fees.map(f => f.id)).size, fees.length);
    assert.ok(fees.every(f => f.billTo.includes("待确认") && f.commissionedBy.includes("待确认")
      && f.unit && f.reason && f.bearer && f.evidence && !("amount" in f)));
  }
});

test("R02: same shipboard risk, separate freight and cover; FAS precedes FOB", () => {
  const { FOB, CIF, CFR, FAS } = RULES;
  assert.deepEqual(FOB.risk, CIF.risk);
  assert.deepEqual(CFR.risk, FOB.risk);
  assert.ok(FAS.risk!.position < FOB.risk!.position);
  assert.equal(CIF.freightPosition, 4);
  assert.equal(FOB.freightBy, "买方");
  assert.equal(CFR.freightBy, "卖方");
  assert.match(CIF.insurance, /ICC\(C\)/);
  assert.doesNotMatch(CFR.insurance, /ICC\(C\)/);
  assert.equal(getFees("FAS").find(f => f.id === "onboard")?.bearer, "买方");
});

test("R03: FCA factory vs other place; CPT/CIP carriage endpoint is separate from delivery", () => {
  const other = getRule("FCA", { fcaPlace: "other" });
  assert.ok(RULES.EXW.risk!.position < RULES.FCA.risk!.position);
  assert.ok(RULES.FCA.risk!.position < other.risk!.position);
  assert.match(other.basis, /备妥卸货/);
  assert.equal(getFees("FCA", { fcaPlace: "other" }).find(f => f.id === "pickup")?.bearer, "卖方");
  assert.deepEqual(RULES.CPT.risk, RULES.CIP.risk);
  assert.ok(RULES.CPT.risk!.position < RULES.CPT.freightPosition!);
  assert.match(RULES.CIP.insurance, /ICC\(A\)/);
});

test("R04: DAP and DDP share the handover, DPU requires unloading; both Dubai cases use revised packing", () => {
  assert.equal(RULES.DAP.risk?.position, RULES.DDP.risk?.position);
  assert.ok(RULES.DPU.risk!.position > RULES.DDP.risk!.position);
  assert.equal(getFees("DPU").find(f => f.id === "unloading")?.bearer, "卖方");
  assert.equal(getCase("T05").deliveryPoint, getCase("T06").deliveryPoint);
  for (const id of ["T05", "T06"] as const) {
    assert.equal(getCase(id).cargo.pieces, 6);
    assert.equal(getCase(id).cargo.kg, 177);
  }
});

test("R05: preserve the wording, never force FCA, transfer risk or assign charges", () => {
  for (const raw of ["fob", "FOB Airport", "FOB SHENZHEN", "CIF", "FAS", "CFR", "FOB/FCA", "XFOB"]) {
    const rule = getRule(raw, { mode: "air" });
    assert.equal(rule.rawTerm, raw);
    assert.equal(rule.status, "clarify");
    assert.equal(rule.risk, null);
    assert.ok(getFees(raw, { mode: "air" }).every(f => f.bearer === "待确认"));
  }
  assert.equal(getRule(" fob Yantian ").term, "FOB");
  assert.equal(getCase("T07").cargo.pieces, null);
  assert.equal(gradeIncoterms("T07", { riskId: "loaded" }).risk, "错误");
});

test("Role emphasis is independent of playback and does not mutate contract rules", () => {
  const before = JSON.stringify(RULES);
  const overseas = getRoleSegments("overseas");
  assert.deepEqual([overseas.from, overseas.to], [4, 5]);
  assert.equal(getRoleSegments("shipper").to, 1);
  assert.equal(getRoleSegments("forwarder").to, 2);
  assert.equal(getRoleSegments("carrier").from, 2);
  assert.equal(JSON.stringify(RULES), before);
});

test("Public prompts have no answer keys or rates; each key cites its own text and possible fee IDs", () => {
  for (const item of CASES) {
    assert.ok(!("reply" in item) && !("riskId" in item));
    assert.doesNotMatch(JSON.stringify(item), /USD|CNY|\$|@/i);
    const key = getAnswer(item.id);
    assert.ok(item.body.includes(key.evidence));
    assert.ok(key.reply && key.question && key.checks.length && key.nodeEvidence);
    assert.equal(key.riskId, getRule(item.rawTerm, { mode: item.mode }).risk?.id ?? "clarify");
    assert.ok(key.feeIds.every(id => getFees(item.rawTerm, { mode: item.mode }).some(f => f.id === id)));
    assert.equal(gradeIncoterms(item.id, {}).fees, "待补");
    assert.equal(gradeIncoterms(item.id, key).fees, "正确");
  }
});

// Deliberately artificial test vectors, unrelated to any historical cargo or commercial offer.
const scope: QuoteScope = { shipmentId: "DEMO", version: "v-test", route: "A-B", cargo: "sample",
  term: "EXW", mode: "air", date: "2025-02-03", conditionKey: "sample-scope" };
const sample: QuotedLine = {
  id: "freight", state: "quoted", sourceId: "fixture", sourceText: "synthetic unit test",
  conditions: "test only", eligibility: "verified", currency: "EUR", unit: "kg", rate: "0.13",
  quantity: "1.25", minimum: "2.50", validFrom: "2025-02-01", validTo: "2025-02-05",
};
const quote: ApprovedQuote = { scope, lines: [sample,
  { ...sample, id: "pickup", unit: "trip", minimum: null, quantity: "1", rate: "0.11" }] };

test("F01: exact decimal minimum charge and explicit historical pickup cancellation", () => {
  const initial = evaluateQuote(scope, quote, { historical: true });
  assert.equal(initial.status, "历史条件试算");
  assert.equal(initial.details.find(d => d.id === "freight")?.amount, "0.325");
  assert.equal(initial.subtotals[0].amount, "0.435");
  const revised = evaluateQuote(scope, quote, { historical: true, cancelPickup: true });
  assert.equal(revised.subtotals[0].amount, "0.325");
  assert.equal(revised.omitted[0].reason, "cancelled");
  assert.equal(quote.lines.length, 2);
});

test("F02: per-shipment matching; air FOB historical review can never amount to door delivery", () => {
  for (const key of Object.keys(scope)) {
    assert.equal(evaluateQuote({ ...scope, [key]: "changed" }, quote).status, "待询");
  }
  const air = { ...scope, term: "fob" };
  const record = { ...quote, scope: air };
  assert.equal(evaluateQuote(air, record).status, "待询");
  const trial = evaluateQuote(air, record, { historical: true });
  assert.deepEqual(trial.details.map(d => d.id), ["freight"]);
  assert.ok(trial.pending.includes("delivery"));
});

test("F03: no price without evidence, no implicit rate validity, no inferred eligibility", () => {
  assert.equal(evaluateQuote(scope).status, "待询");
  for (const changes of [{ sourceId: "" }, { sourceText: " " }, { conditions: "" }, { eligibility: "unknown" },
    { validTo: "2025-02-02" }, { rate: "NaN" }, { quantity: "0" }, { minimum: "-2" }] as const) {
    assert.equal(evaluateQuote(scope, { scope, lines: [{ ...sample, ...changes }] }, { historical: true }).status, "待询");
  }
  const unknown = { scope, lines: [{ ...sample, validTo: undefined }] };
  assert.equal(evaluateQuote(scope, unknown).status, "待询");
  assert.equal(evaluateQuote(scope, unknown, { historical: true }).status, "历史条件试算");
});

test("F03: duplicated charges held for review; excluded and included skipped; no currency conversion", () => {
  const result = evaluateQuote(scope, { scope, lines: [
    ...quote.lines, sample, { ...sample, currency: "GBP", id: "screening" },
    { id: "export", state: "included" }, { id: "import", state: "excluded" },
  ] });
  assert.equal(result.status, "已核项目小计");
  assert.deepEqual(result.subtotals, [{ currency: "EUR", amount: "0.11" }, { currency: "GBP", amount: "0.325" }]);
  assert.ok(result.pending.includes("freight"));
  assert.equal(result.omitted.length, 2);
});

const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
});
const { POST: submit } = await jiti.import<typeof import("../app/api/simulator/incoterms/route")>("../app/api/simulator/incoterms/route");
const send = (data: unknown) => submit(new Request("http://example.test/api/simulator/incoterms",
  { method: "POST", body: JSON.stringify(data) }));

test("Practice endpoint returns no answer on blank or unrecognised attempts and separates the fee key", async () => {
  for (const payload of [{ id: "T01" }, { id: "T08", point: "ready" }, { id: "T01", point: "ready", fees: ["injected"] },
    { id: "T01", point: "ready", coach: true }, { id: "T01", point: "ready", fees: ["freight", "freight"] }]) {
    const rejected = await send(payload);
    assert.equal(rejected.status, 400);
    assert.deepEqual(Object.keys(await rejected.json()), ["error"]);
  }
  for (const item of CASES) {
    const key = getAnswer(item.id);
    const review = await (await send({ id: item.id, point: key.riskId })).json();
    assert.equal(review.risk, "正确");
    assert.equal(review.details, undefined);
    assert.ok(!JSON.stringify(review).includes(key.reply));
    const all = getFees(item.rawTerm, { mode: item.mode }).map(f => f.id);
    const full = await (await send({ id: item.id, point: key.riskId, fees: all })).json();
    assert.ok(full.details.extra.length >= 2);
    assert.equal(full.details.focus, null);
    assert.equal(full.details.reply, key.reply);
  }
});

test("Practice endpoint distinguishes a wrong handover, missed checks and supplementary checks", async () => {
  const response = await send({ id: "T04", point: "aboard", fees: ["freight", "delivery"] });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.risk, "错误");
  assert.equal(result.correct, "alongside");
  assert.deepEqual(result.details.extra, ["delivery"]);
  assert.ok(result.details.missingFees.includes("onboard"));
});

const source = { ...negotiationIdentity({ id: "negotiation", order_id: "one", version: 2, as_of: "day" }), initialFields: {} };
const revision = Symbol();
const offered = handoffOffer(source, revision);

test("AI02: scenario, order, version, turn and confirmed facts all have to match; route equality never grants access", () => {
  assert.equal(negotiationIdentity({ id: "trial", as_of: "day" }).orderId, null);
  assert.equal(negotiationIdentity({ id: "trial", as_of: "day" }).version, "day");
  for (const candidate of [null, { ...offered, scenarioId: "T02" }, { ...offered, orderId: null },
    { ...offered, orderId: "two" }, { ...offered, version: "3" }, { ...offered, revision: Symbol() },
    { ...offered, facts: "changed" }, { ...offered, question: "other shipment" }]) {
    assert.deepEqual(mergeHandoff("manual", offered, candidate), { draft: "manual", status: "stale" });
  }
});

test("AI02: preserve hand edits, closing, line endings and one-copy adoption including after a second lookup", () => {
  const draft = "Hi Jordan,\r\nMy own revision.\r\n\r\nRegards,\r\nA";
  const result = mergeHandoff(draft, offered, offered);
  assert.equal(result.status, "inserted");
  assert.equal(result.draft, draft.replace("Regards,", ASK_HANDOVER + "\r\n\r\nRegards,"));
  const changed = "Later edit.\r\n" + result.draft;
  assert.deepEqual(mergeHandoff(changed, handoffOffer(source, revision), offered), { draft: changed, status: "duplicate" });
  assert.equal(mergeHandoff("plain", offered, offered).draft, "plain\n\n" + ASK_HANDOVER);
});

test("AI02: accept exactly the textarea limit, reject overflow without truncation or signature loss", () => {
  const draft = "a".repeat(NEGOTIATION_LIMIT - ASK_HANDOVER.length - 2);
  assert.equal(mergeHandoff(draft, offered, offered).draft.length, NEGOTIATION_LIMIT);
  const oversized = draft + "\nRegards,\nA";
  assert.deepEqual(mergeHandoff(oversized, offered, offered), { draft: oversized, status: "tooLong" });
});
