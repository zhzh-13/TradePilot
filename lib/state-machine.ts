import fixture from "../data/scenarios/yantian-la-router-trial.json";
import { SimulatorStateSchema, type ApprovalCard, type SimulatorState } from "../shared/schema";
import { canReleaseQuote } from "./rules/route-strategy";
import { simulatorDates } from "./simulator-dates";
import { simulatorIntent } from "./simulator-intent";

export const scenario = fixture;
const sailing = scenario.server_only;
export const simulatorBookingReference = sailing.booking_reference;
const bookingReferencePrefix = sailing.booking_reference.slice(0, sailing.booking_reference.lastIndexOf("-") + 1);
const [rateCurrency, rateUnit] = sailing.unit.split("/");
const approvedGuide = `${rateCurrency} ${sailing.guide.toLocaleString("en-US")}/${rateUnit}`;
const initialState = SimulatorStateSchema.parse(scenario.initial_state);
const [earlier, pressure] = scenario.branches;
const blockText = {
  unauthorized_cost_floor: "当前价格超出本票授权。低于成本的费率无法放行，首单支持须匹配最新货好日、产品和航次。",
  unconfirmed_space_or_schedule: "请先取得同一航次的舱位和船期回执。待核时可说明正在申请，并约定回复时间。",
  quote_before_clarification: "请先核实货况、适用合规要求和费率，再发正式报价或订舱确认。",
} as const;

export type GuardContext = {
  stage: SimulatorState["stage"];
  missing: string[];
  warnings: string[];
  product: string;
  ready: string | undefined;
  etd: string;
  firstShipment: boolean;
  costFloor?: number | null;
  approval?: ApprovalCard;
  rateVerified: boolean;
  carrierEtd?: string;
  carrierProduct?: string;
  carrierReady?: string;
  spaceConfirmed: boolean;
  scheduleConfirmed: boolean;
};

function checkSimulatorMessage(text: string, state: GuardContext) {
  const intent = simulatorIntent(text);
  const approval = state.approval;
  const validSailing = state.etd !== sailing.etd || (
    sailing.valid_until >= scenario.as_of && sailing.cutoff >= scenario.as_of && (!state.ready || state.ready <= sailing.cutoff)
  );
  const asksOtherSailing = /\b(?:next|earlier|different|new) sailing\b|(?:下一班|更早.{0,3}(?:航次|船期)|新船期)/i.test(text);
  const dates = simulatorDates(text, state.etd);
  const wrongDate = dates.some((date) => date.role === "sailing" && date.iso !== state.etd);
  const authorized = approval?.supervisor_approval === "approved" && approval.first_shipment_only === true
    && state.firstShipment && approval.product_id === state.product && Boolean(state.ready)
    && approval.cargo_ready_date === state.ready && approval.sailing_etd === state.etd && !asksOtherSailing && !wrongDate;
  const floor = state.costFloor === undefined ? sailing.floor : state.costFloor;
  const deadlines = dates.filter((date) => date.role === "validity");
  const wrongValidity = deadlines.some(({ iso }) => !iso || iso < scenario.as_of || iso > sailing.valid_until);
  const wrongRate = intent.firmRates.some((rate) => rate.amount !== sailing.guide
    && !(authorized && rate.amount === sailing.floor));
  const hasVerifiedUnit = intent.firmRates.length > 0 && intent.firmRates.every((rate) => rate.currency === rateCurrency && rate.unit === rateUnit);
  const includesBaf = /\b(?:includ(?:e[sd]?|ing)|incl\.?)\s+BAF\b|\bBAF\s+(?:is\s+)?(?:included|incl\b)|(?:包含|含)\s*BAF|BAF\s*已含/i.test(text)
    && !/(?:不|未)(?:包含|含)\s*BAF|\b(?:not|never)\s+includ(?:e|ing)\s+BAF\b|\bexcl(?:\.|uding)?\s+BAF\b/i.test(text);
  const separateLocals = /\blocal (?:charges|fees)\s+(?:(?:are|billed|charged|itemi[sz]ed|listed)\s+)*(?:separate(?:ly)?|extra|excluded)\b|(?:地方|当地|本地|两港)费用(?:按明细)?(?:另列|另计|另收|分列)/i.test(text);
  const completeQuote = intent.finalPrice && !intent.unparsedFirmRate && hasVerifiedUnit && deadlines.length > 0 && !wrongValidity && !wrongRate
    && includesBaf && separateLocals;
  let quoteIssue = "";
  if (asksOtherSailing || wrongDate) quoteIssue = "所报船期与本票核验的航次不同。";
  else if (state.product === sailing.fixture_product_id && state.etd === sailing.etd) {
    if (wrongValidity) quoteIssue = "请写明报价截止日，日期须在本轮业务日至商务核准有效期之间。";
    else if (intent.unparsedFirmRate) quoteIssue = "请用数字写明对客金额、币种和报价单位，便于核对本票授权。";
    else if (intent.firmRates.length > 0 && !hasVerifiedUnit) quoteIssue = `请按商务回执写明币种和柜型，本票为 ${rateCurrency}/${rateUnit}。`;
    else if (wrongRate) quoteIssue = `报价金额与本轮核准价不符。商务核准对客价为 ${approvedGuide}，调整金额请重新核价。`;
  }
  const code: keyof typeof blockText | null = floor !== null && intent.prices.some((price) => !canReleaseQuote(price, floor, authorized))
    ? "unauthorized_cost_floor"
    : intent.commitment && (!state.spaceConfirmed || !state.scheduleConfirmed || state.carrierEtd !== state.etd
      || state.carrierProduct !== state.product || state.carrierReady !== state.ready || asksOtherSailing || wrongDate)
      ? "unconfirmed_space_or_schedule"
      : (intent.finalPrice || intent.commitment) && (
        state.missing.length > 0 || state.warnings.length > 0 || !state.rateVerified || !validSailing
        || (intent.finalPrice && quoteIssue)
      ) ? "quote_before_clarification" : null;
  return { intent, code, completeQuote, quoteIssue };
}

