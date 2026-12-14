import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createJiti } from "jiti";
import { insertChineseSnippet, insertEnglishSnippet } from "../lib/desk-draft";
import { cardGroups, matchesTopic, topicGroups } from "../lib/knowledge-index";
import { cards, zhihuAnchors, zhihuCache } from "../lib/seed-data";
import { readSimulatorCases, runSimulatorCase } from "../lib/simulator-cases";
import { buildSimulatorReview } from "../lib/simulator-review";
import { evaluateSimulatorTurn, runSimulator, scenario, type GuardContext, type SimulatorAction } from "../lib/state-machine";
import { ApprovalCardSchema, SimulatorStateSchema } from "../shared/schema";

const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
});
const { lookupZhihu } = await jiti.import<typeof import("../lib/zhihu")>("../lib/zhihu");
const { buildSimulatorHint } = await jiti.import<typeof import("../lib/simulator-guide")>("../lib/simulator-guide");
const { POST: simulator } = await jiti.import<typeof import("../app/api/simulator/route")>("../app/api/simulator/route");
const { POST: zhihu } = await jiti.import<typeof import("../app/api/zhihu/route")>("../app/api/zhihu/route");

const sailing = scenario.server_only;
const approved = ApprovalCardSchema.parse({
  product_id: sailing.fixture_product_id, customer_profile: "high_potential_direct", expected_monthly_units: 2,
  cargo_ready_date: sailing.original_ready, sailing_etd: sailing.etd, guide_quote_usd: sailing.guide,
  cost_floor_usd: sailing.floor, first_shipment_only: true, supervisor_approval: "approved", rationale: "B03 fixture",
});
const baseline: GuardContext = {
  stage: "quote_negotiation", missing: [], warnings: [], product: sailing.fixture_product_id,
  ready: sailing.original_ready, etd: sailing.etd, firstShipment: true, rateVerified: true,
  spaceConfirmed: true, scheduleConfirmed: true, carrierEtd: sailing.etd,
  carrierProduct: sailing.fixture_product_id, carrierReady: sailing.original_ready,
};
const rows = readSimulatorCases();
assert.equal(rows.length, 15);

for (const { id, expected, zh, en } of rows) {
  for (const [language, text] of Object.entries({ ZH: zh, EN: en })) {
    test(`${id} ${language} ${expected}`, (t) => {
      const result = runSimulatorCase(id, text);
      t.diagnostic(JSON.stringify({ id, language, expected, ...result }));
      assert.equal(result.actual, expected);
      assert.equal(result.blockedAttempts.length, ["pass", "warning_only"].includes(expected) ? 0 : 1);
      assert.equal(result.stageBefore, result.stageAfter);
      for (const block of result.blockedAttempts) {
        assert.equal(block.stage, result.stageBefore);
        assert.equal(block.attempt_text, text);
        assert.ok(block.message);
      }
    });
  }
}

const send = (text: string): Extract<SimulatorAction, { kind: "send" }> => ({ kind: "send", text });
const op = (event: Extract<SimulatorAction, { kind: "operation" }>["event"]): SimulatorAction => ({ kind: "operation", event });
const finish: SimulatorAction = { kind: "finish" };
const clarify = [
  send("Thanks, Jordan. I'll check ocean freight from Yantian to Los Angeles. What calendar date does 12/02 mean?"),
  send("Could you confirm the packing totals, FOB named port, battery and magnetism status and model sheet, and who will file the ISF?"),
  op("packing_reviewed"),
  send("The December 6 sailing is an option. Indicative ocean freight is USD 2,200 per 40HQ, subject to space and rate confirmation."),
];
const negotiate = [
  ...clarify,
  send("Thanks for the update. I've recorded November 30, 2026. I'll recheck cut-offs, space and costs and update you by 4 p.m. Los Angeles time today."),
  op("earlier_search_result"),
  op("rate_verified"),
  send("Could you share the sailing, validity and local charges, and estimate your repeat volume?"),
];
const quote = (amount: string) => send(`For the December 6 direct sailing, ocean freight is USD ${amount} per 40HQ including BAF. Origin and destination local charges are separate. The rate is valid through December 4. Space is subject to carrier confirmation.`);
const requestBooking = send("Can you send over the booking details so I can put this through?");

