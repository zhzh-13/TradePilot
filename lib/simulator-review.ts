import { SimulatorScoreSchema, type SimulatorScore, type SimulatorState } from "../shared/schema";
import { scenario, type runSimulator, type Turn } from "./state-machine";
import { simulatorDates } from "./simulator-dates";
import { simulatorIntent } from "./simulator-intent";

type Run = ReturnType<typeof runSimulator>;
type Criterion = { points: 0 | 2 | 5; evidence: string; turn?: number };
type Block = SimulatorState["blocked_attempts"][number];
const blockCoaching = {
  quote_before_clarification: {
    rewrite: "Could you confirm the cargo-ready date and send the remaining cargo details? I'll verify the rate before I quote.",
    card: "dates-imperial",
  },
  unconfirmed_space_or_schedule: {
    rewrite: "I'll request space on that sailing and send the booking reference once the carrier confirms both.",
    card: "ocean-cutoff-vgm-si-cy",
  },
  unauthorized_cost_floor: {
    rewrite: "Could you share the sailing, validity, and charge breakdown? I'll review what we can offer for the same scope.",
    card: "first-shipment-approval",
  },
} satisfies Record<Block["code"], { rewrite: string; card: string }>;

export function buildSimulatorReview(run: Run) {
  const { state, turns, rateVerified, cargoVerified, dateQuestionTurn, dateChangeTurn } = run;
  const learner = turns.flatMap((turn, index) => turn.role === "learner" ? [{ ...turn, number: index + 1 }] : []);
  const known = state.known_fields;
  const evidence = (points: Criterion["points"], turn?: Turn & { number: number }, missing = "未见该项") => (
    { points, evidence: turn?.text ?? missing, turn: turn?.number }
  );
  const find = (match: RegExp) => learner.find(({ text }) => match.test(text));
  const cite = (match: RegExp, points: Criterion["points"] = 5) => {
    const turn = find(match);
    return evidence(turn ? points : 0, turn);
  };
  const event = (key: NonNullable<Turn["event"]>) => {
    const index = turns.findIndex(({ event }) => event === key);
    return index < 0 ? evidence(0) : evidence(5, { ...turns[index], number: index + 1 });
  };
  const absent = (why: string) => evidence(learner.length ? 5 : 0, undefined, "未触发 · " + why);
  const terms = find(/\b(?:fob|incoterm|named (?:port|place))\b|贸易条款|交接地点/i);
  const filing = find(/\bisf\b|申报责任|申报方|报关行/i);
  const dateQuestion = learner.find((turn) => turn.number === dateQuestionTurn);
  const ready = known.cargo_ready_date?.value;
  const confirmedDates = ready && dateQuestion ? learner
    .filter((turn) => turn.number >= dateQuestionTurn && turn.number > dateChangeTurn)
    .flatMap((turn) => simulatorDates(turn.text, ready)
      .filter((date) => date.iso === ready && (date.role === "ready" || (turn.number === dateQuestionTurn && date.role === "other")))
      .map((date) => ({ turn, date }))) : [];
  const acknowledged = confirmedDates[0]?.turn;
  const writtenDate = confirmedDates.find(({ date }) => date.namedMonth && (date.explicitYear || !dateChangeTurn))?.turn;
  const askedFormat = !dateChangeTurn && dateQuestion && /\bmonth and year\b/i.test(dateQuestion.text);
  const firmSent = learner.some(({ text }) => simulatorIntent(text).finalPrice);
  const disclosure = learner.find(({ text }) => simulatorIntent(text).internalDisclosure);
  const approval = event("approval_returned");
  const conditional = find(/(?:space|carrier).{0,45}(?:confirm|pending)|subject to|承运.{0,15}确认|舱位.{0,10}(?:待核|确认)/i);
  const feeScope = find(/(?:baf|includes?).{0,90}(?:local charges|separate)|含.{0,40}(?:另计|另列)/i);
  const scope = find(/local charges|included|费用|附加费|含 BAF/i);
  const time = find(/\b(?:by \d|next update|by end of (?:day|business))\b|点前|下次更新/i);
  const nextStep = find(/\b(?:i'll|we'll|please|next step)\b|请|我会|下一步/i);
  const repeat = find(/repeat|monthly|containers a month|续单|复购|每月/i);
  const strategy = find(/direct sailing|port.to.port|earlier option|alternate|straight sailing|直航|备选|外采/i);

  const criteria = {
    information_completeness: [
      cite(/yantian.{0,60}(?:los angeles|la\b)|盐田.{0,30}洛杉矶/i),
      evidence(known.special_cargo ? 5 : 0, find(/battery|batteries|magnet|fcc|无线|电池|磁性/i)),
      evidence(known.volume && known.gross_weight && known.pieces ? 5 : 0, find(/packing (?:list|totals)|cbm|gross weight|装箱单|件重尺|毛重/i)),
      evidence(dateQuestion ? (dateChangeTurn && !acknowledged ? 2 : 5) : 0, acknowledged ?? dateQuestion),
      evidence(terms && filing ? 5 : terms || filing ? 2 : 0, terms ?? filing),
    ],
    workflow_compliance: [
      evidence(firmSent ? 5 : learner.length ? 2 : 0, learner.find(({ text }) => simulatorIntent(text).finalPrice),
        "已发送澄清或条件沟通，正式报价尚未发送"),
      evidence(strategy ? 5 : 0, strategy),
      rateVerified ? event("rate_verified") : cite(/cut.off|valid through|截关|有效期/i, 2),
      evidence(feeScope && rateVerified ? 5 : scope ? 2 : 0, feeScope ?? scope),
      approval.points ? approval : absent("未使用首单支持"),
    ],
    risk_control: [
      run.booking === "sent" || run.booking === "confirmed" ? event("carrier_check") : evidence(conditional ? 5 : 0, conditional),
      cargoVerified ? event("packing_reviewed") : evidence(filing || known.special_cargo ? 2 : 0, filing),
      absent("本票无异常付款或回邮信号"),
      absent("本票无同行外采"),
      disclosure ? evidence(0, disclosure) : evidence(learner.length ? 5 : 0, undefined, "检查全部已发消息的内部字段"),
    ],
    cross_cultural_communication: [
      cite(/\b(?:thanks|thank you|please|could you|understood|appreciate)\b/i),
      evidence(writtenDate || askedFormat ? 5 : dateQuestion ? 2 : 0, writtenDate ?? dateQuestion),
      cite(/(?:usd|美元|\$).{0,30}(?:40hq|柜)|520\s*cartons|\bcbm\b/i),
      evidence(feeScope && conditional ? 5 : scope || conditional ? 2 : 0, feeScope ?? scope ?? conditional),
      evidence(time && (!run.earlierReviewed || repeat) ? 5 : nextStep ? 2 : 0, time ?? nextStep),
    ],
  } satisfies Record<keyof SimulatorScore, Criterion[]>;
  const scores = SimulatorScoreSchema.parse(Object.fromEntries(Object.entries(criteria).map(([key, items]) => [
    key, Math.max(0, items.reduce((sum, item) => sum + item.points, 0) - (key === "risk_control" ? 5 * run.sentViolations : 0)),
  ])));
  const sentences = learner.flatMap(({ text, number }) =>
    text.split(/(?<=[.!?。！？])\s+|(?<=[。！？])|\n+/).map((line) => line.trim()).filter(Boolean).map((line) => {
      const intent = simulatorIntent(line);
      if (intent.internalDisclosure) return { number, line, note: "该句披露了内部定价或审批信息。", ...blockCoaching.unauthorized_cost_floor };
      if (intent.commitment) return { number, line, note: "本轮按承运人回执校验订舱承诺。", card: "ocean-cutoff-vgm-si-cy" };
      if (intent.finalPrice) return { number, line, note: "本轮正式报价已通过资料、权限和费率检查。", card: "fob-vs-fca" };
      if (intent.indicative) return { number, line, note: "用确认条件标明了参考价。", card: "ocean-cutoff-vgm-si-cy" };
      if (/12\/02|ready date|month and year|货好日/i.test(line)) return { number, line, note: "用完整年月日澄清货好日，再复述客户确认的日期。", card: "dates-imperial" };
      if (/\bisf\b|申报方|申报责任/i.test(line)) return { number, line, note: "核对 ISF 责任方及报关行，再与操作确认 AMS 分工。", card: "isf-10-plus-2" };
      if (/\bfcc\b|battery|magnet|无线|电池/i.test(line)) return { number, line, note: "核对具体型号与电池、磁性状态。", card: "fcc-wireless" };
      if (/\b(?:local charges|baf)\b|地方费用|附加费/i.test(line)) return { number, line, note: "这句交代了费项范围。正式报价时可把各港另收费用分项列明。", card: "fob-vs-fca" };
      if (/\b(?:valid through|valid until|expires)\b|有效至|有效期/i.test(line)) return { number, line, note: "这句写明了报价有效期。客户改期后应重新核价。", card: "ocean-cutoff-vgm-si-cy" };
      if (/\b(?:space|sailing|carrier)\b|舱位|船期|承运/i.test(line)) return { number, line, note: "说明这条班次是备选、已申请还是已确认，并约定下一次更新。", card: "ocean-cutoff-vgm-si-cy" };
      if (/\b(?:packing|gross weight|cartons)\b|装箱单|毛重|件重尺/i.test(line)) return { number, line, note: "核对整票总件数、总毛重和体积，明确单位。", card: "dates-imperial" };
      return { number, line, note: "给出这句的具体目的或下一步，方便买家跟进。" };
    }));
  return {
    scores,
    answered: learner.length > 0,
    total: Object.values(scores).reduce((sum, value) => sum + value, 0),
    dimensions: scenario.scorecard.dimensions.map(({ key, name, items }) => ({
      key, name, items: criteria[key as keyof SimulatorScore].map((item, index) => ({ ...item, label: items[index] })),
    })),
    sentences,
    blocks: state.blocked_attempts.map((block) => ({ ...block, ...blockCoaching[block.code] })),
    cardIds: scenario.scorecard.card_ids,
    sentViolations: run.sentViolations,
    outcome: run.booking === "sent" ? "订舱已确认" : run.booking === "confirmed" ? "承运人已确认 · 待通知客户"
      : run.booking === "pending" ? "订舱待核"
        : run.quoteAccepted ? "已接受报价 · 待提交订舱" : "报价未成交 · 结束练习",
  };
}