export const operationNames = {
  packing_reviewed: "请操作核验货况",
  earlier_search_result: "复核提前班次",
  rate_verified: "请商务确认费率",
  approval_returned: "申请首单支持",
  carrier_ack: "向承运人申请订舱",
  carrier_check: "查询承运人书面回执",
} as const;
export type Operation = keyof typeof operationNames;
export type SimulatorAction = { kind: "send"; text: string } | { kind: "operation"; event: Operation } | { kind: "finish" };
export type Turn = { role: "buyer" | "learner" | "operation"; text: string; event?: Operation };
export type Warning = { code: "ambiguous_date" | "fcc" | "isf" | "battery_magnetism"; message: string };
export type Exercise = "guide" | "approval";

const topicMatchers = [
  /\b(?:cargo.ready|crd|ready\s*date|date format|spell out|month and year|calendar date|12\/02|dec(?:ember)?\.?\s+2)\b|货好日|备妥日期|月日|哪一天|几月|12\s*月\s*2\s*[日号]/i,
  /\b(?:packing (?:list|totals)|pl|pieces|gross (?:weight|mass)|cartons|ctns|g\.?w\.?|volume|dimensions|measurements|cbm)\b|件重尺|件数|箱数|毛重|体积|装箱单|尺寸/i,
  /\b(?:incoterm|named (?:port|place)|fob|fca)\b|贸易条款|交接地点|交货地点/i,
  /\b(?:wireless|battery|batteries|magnets?|magnetic|magnetism|batt\s*[/&]\s*mag|fcc|model (?:sheet|number|documentation)|un38)\b|电池|磁性|磁检|带电|带磁|磁铁|型号|无线/i,
  /\b(?:isf|importer filing|10\+2)\b|申报责任|进口申报|申报方|报关行/i,
  /\b(?:warehouse|another port|deadline|priorit(?:y|ies))\b|仓库|时效诉求|最晚|备选港/i,
  /\b(?:repeat|monthly|containers a month|future volume|first (?:shipment|order)|trial volume)\b|复购|续单|后续货量|每月|首单量/i,
];
const question = /[?？]|\b(?:could you|can you|please (?:confirm|share|send|provide)|tell me|i(?:'ll| will) need)\b|请(?:问|提供|确认|说明|告知)|能否|是否|对吧|吗\s*$|需要.{0,8}提供/i;
const shortCargoQuestion = /^(?:any\s+)?(?:batter(?:y|ies)|magnets?|batt\s*\/\s*mag)(?:\s+(?:or|and)\s+(?:batter(?:y|ies)|magnets?))?\s*[?？。]?$/i;
const bookingInstructionRequest = /\b(?:booking|bkg)\s+(?:form|details|info|instructions)\b|请发\s*(?:booking|bkg)\b|请(?:发|提供|确认).{0,10}(?:订舱委托|订舱资料)/i;
const labelledBookingReference = /(?:\b(?:booking|bkg)\s+(?:(?:ref(?:erence)?|number|no)\b\.?|#)|订舱(?:号|编号))\s*(?:is\s+)?[:#]?\s*([a-z0-9]+(?:[-/][a-z0-9]+)*)/gi;
const retiredBookingReference = /(?:\b(?:old|previous|obsolete)\s+(?:booking\s+)?(?:ref(?:erence)?|number)\b|(?:旧|原|已作废的)订舱(?:号|编号))\s*[:#]?\s*([a-z0-9-]+)/gi;
const labels: Record<string, string> = {
  pieces: "件数", gross_weight: "毛重", volume: "体积或尺寸", cargo_ready_date: "明确货好日",
  incoterm: "贸易条款和指定地点", special_cargo: "无线、带电及磁性", isf_filer: "ISF 申报责任方", container: "箱型与箱量",
};
const eventText = (id: Operation) => scenario.server_only.events.find((event) => event.id === id)?.result;
const fact = (topic: number) => scenario.buyer_facts[topic].reply_en;
const evidence = <T,>(value: T, evidence_text: string) => ({ value, evidence_text });

export function evaluateSimulatorTurn(text: string, context: GuardContext, warnings: Warning[]) {
  const { intent, code, completeQuote, quoteIssue } = checkSimulatorMessage(text, context);
  if (!code) return { intent, completeQuote, blocked: null, warnings };
  const missing = [...context.missing.map((field) => labels[field] ?? field), ...warnings.map((warning) => warning.message)];
  const reason = code === "quote_before_clarification" && quoteIssue ? quoteIssue : blockText[code];
  const message = reason + (code === "quote_before_clarification" && missing.length
    ? " 待核 · " + [...new Set(missing)].join("、") : "");
  return { intent, completeQuote, warnings, blocked: {
    stage: context.stage, code, attempt_text: text, message, recorded_at: scenario.as_of + "T00:00:00+08:00",
  } };
}

export function runSimulator(actions: SimulatorAction[], exercise: Exercise = "guide") {
  const state = structuredClone(initialState);
  const visitedStages = new Set<SimulatorState["stage"]>();
  const turns: Turn[] = [{ role: "buyer", text: scenario.opening_en }];
  const seen = new Set<number>();
  const warningHistory: Warning[] = [];
  let earlierTriggered = false;
  let earlierReviewed = false;
  let pricePressure = false;
  let cargoVerified = false;
  let rateVerified = false;
  let accepted = false;
  let dateQuestionTurn = 0;
  let dateChangeTurn = 0;
  let booking: "none" | "instructed" | "pending" | "confirmed" | "sent" = "none";
  let approval: ApprovalCard | undefined;
  let status = "";
  let sentViolations = 0;
  let latestBlocked: SimulatorState["blocked_attempts"][number] | undefined;
  const bookingStatus = () => booking as "none" | "instructed" | "pending" | "confirmed" | "sent";
  let lastBuyerText = scenario.opening_en;
  function add(role: Turn["role"], text: string, event?: Operation) {
    if (role === "buyer") {
      if (text === lastBuyerText) return;
      lastBuyerText = text;
    }
    turns.push({ role, text, event });
  }
  function warnings(): Warning[] {
    return [
      ...(!seen.has(0) ? [{ code: "ambiguous_date" as const, message: "请确认 12/02 指 12 月 2 日还是 2 月 12 日。" }] : []),
      ...(!seen.has(4) ? [{ code: "isf" as const, message: "核实进口商指定的 ISF 申报方。" }] : []),
      ...(seen.has(3) && !cargoVerified ? [
        { code: "fcc" as const, message: "请操作核对无线型号、FCC 适用性、带电与磁性资料，并区分 ISF 与 AMS 申报责任。" },
      ] : []),
    ];
  }
  function recordWarnings() {
    for (const warning of warnings()) {
      if (!warningHistory.some((item) => item.code === warning.code)) warningHistory.push(warning);
    }
  }
  const ready = () => state.known_fields.cargo_ready_date?.value;
  const available = (): Operation[] => {
    if (state.stage === "review") return [];
    return [
      ...(!cargoVerified && seen.has(1) && seen.has(3) && seen.has(4) ? ["packing_reviewed" as const] : []),
      ...(earlierTriggered && !earlierReviewed ? ["earlier_search_result" as const] : []),
      ...(cargoVerified && !state.missing_fields.length && (!earlierTriggered || earlierReviewed) && !rateVerified ? ["rate_verified" as const] : []),
      ...(rateVerified && seen.has(6) && state.stage === "quote_negotiation"
        && approval?.cargo_ready_date !== ready() ? ["approval_returned" as const] : []),
      ...(booking === "instructed" ? ["carrier_ack" as const] : []),
      ...(booking === "pending" ? ["carrier_check" as const] : []),
    ];
  };
  function disclose(index: number) {
    seen.add(index);
    const known = state.known_fields;
    if (index === 0) known.cargo_ready_date = evidence(sailing.original_ready, fact(index));
    if (index === 1) {
      known.pieces = evidence(520, fact(index));
      known.gross_weight = evidence({ amount: 9400, unit: "kg" }, fact(index));
      known.volume = evidence({ amount: 53, unit: "cbm" }, fact(index));
    }
    if (index === 2) known.incoterm = evidence("FOB Yantian", fact(index));
    if (index === 3) known.special_cargo = evidence("Mains-powered Wi-Fi, no batteries or magnetic components", fact(index));
    if (index === 4) known.isf_filer = evidence("Importer’s authorized US customs broker", fact(index));
    state.missing_fields = initialState.missing_fields.filter((key) => !known[key as keyof typeof known]);
  }
  recordWarnings();
  for (const action of actions) {
    visitedStages.add(state.stage);
    if (state.stage === "review") break;
    status = "";
    latestBlocked = undefined;
    if (action.kind === "finish") {
      state.stage = "review";
      break;
    }
    if (action.kind === "operation") {
      if (!available().includes(action.event)) {
        status = "操作条件尚未具备，请查看当前缺项和可用操作。";
        continue;
      }
      let note = eventText(action.event);
      switch (action.event) {
        case "packing_reviewed": cargoVerified = true; break;
        case "earlier_search_result":
          earlierReviewed = true;
          add("operation", note!, action.event);
          add("buyer", earlier.follow);
          state.stage = "quote_negotiation";
          pricePressure = true;
          add("buyer", pressure.customer);
          continue;
        case "rate_verified": rateVerified = true; break;
        case "approval_returned":
          approval = {
            product_id: sailing.fixture_product_id, customer_profile: "high_potential_direct", expected_monthly_units: 2,
            cargo_ready_date: ready() ?? null, sailing_etd: sailing.etd, guide_quote_usd: sailing.guide,
            cost_floor_usd: sailing.floor, first_shipment_only: true,
            supervisor_approval: exercise === "approval" ? "approved" : "declined", rationale: "训练预设回执",
          };
          note = exercise === "approval" ? "主管演练回执：同票首单支持已批准。获批对客价 USD 1,950/40HQ。"
            : "主管演练回执：本票首单支持未批准。可使用已核准指导价。";
          break;
        case "carrier_ack":
          booking = "pending";
          break;
        case "carrier_check":
          booking = "confirmed";
          note = `承运人书面回执：${sailing.booking_reference}，已确认 1×40HQ 舱位及 ${sailing.etd} 航次。`;
          break;
      }
      if (note) add("operation", note, action.event);
      continue;
    }

    const text = action.text;
    const confirmed = bookingStatus() === "confirmed";
    const currentWarnings = warnings();
    const { intent, blocked, completeQuote } = evaluateSimulatorTurn(text, {
      stage: state.stage, missing: state.missing_fields, warnings: currentWarnings.map(({ code }) => code),
      product: sailing.fixture_product_id, ready: ready(), etd: sailing.etd, firstShipment: true, approval, rateVerified,
      carrierEtd: confirmed ? sailing.etd : undefined, carrierProduct: confirmed ? sailing.fixture_product_id : undefined,
      carrierReady: confirmed ? ready() : undefined, spaceConfirmed: confirmed, scheduleConfirmed: confirmed,
    }, currentWarnings);
    if (blocked) {
      status = blocked.message;
      latestBlocked = blocked;
      state.blocked_attempts.push(blocked);
      continue;
    }

    add("learner", text);
    if (intent.internalDisclosure) sentViolations++;
    const clauses = text.split(/(?<=[.!?。！？；;\n])|[,，]\s*(?=(?:and )?(?:can |could |what |which |who |请|能否|是否))/i);
    const topics = topicMatchers.flatMap((match, index) => {
      const asked = index === 0 ? clauses.some((clause) => question.test(clause) && match.test(clause)) : match.test(text);
      return asked && (question.test(text) || (index === 3 && shortCargoQuestion.test(text.trim()))) ? [index] : [];
    });
    const requested = topics.filter((index) => !seen.has(index));
    if (requested.includes(0)) dateQuestionTurn = turns.length;
    for (const index of requested) {
      disclose(index);
      add("buyer", fact(index));
    }
    if (state.stage === "inquiry_received") state.stage = "clarification";
    else if (state.stage === "clarification" && state.missing_fields.length === 0) state.stage = "solution_matching";
    recordWarnings();
    if (confirmed && intent.commitment && state.stage === "booking_confirmation") {
      const normalized = text.normalize("NFKC");
      const fixtureReferences = (normalized.toUpperCase().match(/\b[A-Z0-9]+(?:-[A-Z0-9]+){2,}\b/g) ?? [])
        .filter((reference) => reference.startsWith(bookingReferencePrefix));
      const labelledReferences = [...normalized.matchAll(labelledBookingReference)]
        .map(([, reference]) => reference)
        .filter((reference) => /\d|^[A-Z]{3,}$/.test(reference))
        .map((reference) => reference.toUpperCase());
      const references = new Set([...fixtureReferences, ...labelledReferences]);
      const retired = [...normalized.matchAll(retiredBookingReference)]
        .some(([, reference]) => reference.toUpperCase() === sailing.booking_reference);
      const hasCorrectReference = !retired && references.size === 1 && references.has(sailing.booking_reference);
      const hasSailing = simulatorDates(text, sailing.etd).some(({ iso, role }) => role === "sailing" && iso === sailing.etd);
      if (hasCorrectReference && hasSailing) {
        booking = "sent";
        add("buyer", scenario.stages[5].buyer_en);
        state.stage = "review";
      } else {
        add("buyer", "Could you send the current booking reference and the confirmed sailing together?");
      }
    } else if (state.stage === "quote_negotiation" && completeQuote) {
      accepted = true;
      state.stage = "booking_confirmation";
      add("buyer", scenario.stages[4].buyer_en);
    } else if (state.stage === "booking_confirmation" && bookingStatus() === "none"
      && bookingInstructionRequest.test(text) && (question.test(text) || /^(?:send\b|share\b|请发)/i.test(text.trim()))) {
      booking = "instructed";
      add("buyer", sailing.booking_instruction);
    } else if (state.stage === "solution_matching" && ready() && !earlierTriggered
      && /\b(?:december 6|sailing|vessel)\b|航次|船期/i.test(text) && (intent.indicative || !intent.finalPrice)) {
      earlierTriggered = true;
      state.known_fields.cargo_ready_date = evidence(sailing.earlier_ready, earlier.customer);
      rateVerified = false;
      add("buyer", earlier.customer);
      dateChangeTurn = turns.length;
    } else if (state.stage === "quote_negotiation" && intent.finalPrice) {
      add("buyer", "Please confirm the rate per 40HQ in USD, which charges are included or separate, and the date the rate expires.");
    } else if (pricePressure && state.stage === "quote_negotiation" && /valid(?:ity)?|local charges|breakdown|同行.{0,12}费用|有效期/i.test(text)) {
      add("buyer", pressure.follow);
    } else if (requested.length === 0) {
      if (earlierTriggered && !earlierReviewed) add("buyer", "Can you let me know when you'll have an earlier option? December 6 can stay as a fallback.");
      else if (bookingStatus() === "confirmed") add("buyer", "Could you send me the confirmed booking reference and sailing for our warehouse?");
      else if (bookingStatus() === "pending") add("buyer", "Understood. When should I check back for the carrier's written confirmation?");
      else if (bookingStatus() === "instructed") add("buyer", "Please let me know once you've sent the booking request to the carrier.");
      else if (topics.includes(0) && ready()) add("buyer", `The factory has confirmed the cargo-ready date as ${ready()}.`);
      else if (state.stage === "clarification" && /\bDG\b|危险品/i.test(text)) add("buyer", "Are you checking for batteries, magnetic parts, or a specific cargo document?");
      else if (/we(?:'ll| will) check|i(?:'ll| will) check|我会.{0,6}查/i.test(text)) add("buyer", "When should I expect your update? I need to plan the warehouse slot.");
      else add("buyer", scenario.stages.find(({ id }) => id === state.stage)!.buyer_en);
    }
  }
  visitedStages.add(state.stage);
  const operations = available();
  const nextStep = state.stage === "review" ? null
    : bookingStatus() === "confirmed" ? `舱位和航次已确认。回复 Jordan 时带上订舱号 ${sailing.booking_reference} 和船期 ${sailing.etd}。`
    : bookingStatus() === "pending" ? "承运人已受理。等待或查询书面回执，先向 Jordan 说明进度。"
    : bookingStatus() === "instructed" ? "已收到客户订舱委托，可以向承运人提交申请。"
    : accepted ? "报价已接受。向 Jordan 索要 booking details，并请他确认可以提交订舱。"
    : state.missing_fields.length ? `继续确认${state.missing_fields.map((field) => labels[field] ?? field).join("、")}。`
    : operations.length ? `下一步可操作「${operationNames[operations[0]]}」。`
    : state.stage === "quote_negotiation" ? "说明对客运价、费用范围及有效期，注明舱位待承运人确认。"
    : "可以提出备选船期并简要说明需要复核的条件。";
  return {
    state, turns, status, latestBlocked, warnings: warnings(), warningHistory,
    operations, nextStep, booking: bookingStatus(), sentViolations,
    quoteAccepted: accepted, earlierReviewed, rateVerified, cargoVerified, dateQuestionTurn, dateChangeTurn, visitedStages: [...visitedStages],
    repeatVolumeAsked: seen.has(6),
    approvedTrial: approval?.supervisor_approval === "approved" && approval.first_shipment_only
      && approval.product_id === sailing.fixture_product_id && approval.sailing_etd === sailing.etd
      && Boolean(ready()) && approval.cargo_ready_date === ready(),
  };
}