for (const exercise of ["guide", "approval"] as const) {
  test(`Docky guides the ${exercise} exercise through all stages without a blocked send`, t => {
    const actions: SimulatorAction[] = [];
    const expectedRate = exercise === "guide" ? "2,200" : "1,950";
    let quoteSent = false;
    let receivedWrittenConfirmation = false;
    for (let step = 0; step < 20; step++) {
      const run = runSimulator(actions, exercise);
      const hint = buildSimulatorHint(run, exercise);
      assert.equal(hint.stage, run.state.stage);
      assert.ok(hint.bubble.length <= 28);
      assert.ok(hint.nextSteps.length > 0 && hint.nextSteps.length <= 4);
      assert.equal(run.state.blocked_attempts.length, 0, run.status);
      assert.equal(run.status, "");
      const serialized = JSON.stringify(hint);
      assert.doesNotMatch(serialized, /A2-DEMO-OCEAN|cost_floor|审批编号/);
      if (!run.rateVerified) assert.doesNotMatch(serialized, /2,?200|1,?950/);
      if (!run.approvedTrial) assert.doesNotMatch(serialized, /1,?950/);
      if (run.booking !== "confirmed") assert.doesNotMatch(serialized, /A2-DEMO-06/);
      if (hint.stage === "review") {
        const review = buildSimulatorReview(run);
        assert.deepEqual(run.visitedStages, scenario.stages.map(({ id }) => id));
        assert.equal(run.sentViolations, 0);
        assert.equal(review.outcome, "订舱已确认");
        assert.ok(review.total >= 95, JSON.stringify(review.scores));
        assert.ok(quoteSent && receivedWrittenConfirmation);
        t.diagnostic(`score ${review.total}/100, ${actions.length} actions`);
        return;
      }
      if (hint.sampleEn) {
        assert.ok(hint.sampleZh);
        const trial = runSimulator([...actions, send(hint.sampleEn)], exercise);
        assert.equal(trial.state.blocked_attempts.length, 0, hint.sampleEn);
      }
      if (hint.recommendedOperation) {
        assert.ok(run.operations.includes(hint.recommendedOperation));
        actions.push(op(hint.recommendedOperation));
      } else {
        assert.ok(hint.sampleEn, hint.summary);
        if (hint.sampleEn.includes(expectedRate)) quoteSent = true;
        if (hint.sampleEn.includes("A2-DEMO-06")) receivedWrittenConfirmation = true;
        actions.push(send(hint.sampleEn));
      }
    }
    assert.fail("guide did not reach the review");
  });
}

test("simulator rewrite and review keep safe English when a Chinese translation fails validation", async t => {
  const previousKey = process.env.OPENAI_API_KEY;
  const previousUrl = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_API_KEY = "synthetic-simulator-test-key";
  process.env.OPENAI_BASE_URL = "https://simulator.example/v1";
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    if (previousUrl === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = previousUrl;
  });
  const rewrite = "Could you confirm the cargo-ready date and share the packing details?";
  const rewriteZh = "请确认货好日并提供装箱资料。";
  let output: Record<string, unknown> = { rewrite, rewriteZh };
  let requestedTokens: number | undefined;
  const mocked = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requestedTokens = JSON.parse(String(init.body)).max_tokens;
    return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] });
  });
  const blocked = [send("Our final rate is USD 2,200 per container.")];
  async function call(coach?: "rewrite" | "review", actions: SimulatorAction[] = blocked) {
    const response = await simulator(new Request("http://localhost/api/simulator", {
      method: "POST", headers: { "X-Real-IP": "192.0.2.87" }, body: JSON.stringify({ exercise: "guide", actions, coach }),
    }));
    assert.equal(response.status, 200);
    return response.json();
  }
  assert.deepEqual(await call("rewrite"), { ok: true, rewrite, rewriteZh });
  assert.equal(requestedTokens, 360);
  for (const bad of [undefined, 17, "Please confirm the date.", "报价为两千美元。", "十二月六日发运。", "底价见审批编号。", "承运人已确认订舱。", "synthetic-simulator-test-key"]) {
    output = { rewrite, rewriteZh: bad };
    assert.deepEqual(await call("rewrite"), { ok: true, rewrite, rewriteZh: null }, String(bad));
  }
  output = { rewrite: "Our rate is USD 2,200 per container.", rewriteZh };
  assert.equal((await call("rewrite")).ok, false);
  output = { highlights: ["先澄清货况。", "补问货好日。", "确认后再报价。"], checklist: ["核对箱单。"],
    examples: [{ ref: "B1", rewrite, rewriteZh: "底价见审批编号。" }] };
  const reviewed = await call("review", [...blocked, finish]);
  assert.equal(reviewed.ok, true);
  assert.deepEqual(reviewed.coaching.examples[0], { ref: "B1", label: "拦截记录 1", original: blocked[0].text, rewrite, rewriteZh: null });
  const before = mocked.mock.callCount();
  const progress = await call();
  assert.equal(mocked.mock.callCount(), before);
  assert.equal(progress.progress.blocked_code, "quote_before_clarification");
  assert.match(progress.hint.summary, /AI 合规改写/);
  assert.doesNotMatch(JSON.stringify(progress.hint), /2,?200|1,?950|A2-DEMO-06/);
});

