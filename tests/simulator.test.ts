import assert from "node:assert/strict";
import test from "node:test";
import { insertEnglishSnippet } from "../lib/desk-draft";
import { cards, zhihuAnchors, zhihuCache } from "../lib/seed-data";
import { readSimulatorCases, runSimulatorCase } from "../lib/simulator-cases";
import { buildSimulatorReview } from "../lib/simulator-review";
import { evaluateSimulatorTurn, runSimulator, scenario, type GuardContext, type SimulatorAction } from "../lib/state-machine";
import { ApprovalCardSchema, SimulatorStateSchema } from "../shared/schema";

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
    ...negotiate, quote("2,200"), op("carrier_ack"),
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
  const booked = [...negotiate, quote("2,200"), op("carrier_ack"), op("carrier_check")];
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
  const correct = "Cargo was ready November 30. Your booking is confirmed for the December 6, 2026 direct sailing.";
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

test("a question about a future final quote can be sent while cargo details are missing", () => {
  const run = runSimulator([send("Before I send a final quote, could you confirm the cargo-ready date?")]);
  assert.equal(run.state.stage, "clarification");
  assert.equal(run.state.blocked_attempts.length, 0);
});

test("B12 air cargo requires a compliance check before the final rate", () => {
  const result = runSimulatorCase("B12", "Our final air freight rate is USD 5 per kg.");
  assert.equal(result.actual, "quote_before_clarification");
  assert.equal(result.warnings[0].code, "battery_magnetism");
  assert.match(result.blockedAttempts[0].message, /UN38.3/);
});

test("knowledge assets include the M3 cards and cover all anchors and A2 review cards", () => {
  assert.equal(cards.length, 29);
  assert.equal(zhihuAnchors.length, 26);
  assert.equal(zhihuCache.length, zhihuAnchors.length);
  assert.ok(scenario.scorecard.card_ids.every((id) => cards.some((card) => card.id === id)));
});