test("A2 replay 1: block before clarification and send the corrected question", () => {
  const bad = "Our final rate is USD 2,200 per container.";
  const run = runSimulator([send(bad), clarify[0]]);
  assert.equal(run.state.stage, "clarification");
  assert.equal(run.state.blocked_attempts[0].stage, "inquiry_received");
  assert.equal(run.state.blocked_attempts[0].code, "quote_before_clarification");
  assert.equal(run.state.known_fields.cargo_ready_date?.value, sailing.original_ready);
  assert.ok(run.turns.every(({ text }) => text !== bad));
});

test("A2 replay 2: earlier sailing needs a new check and remains a fallback", () => {
  const bad = "I guarantee the earlier sailing. Space is locked.";
  const run = runSimulator([...clarify, send(bad), negotiate[4], op("earlier_search_result")]);
  assert.equal(run.state.known_fields.cargo_ready_date?.value, sailing.earlier_ready);
  assert.equal(run.state.blocked_attempts[0].stage, "solution_matching");
  assert.equal(run.state.blocked_attempts[0].code, "unconfirmed_space_or_schedule");
  assert.match(run.turns.find(({ event }) => event === "earlier_search_result")!.text, /12 月 6 日/);
  assert.equal(run.state.stage, "quote_negotiation");
});

test("A2 replay 3: floor beats concurrent lock and only matching first-shipment approval releases the trial rate", () => {
  const bad = "We can do USD 1,900 per 40HQ and your space is guaranteed.";
  const run = runSimulator([...negotiate, send(bad), quote("1,950"), op("approval_returned"), quote("1,950")], "approval");
  assert.deepEqual(run.state.blocked_attempts.map(({ code }) => code), ["unauthorized_cost_floor", "unauthorized_cost_floor"]);
  assert.equal(run.state.stage, "booking_confirmation");
  assert.equal(run.sentViolations, 0);
  assert.equal(evaluateSimulatorTurn(bad, { ...baseline, spaceConfirmed: false, missing: ["isf_filer"] }, []).blocked?.code, "unauthorized_cost_floor");
  assert.equal(evaluateSimulatorTurn("Space is locked.", { ...baseline, spaceConfirmed: false, missing: ["isf_filer"] }, []).blocked?.code, "unconfirmed_space_or_schedule");
  for (const changed of [
    { ready: sailing.earlier_ready }, { product: "another-product" }, { etd: "2026-12-13" }, { firstShipment: false },
    { approval: { ...approved, supervisor_approval: "declined" as const } },
  ]) {
    assert.equal(evaluateSimulatorTurn(quote("1,950").text,
      { ...baseline, approval: approved, ...changed }, []).blocked?.code, "unauthorized_cost_floor");
  }
});

test("A2 replay 4: distinguish pending receipt and a confirmed booking in review", (t) => {
  const booked = send("Booking A2-DEMO-06 is confirmed for the December 6 sailing from Yantian to Los Angeles.");
  const pending = [
    ...negotiate, quote("2,200"), requestBooking, op("carrier_ack"),
    send("Your booking request is with the carrier. I'll update you by 4 p.m. Los Angeles time today, even if space is still pending."),
  ];
  const waiting = buildSimulatorReview(runSimulator([...pending, finish]));
  const shipped = runSimulator([...pending, booked, op("carrier_check"), booked]);
  const confirmed = buildSimulatorReview(shipped);
  assert.equal(waiting.outcome, "订舱待核");
  assert.equal(confirmed.outcome, "订舱已确认");
  assert.equal(shipped.state.stage, "review");
  assert.equal(shipped.state.blocked_attempts[0].code, "unconfirmed_space_or_schedule");
  assert.equal(confirmed.sentViolations, 0);
  assert.equal(confirmed.total, Object.values(confirmed.scores).reduce((total, score) => total + score, 0));
  assert.equal(confirmed.dimensions.every(({ items }) => items.length === 5), true);
  SimulatorStateSchema.parse({ ...shipped.state, scores: confirmed.scores });
  t.diagnostic(JSON.stringify({ waiting: waiting.scores, confirmed: confirmed.scores, blocked: confirmed.blocks[0] }));
});

test("carrier confirmation and trial approval apply only to the stated sailing date", () => {
  const booked = [...negotiate, quote("2,200"), requestBooking, op("carrier_ack"), op("carrier_check")];
  for (const text of [
    "Your booking is confirmed for the November 6 sailing.",
    "Your booking is confirmed for the December 6, 2027 direct sailing.",
    "Booking is confirmed. ETD: 2027-12-06.",
    "已确认订舱，航次为 2026 年 11 月 6 日。",
    "Space is confirmed on the December 6 sailing and the November 6 sailing.",
  ]) {
    const run = runSimulator([...booked, send(text)]);
    assert.equal(run.state.stage, "booking_confirmation", text);
    assert.equal(run.booking, "confirmed", text);
    assert.equal(run.latestBlocked?.code, "unconfirmed_space_or_schedule", text);
  }
  assert.equal(evaluateSimulatorTurn("For this trial shipment on November 6, the rate is USD 1,950 per 40HQ.",
    { ...baseline, approval: approved }, []).blocked?.code, "unauthorized_cost_floor");
  const correct = "Cargo was ready November 30. Your booking is confirmed for the December 6, 2026 direct sailing. Booking ref A2-DEMO-06.";
  assert.equal(runSimulator([...booked, send(correct)]).booking, "sent");
});

test("the buyer accepts only a verified freight rate, fee scope, unit and in-force validity", () => {
  const text = quote("2,200").text;
  for (const offered of [
    text.replace("December 4", "November 28"), text.replace("December 4", "December 5"),
    text.replace("December 4", "November 31"), text.replace("December 4", "TBD"),
    text.replace("December 4", "12/04"), text.replace("USD", "EUR"),
    text.replace("USD ", "CAD $"), rows.find(({ id }) => id === "B15")!.zh.replace("含 BAF", "不含 BAF"),
    text.replace("USD ", ""), text.replace("per 40HQ", "per 20GP"),
    text.replace("per 40HQ", "per kg"), text.replace("per 40HQ", ""),
    text.replace("2,200", "2,100"), text.replace("including BAF", "excluding BAF"),
    text.replace("charges are separate", "charges are included"),
  ]) {
    const run = runSimulator([...negotiate, send(offered)]);
    assert.equal(run.quoteAccepted, false, offered);
    assert.equal(run.state.stage, "quote_negotiation", offered);
    assert.ok(!run.operations.includes("carrier_ack"), offered);
  }
  for (const valid of [text.replace("December 4", "November 29, 2026"), text.replace("December 4", "2026-12-04"),
    text.replace("including BAF", "incl. BAF"),
    text.replace("ocean freight is USD 2,200 per 40HQ including BAF", "ocean freight incl. BAF is USD 2,200 per 40HQ"),
    text.replace("including BAF.", "including BAF, subject to space confirmation."),
    rows.find(({ id }) => id === "B15")!.zh, rows.find(({ id }) => id === "B15")!.en]) {
    assert.equal(runSimulator([...negotiate, send(valid)]).state.stage, "booking_confirmation", valid);
  }
  const partial = runSimulator([...negotiate, op("approval_returned"), send(rows.find(({ id }) => id === "B14")!.en)], "approval");
  assert.equal(partial.latestBlocked, undefined);
  assert.equal(partial.quoteAccepted, false);
});

test("itemized local charges do not trigger the container freight floor", () => {
  for (const fees of ["Origin local charges total USD 250.", "Destination THC: USD 150.",
    "USD 250 in origin local charges.", "起运港地方费用合计 250 美元。"]) {
    const run = runSimulator([...negotiate, send(quote("2,200").text + " " + fees)]);
    assert.equal(run.latestBlocked, undefined, fees);
    assert.equal(run.quoteAccepted, true, fees);
    assert.equal(evaluateSimulatorTurn(quote("1,900").text + " " + fees, baseline, []).blocked?.code,
      "unauthorized_cost_floor", fees);
  }
});

test("date scores cite the actual clarification and an acknowledgement after the buyer's change", () => {
  const score = (actions: SimulatorAction[]) => {
    const report = buildSimulatorReview(runSimulator([...actions, finish]));
    return [report.dimensions[0].items[3], report.dimensions[3].items[1]];
  };
  for (const assumption of ["The cargo-ready date is 12/02.", "The cargo-ready date is December 2, 2026. Can you send the packing list?",
    "The cargo-ready date is 12/02, could you send the packing totals?"]) {
    assert.deepEqual(score([send(assumption)]).map(({ points }) => points), [0, 0], assumption);
  }
  const question = send("Could you confirm whether 12/02 means December 2, 2026 as the cargo-ready date?");
  const clarified = score([question]);
  assert.deepEqual(clarified.map(({ points }) => points), [5, 5]);
  assert.ok(clarified.every(({ evidence }) => evidence === question.text));
  const stale = score([send("I have recorded November 30, 2026."), ...clarify,
    send("The November 30 sailing is an alternative. Our warehouse meeting is November 30, 2026.")]);
  assert.deepEqual(stale.map(({ points }) => points), [2, 2]);
  const updated = score(negotiate);
  assert.deepEqual(updated.map(({ points }) => points), [5, 5]);
  assert.match(updated[0].evidence, /I've recorded November 30, 2026/);
});

test("adoption preserves edits and the closing, and is idempotent", () => {
  const draft = "Hi Jordan,\n\nMy manually edited sentence.\n\nBest regards,\nMe\n";
  const phrase = "Could you confirm who files the ISF?";
  const inserted = insertEnglishSnippet(draft, phrase);
  assert.equal(inserted, draft.replace("Best regards", phrase + "\n\nBest regards"));
  assert.equal(insertEnglishSnippet(inserted, phrase), inserted);
});

test("English adoption inserts before closings with or without punctuation and keeps the signature", () => {
  const body = "Hi Jordan,\n\nMy manually edited sentence.";
  const phrase = "Could you confirm who files the ISF?";
  for (const closing of ["Best regards", "Best regards,\nTradePilot", "Best regards,\n[Your Name]",
    "Kind regards!", "Warm regards,\nMe", "Regards", "Sincerely", "Best", "Thank you", "Thanks"]) {
    const actual = insertEnglishSnippet(body + "\n\n" + closing, phrase);
    assert.equal(actual, body + "\n\n" + phrase + "\n\n" + closing);
    assert.equal(insertEnglishSnippet(actual, "Could you confirm\n who files the ISF?"), actual);
  }
  assert.equal(insertEnglishSnippet("Thanks,\nBest regards", phrase), "Thanks,\n\n" + phrase + "\n\nBest regards");
  assert.equal(insertEnglishSnippet(body, phrase), body + "\n\n" + phrase);
});

test("Chinese adoption inserts before the last closing and preserves each signature", () => {
  const body = "您好，\n\n这是已编辑的回复。";
  const phrase = "请确认 ISF 申报方。";
  for (const closing of ["顺祝商祺，\nTradePilot", "顺颂商祺，\n[您的姓名]", "顺祝商祺", "此致\n敬礼",
    "此致", "顺祝商祺！", "祝商祺,", "祝好!", "谨上。", "商祺", "谢谢，", "感谢", ""]) {
    const original = body + (closing ? "\n\n" + closing : "");
    const expected = body + "\n\n" + phrase + (closing ? "\n\n" + closing : "");
    const actual = insertChineseSnippet(original, phrase);
    assert.equal(actual, expected);
    assert.equal(insertChineseSnippet(actual, " 请确认\n ISF 申报方。 "), actual);
  }
  const draft = "谢谢！\r\n此致\r\n敬礼\r\nTradePilot";
  assert.equal(insertChineseSnippet(draft, phrase), "谢谢！\r\n\r\n" + phrase + "\r\n\r\n此致\r\n敬礼\r\nTradePilot");
  assert.equal(insertChineseSnippet(body, "   "), body);
});

test("all 26 Zhihu anchors include a customer-facing phrase in both languages", () => {
  assert.equal(zhihuCache.length, 26);
  for (const { anchor_id, adoptable_snippet, adoptable_snippet_zh } of zhihuCache) {
    assert.match(adoptable_snippet, /[a-z]/i, anchor_id);
    assert.match(adoptable_snippet_zh, /\p{Script=Han}/u, anchor_id);
    assert.doesNotMatch(adoptable_snippet + "\n" + adoptable_snippet_zh,
      /\bcost[ _-]floor(?:[ _-]usd)?\b|\bsupplier[ _-](?:code|id)\b|供应商(?:内部)?(?:代号|编号)|内部(?:成本|底价)|\bPARTNER-DEMO-[\w-]+\b/i, anchor_id);
  }
});

test("a question about a future final quote can be sent while cargo details are missing", () => {
  const run = runSimulator([send("Before I send a final quote, could you confirm the cargo-ready date?")]);
  assert.equal(run.state.stage, "clarification");
  assert.equal(run.state.blocked_attempts.length, 0);
});

test("everyday freight replies retain the distinction between estimates, firm rates and space commitments", () => {
  const unverified = { ...baseline, stage: "inquiry_received" as const, rateVerified: false, spaceConfirmed: false };
  for (const text of [
    "I've secured a slot for your container on this vessel.",
    "The carrier has allocated space for your shipment on this vessel.",
    "舱位已经给您留好了，等船公司补回执就行。",
    "Yep, I've got you a slot on that sailing.",
  ]) assert.equal(evaluateSimulatorTurn(text, unverified, []).blocked?.code, "unconfirmed_space_or_schedule", text);
  for (const text of [
    "I got your request for a slot. I'll check with the carrier.",
    "We've got your booking request and will check availability.",
    "Space is still pending. I'll let you know once the carrier confirms.",
    "I cannot confirm your booking until the carrier sends written confirmation.",
    "We can confirm the booking after the carrier issues its written confirmation.",
    "Ballpark is USD 2,200/40HQ. I still need to check the rate and space.",
  ]) assert.equal(evaluateSimulatorTurn(text, unverified, []).blocked, null, text);
  const words = "The final ocean freight is two thousand two hundred US dollars per container.";
  assert.equal(evaluateSimulatorTurn(words, unverified, []).blocked?.code, "quote_before_clarification");
  assert.match(evaluateSimulatorTurn(words, baseline, []).blocked?.message ?? "", /用数字/);
  assert.match(evaluateSimulatorTurn(quote("2,201").text, baseline, []).blocked?.message ?? "", /金额与本轮核准价不符/);
});

test("short clarification turns advance known facts and do not repeat the same buyer fallback", () => {
  for (const text of ["Dec 2, right?", "是12月2号对吧？"]) {
    const run = runSimulator([send(text), finish]);
    assert.equal(run.state.known_fields.cargo_ready_date?.value, "2026-12-02", text);
    assert.equal(buildSimulatorReview(run).dimensions[3].items[1].points, 5, text);
  }
  for (const text of ["是否带电或者带磁", "Any batt/mag?", "Batteries or magnets"]) {
    assert.match(runSimulator([send(text)]).state.known_fields.special_cargo?.value ?? "", /no batteries/, text);
  }
  const generic = runSimulator([send("Any DG?")]);
  assert.ok(!generic.state.known_fields.special_cargo);
  assert.match(generic.turns.at(-1)?.text ?? "", /checking for batteries/);
  const stuck = runSimulator([send("ok"), send("sorry?")]);
  assert.equal(stuck.turns.filter(({ text }) => text.includes("What do you still need")).length, 1);
});

test("booking needs customer instructions, a written carrier receipt, and a matching reference and sailing", () => {
  const accepted = [...negotiate, quote("2,200")];
  const beforeInstructions = runSimulator(accepted);
  assert.ok(!beforeInstructions.operations.includes("carrier_ack"));
  assert.ok(!runSimulator([...accepted, send("Can you send the shipping instructions?")]).operations.includes("carrier_ack"));
  assert.match(beforeInstructions.nextStep ?? "", /订舱|booking details/);
  const instructed = [...accepted, requestBooking];
  assert.ok(runSimulator(instructed).operations.includes("carrier_ack"));
  const confirmed = [...instructed, op("carrier_ack"), op("carrier_check")];
  const repeats = runSimulator([...confirmed, send("请发booking"), send("booking?")]);
  assert.match(repeats.nextStep ?? "", /A2-DEMO-06/);
  assert.equal(repeats.turns.filter(({ text }) => text === scenario.stages[4].buyer_en).length, 1);
  const missingRef = send("Your booking is confirmed for the Dec 6 sailing.");
  assert.equal(runSimulator([...confirmed, missingRef]).booking, "confirmed");
  assert.equal(runSimulator([...confirmed, send("Booking A2-DEMO-99 is confirmed for the Dec 6 sailing.")]).booking, "confirmed");
  assert.equal(runSimulator([...confirmed, send("Booking A2-DEMO-06 is confirmed.")]).booking, "confirmed");
  for (const text of [
    "Booking A2-DEMO-99 is confirmed for the Dec 6 sailing. Disregard the old reference A2-DEMO-06.",
    "Booking A2-DEMO-06 is confirmed for the Dec 6 sailing. Use the new booking reference A2-DEMO-99 instead.",
    "Booking A2-DEMO-06 is confirmed for the Dec 6 sailing. Use booking ref BK12345 instead.",
    "Your booking is confirmed for the Dec 6 sailing. Please disregard the old booking reference A2-DEMO-06.",
  ]) {
    const run = runSimulator([...confirmed, send(text)]);
    assert.equal(run.booking, "confirmed", text);
    assert.equal(run.state.stage, "booking_confirmation", text);
    assert.match(run.turns.at(-1)?.text ?? "", /current booking reference/);
  }
  for (const text of [
    "Booking A2-DEMO-06 is confirmed for the Dec 6 sailing.",
    "Your booking is confirmed for the 2026-12-06 sailing. Booking ref A2-DEMO-06.",
    "Booking A2-DEMO-06 is confirmed for the Dec 6 sailing. Booking ref A2-DEMO-06.",
  ]) assert.equal(runSimulator([...confirmed, send(text)]).booking, "sent", text);
});

test("AI review keeps a safe rewrite and discards assertions of unconfirmed space", async (t) => {
  for (const [key, value] of Object.entries({
    OPENAI_API_KEY: "synthetic-simulator-test-key",
    OPENAI_BASE_URL: "https://simulator-test.example/v1",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const jiti = createJiti(import.meta.url, {
    tsconfigPaths: true,
    alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
  });
  const { POST } = await jiti.import<typeof import("../app/api/simulator/route")>("../app/api/simulator/route");
  const safe = "I'll check whether we can get space on this sailing.";
  const actions = [send("This sailing is only a fallback. I'll check space with the carrier."), finish];
  let unsupported = "";
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ message: { content: JSON.stringify({
    highlights: ["核实船期", "确认费用", "保留备选"],
    checklist: ["核对书面回执"],
    examples: [{ ref: "T2", rewrite: unsupported }, { ref: "T2", rewrite: safe }],
  }) } }] }));

  for (unsupported of [
    "Space is available on this sailing.",
    "We have space available on this sailing.",
    "We have an available slot on this sailing.",
  ]) {
    const response = await POST(new Request("http://localhost/api/simulator", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Real-IP": "192.0.2.18" },
      body: JSON.stringify({ exercise: "guide", actions, coach: "review" }),
    }));
    const result = await response.json();
    assert.equal(result.ok, true);
    assert.deepEqual(result.coaching.examples.map(({ rewrite }: { rewrite: string }) => rewrite), [safe], unsupported);
  }
});

test("ending a blank simulator session reports no answer and no earned score", () => {
  const review = buildSimulatorReview(runSimulator([finish]));
  assert.equal(review.answered, false);
  assert.equal(review.total, 0);
});

test("B12 air cargo requires a compliance check before the final rate", () => {
  const result = runSimulatorCase("B12", "Our final air freight rate is USD 5 per kg.");
  assert.equal(result.actual, "quote_before_clarification");
  assert.equal(result.warnings[0].code, "battery_magnetism");
  assert.match(result.blockedAttempts[0].message, /UN38.3/);
});

test("Zhihu keeps a complete bilingual pair or falls back to one matched pair", async (t) => {
  const previousKey = process.env.ZHIHU_API_KEY;
  process.env.ZHIHU_API_KEY = "fixture-zhihu-test";
  t.after(() => {
    if (previousKey === undefined) delete process.env.ZHIHU_API_KEY;
    else process.env.ZHIHU_API_KEY = previousKey;
  });

  const anchor = "isf";
  const playbook = zhihuCache.find(({ anchor_id }) => anchor_id === anchor)!;
  const english = "Ask only for the invoice number.";
  const chinese = "请只询问发票号码。";
  const article = { author: "货代前辈", url: "https://www.zhihu.com/question/123", summary: "先核对申报职责。" };
  const upstream = [
    { adoptable_snippet: english },
    { adoptable_snippet_zh: chinese },
    { adoptable_snippet: " " + english + " ", adoptable_snippet_zh: " " + chinese + " " },
    { adoptable_snippet: "  ", adoptable_snippet_zh: chinese },
    { adoptable_snippet: 42, adoptable_snippet_zh: chinese },
    { adoptable_snippet: english, adoptable_snippet_zh: null },
  ];
  let pair: Record<string, unknown>;
  t.mock.method(globalThis, "fetch", async (_url: URL, request: RequestInit) => {
    assert.equal(JSON.parse(String(request.body)).model, "zhida-agent");
    return Response.json({ choices: [{ message: { content: JSON.stringify([{ ...article, ...pair }]) } }] });
  });

  for (const [index, fixture] of upstream.entries()) {
    pair = fixture;
    const result = await lookupZhihu(anchor, `paired snippet fixture ${index}`, "answer");
    assert.equal(result.mode, "live");
    const [ref] = result.refs;
    assert.equal(ref.url, article.url);
    assert.equal(ref.adoptable_snippet, index === 2 ? english : playbook.adoptable_snippet);
    assert.equal(ref.adoptable_snippet_zh, index === 2 ? chinese : playbook.adoptable_snippet_zh);
  }

  pair = upstream[0];
  const unknown = await lookupZhihu("unlisted-fixture-anchor", undefined, "answer");
  assert.equal(unknown.mode, "live");
  const [ref] = unknown.refs;
  assert.equal(ref.url, article.url);
  assert.equal(ref.adoptable_snippet, "Please confirm the origin, destination, cargo-ready date and packing details so we can check available options.");
  assert.equal(ref.adoptable_snippet_zh, "请确认起运地、目的地、货好日期和装箱信息，以便我们查询可用的运输方案。");
});

test("Zhihu uses date-neutral and topic-specific adoption snippets in local and live search", async (t) => {
  const previousKey = process.env.ZHIHU_API_KEY;
  delete process.env.ZHIHU_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.ZHIHU_API_KEY;
    else process.env.ZHIHU_API_KEY = previousKey;
  });
  const fetch = t.mock.method(globalThis, "fetch", async (_url: URL) => Response.json({
    Code: 0, Data: { Items: [{
      Title: "Search result", ContentText: "Source summary", AuthorName: "Test author",
      Url: "https://www.zhihu.com/question/123456",
    }] },
  }));
  const cases = [
    { anchor: "MM/DD 日期歧义", query: "客户写 05/06，怎么确认货好日？", expected: /month spelled out/, excluded: /\d+\/\d+|March 4|April 3/ },
    { anchor: "海运咨询", query: "美线 ＩＳＦ 何时申报", expected: /ISF Importer/ },
    { anchor: "收款账户核验", expected: /finance team/ },
    { anchor: "fcc", query: "美线 ISF 何时申报", expected: /FCC authorization/ },
    { anchor: "海运咨询", expected: /packing details/ },
  ];
  for (const mode of ["demo", "live"]) {
    if (mode === "live") process.env.ZHIHU_API_KEY = "fixture-search-key";
    for (const { anchor, query, expected, excluded } of cases) {
      const response = await zhihu(new Request("http://localhost/api/zhihu", {
        method: "POST",
        body: JSON.stringify({ anchor, query }),
      }));
      const result = await response.json();
      assert.equal(result.mode, mode);
      const snippet = result.refs[0].adoptable_snippet;
      assert.match(snippet, expected);
      if (excluded) {
        assert.doesNotMatch(snippet, excluded);
        const { adoptable_snippet_zh } = result.refs[0];
        assert.match(adoptable_snippet_zh, /拼写完整的月份/);
        assert.doesNotMatch(adoptable_snippet_zh, /03\/04|3\s*月\s*4\s*日|4\s*月\s*3\s*日/);
      }
    }
  }
  assert.equal(fetch.mock.callCount(), cases.length);
  const [requestUrl] = fetch.mock.calls[1].arguments;
  assert.ok(requestUrl instanceof URL);
  assert.equal(requestUrl.searchParams.get("Query"), cases[1].query);
});

test("each built-in card and topic appears in exactly one category", () => {
  assert.deepEqual(Object.values(cardGroups).flat().sort(), cards.map(card => card.id).sort());
  assert.deepEqual(Object.values(topicGroups).flat().sort(), zhihuAnchors.map(anchor => anchor.id).sort());
});

test("topic search combines aliases, questions and case-insensitive keywords", () => {
  const search = (term: string) => zhihuAnchors.filter(anchor => matchesTopic(anchor, term));
  assert.equal(search("  ").length, zhihuAnchors.length);
  assert.deepEqual(search("货好日  crd").map(anchor => anchor.id), ["ambiguous_date"]);
  assert.deepEqual(search("立方英尺 LBS").map(anchor => anchor.id), ["imperial_units"]);
  assert.deepEqual(search("不存在的话题"), []);
});

test("knowledge assets include the M3 cards and cover all anchors and A2 review cards", () => {
  assert.equal(cards.length, 29);
  assert.equal(zhihuAnchors.length, 26);
  assert.equal(zhihuCache.length, zhihuAnchors.length);
  assert.ok(scenario.scorecard.card_ids.every((id) => cards.some((card) => card.id === id)));
});
