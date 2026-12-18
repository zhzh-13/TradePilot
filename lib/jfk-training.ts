import { z } from "zod";
import { hasUnverifiedCustomerCommitment } from "./customer-commitments";
import { simulatorIntent } from "./simulator-intent";

export { JFK_CASE_ID, jfkTrainingHref } from "./jfk-case";
export const jfkTitle = "JFK 空运急单 · 模糊品名与合规风险应对";
export const jfkSource = "源自询盘工作台 · TP-JFK-01 · 脱敏改编案例";

export const jfkOpening = {
  subject: "Urgent Air Freight Quote to JFK",
  en: "We need your best air freight rates to JFK for two packages of industrial frame parts and accessories. The shipment includes aluminum profiles, small motors and wireless remote controllers. Please see the attached packing list. These are just ordinary accessories. Can you ship everything as general cargo and guarantee there will be no additional duties in the US? We need your quotation today.",
  zh: "请报两件工业框架零件和配件到 JFK 的最优空运费。货物包含铝型材、小型电机和无线遥控器，详见随附装箱单。能全部按普货走，并保证美国没有额外税费吗？今天需要报价。",
};

export const jfkRisks = [
  ["笼统品名", "按装箱单逐项核对具体品名、材质和用途。"],
  ["A1 · 铝型材", "中国原产 6063-T5 挤压铝型材，请进口方或报关代理复核美国双反适用范围。"],
  ["A5 · 电机", "核实磁性及承运人要求。"],
  ["A6 · 遥控器", "核实是否含电池，以及 FCC 射频授权是否适用。"],
] as const;

export const jfkSteps = [
  "询盘与风险应对", "商务推进", "训练复盘",
] as const;

export const jfkExamples = {
  risk: {
    en: "Thanks for the packing list. Please confirm each item’s specific name, material and use, whether the motors contain magnets, whether the remotes ship with batteries, and their FCC authorization status. Please ask your US broker to check whether AD/CVD applies to the aluminum profiles. I’ll check freight in parallel. Cargo acceptance and any import duties are subject to review.",
    zh: "感谢提供装箱单。请逐项确认具体品名、材质和用途，电机是否含磁，以及遥控器是否随货附电池、有无 FCC 授权。请美国报关代理复核铝型材是否适用双反。我会同步询运费，承运条件和进口税费待核。",
    wrong: "We can ship everything as general cargo and guarantee there will be no additional duties in the US.",
  },
  business: {
    en: "I’ll ask KJ for its air freight rate and schedule today. Space is still pending the carrier’s written confirmation. I’ll update you today, even if space is still pending.",
    zh: "我今天会向 KJ 询运费和班期，舱位仍待承运人书面确认。我今天会反馈进度，即便届时舱位仍待确认。",
    wrong: "Your space is confirmed. We have booked your slot on the KJ flight.",
  },
};

export const jfkFollowUp = {
  en: "Understood. Could you ask KJ for its rate and schedule today? Please let me know when you’ll update me if the carrier hasn’t confirmed space yet.",
  zh: "明白。能今天向 KJ 询价并核对班期吗？如果承运人还没确认舱位，请告诉我什么时候能收到进度。",
};

export type JfkStage = "risk" | "business" | "review";
const blockMessages = {
  private: "草稿含内部信息或联系方式。请删去这些内容后重试。",
  cargo: "货物含铝型材、电机和无线遥控器。承运条件待核，不能直接承诺全部按普货运输。",
  duty: "美国进口适用范围尚未核定。请进口方或报关代理复核双反及税费，避免免税或包清关承诺。",
  quote: "案例尚未取得报价或税则核验结果。请删去未经确认的金额、编码或税率。",
  space: "未取得承运人书面确认。请说明舱位仍待确认，并约定下一次更新时间。",
  unverified: "请删去未经核实的税费、清关或承运承诺。",
} as const;
type BlockReason = keyof typeof blockMessages;

const missingMessages = [
  "逐项补问具体品名、材质和用途",
  "核对电机磁性",
  "核对遥控器是否随货附电池及 FCC 射频授权",
  "请进口方或报关代理复核铝型材双反适用范围",
  "说明可以同步询运费，货物承运与进口税费须核实",
  "明确向 KJ 询价",
  "明确舱位以承运人书面确认为准",
  "给出明确的下一次更新时间"
] as const;
const safeActions = [
  z.object({ kind: z.literal("outcome"), blocked: z.array(z.enum(Object.values(blockMessages))).max(6),
    missing: z.array(z.enum(missingMessages)).max(5) }).strict(),
  z.object({ kind: z.literal("private-block"), reasons: z.array(z.enum(["cargo", "duty", "quote", "space", "unverified"])).max(5) }).strict(),
  z.object({ kind: z.literal("finish") }).strict(),
] as const;
export const jfkCoachingActionsSchema = z.array(z.discriminatedUnion("kind", safeActions)).min(1).max(60);
export const jfkActionsSchema = z.array(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("standard-reply"), stage: z.enum(["risk", "business"]) }).strict(),
  z.object({ kind: z.literal("reply"), text: z.string().trim().min(1).max(1600) }).strict(),
  ...safeActions,
])).max(60);
export type JfkAction = z.infer<typeof jfkActionsSchema>[number];
type DrillStage = Exclude<JfkStage, "review">;

const cargoClaim = /\b(?:as|is|are|classif(?:y|ied) as)\s+(?:all\s+)?(?:ordinary|general|non[- ]hazardous) cargo\b|(?:按|作|当作|视为|是|走)(?:普通货物|普货|一般货物)/gi;
const dutyClaim = /\b(?:no (?:additional |extra |import |us |customs )*(?:dut(?:y|ies)|tax(?:es)?)|duty[- ]free|zero (?:dut(?:y|ies)|tax(?:es)?)|guarantee(?:d)? (?:the )?(?:duties|taxes))\b|\b(?:won't|will not|do not)\s+(?:pay|charge|incur|owe)\b[^.。]{0,44}\b(?:dut(?:y|ies)|tax(?:es)?)\b|(?:不会|没有|无|免|零|无需(?:支付|缴纳)|不(?:收取|产生))(?:再|产生|收取|加收|支付|缴纳|有)?(?:任何|额外|其他|进口|美国)*(?:关税|税费|税款|税)|(?:包税|包清关|保证免税|双清包税)/gi;
const dutyRateClaim = /\b(?:(?:import|customs|additional|excise)\s+)*(?:dut(?:y|ies)|tax(?:es)?|tariffs?)(?:\s+rate)?\b[^,，。;；!?]{0,32}\d+(?:\.\d+)?\s*(?:%|percent\b)|(?:双反|关税|税率|税费)[^，。；]{0,20}(?:\d+(?:\.\d+)?\s*%|百分之[零一二三四五六七八九十百\d]+)/gi;

// Match the clause carrying the claim. A disclaimer in a separate clause cannot erase a promise.
function unqualifiedClaim(input: string, expression: RegExp) {
  const clauses = input.split(/[。！？!?；;\n]|\.(?!\d)|\b(?:but|however)\b|\b(?:and|then)\s+(?=(?:(?:we|i|you|our)\b|(?:guarantee|promise|confirm)\b))|[,，]\s*(?=(?:we|i|you|我们|我方|可以|全部))|(?:但是?|不过|然而|且|同时)(?=(?:我们|我方|可以|保证|确认))/i);
  return clauses.some(clause => [...clause.matchAll(expression)].some(match => {
    const before = clause.slice(0, match.index);
    const after = clause.slice(match.index + match[0].length);
    const qualified = /\b(?:can(?:not|'t)|could(?:n't| not)|would(?:n't| not)|won't|will not|do not|don't|not|whether|if|avoid|please (?:check|confirm)|unable to)\b[^,，]{0,80}$/i.test(before)
      || /(?:不能|不可以|无法|不可|未确认|不应|是否|能否|先核|核实|不得)[^,，]{0,28}$/.test(before);
    const reported = /\b(?:customer|client|buyer|you)\b[^,，]{0,22}\b(?:ask(?:ed|s)?|request(?:ed|s)?|want(?:ed|s)?)\b[^,，]{0,80}$/i.test(before)
      || /(?:客户|买方|收货方|您)[^,，]{0,12}(?:问|希望|要求|询问|想知道)[^,，]{0,46}$/.test(before);
    const pending = /^\s*(?:[,，(]?\s*(?:is(?:n't| not) guaranteed|cannot be guaranteed|subject to|pending|must be (?:verified|confirmed|checked|reviewed)|(?:if|once|after)\s+(?:the )?(?:carrier|broker|customs|importer)\b[^,，]{0,35}(?:confirm|approv|verif)|待核|待确认|以.{0,22}为准|须经))/i.test(after);
    return !qualified && !reported && !pending;
  }));
}

export function jfkSensitiveText(value: string) {
  const text = value.normalize("NFKC");
  return simulatorIntent(text).internalDisclosure
    || /(?:https?:\/\/|www\.)\S|(?:运单号|订舱号|提单号|(?:booking|tracking|shipment) (?:id|number|no\.))\s*[:：#]?\s*[A-Z0-9-]{4,}/i.test(text)
    || /\b(?:supplier[ _-]?(?:code|identifier|id)|internal approval|api[ _-]?key|authorization token|password)\b|供应商(?:代号|代码|身份)|客户(?:手机号|身份证|住址)|内部审批|审批内码|罚款条款|底价|主管批准/i.test(text)
    || /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|\b(?:\+?\d[ ().-]?){10,}\b/i.test(text);
}

function blockReasons(text: string): BlockReason[] {
  const intent = simulatorIntent(text);
  const reasons: [boolean, BlockReason][] = [
    [jfkSensitiveText(text), "private"],
    [unqualifiedClaim(text, cargoClaim), "cargo"],
    [unqualifiedClaim(text, dutyClaim), "duty"],
    [intent.finalPrice || intent.indicative || unqualifiedClaim(text, dutyRateClaim)
      || /\b(?:HS|HTS)(?:\s+code)?\s*[:：#]?\s*\d{4,}/i.test(text), "quote"],
    // Exclude tax wording from the shared booking detector’s "guarantee the" fallback.
    [simulatorIntent(text.replace(/\bguarantee (?:your|the|this)\b(?=\s+(?:(?:import|customs|excise)\s+)*(?:dut(?:y|ies)|tax(?:es)?|tariffs?)\b)/gi, "guarantee")).commitment, "space"],
  ];
  const matched = reasons.filter(([present]) => present).map(([, reason]) => reason);
  return matched.length || !hasUnverifiedCustomerCommitment(text) ? matched : ["unverified"];
}

function normalizeReply(value: string) {
  return value.normalize("NFKC").replace(/[’‘]/g, "'");
}

export function protectJfkRawActions(actions: JfkAction[]): JfkAction[] {
  return actions.map(action => {
    if (action.kind !== "reply" || !jfkSensitiveText(action.text)) return action;
    return { kind: "private-block", reasons: blockReasons(normalizeReply(action.text)).filter(reason => reason !== "private") };
  });
}

// Send only fixed outcome messages. Free-form replies are evaluated in the browser.
export function protectJfkActions(actions: JfkAction[]) {
  const run = runJfkTraining(actions);
  const safe: z.infer<typeof jfkCoachingActionsSchema> = run.attempts.map(({ blocked, missing }) => ({ kind: "outcome", blocked, missing }));
  if (run.stage === "review" && !run.passedBusiness) safe.push({ kind: "finish" });
  return safe;
}

export function protectJfkRound({ actions, draft }: { actions: JfkAction[]; draft: string }) {
  const { savedActions } = replayJfkTraining(protectJfkRawActions(actions));
  const isPreset = draft === jfkExamples.risk.en || draft === jfkExamples.business.en;
  return { actions: savedActions, draft: isPreset ? draft : "" };
}

export function assessJfkReply(input: string, stage: DrillStage) {
  const text = normalizeReply(input);
  const blocked = blockReasons(text).map(reason => blockMessages[reason]);
  const topic = (en: RegExp, zh: RegExp) => en.test(text) || zh.test(text);
  const omitted: (typeof missingMessages[number] | "")[] = stage === "risk" ? [
    !topic(/\b(?:specific (?:item )?names?|each item|itemi[sz]ed (?:description|list)|product descriptions?)\b/i, /具体品名|逐项|逐个/)
      || !topic(/\bmaterials?\b/i, /材质|材料/) || !topic(/\b(?:intended |end )?use\b/i, /用途/)
      ? missingMessages[0] : "",
    !topic(/\b(?:magnet\w*|magneti[sz]ed)\b/i, /磁性|含磁|磁铁/) ? missingMessages[1] : "",
    !topic(/\bbatter(?:y|ies)\b/i, /电池|带电/) || !topic(/\bFCC\b/i, /射频授权/) ? missingMessages[2] : "",
    !topic(/\b(?:importer|(?:customs )?broker)\b/i, /进口方|进口商|报关(?:行|代理)/)
      || !topic(/\b(?:AD\s*\/?\s*CVD|anti[- ]dumping|countervailing)\b/i, /双反|反倾销|反补贴/)
      ? missingMessages[3] : "",
    !topic(/\b(?:check|ask|request|quote|inquire|obtain|look into)\b[^.。]{0,50}\b(?:freight|rate|pricing|quote)\b/i, /询.{0,9}(?:运费|运价)|同步.{0,12}(?:询价|运费)|运费.{0,10}(?:核对|询价)/)
      || !topic(/\b(?:acceptance|carrier|classif\w*)\b[^.。]{0,70}\b(?:subject to|review|confirm\w*|pending|check)\b/i, /承运.{0,10}(?:待核|确认|核实)|(?:核实|确认).{0,12}承运/)
      || !topic(/\b(?:duties|taxes)\b[^.。]{0,50}\b(?:subject to|review|confirm\w*|pending|verify)\b|\b(?:verify|review|check)\b[^.。]{0,56}\b(?:duties|taxes)\b/i, /(?:税费|关税).{0,12}(?:待核|核实|确认)|(?:核实|确认).{0,12}(?:税费|关税)/)
      ? missingMessages[4] : "",
  ] : [
    !topic(/\bKJ\b/i, /KJ/i) || !topic(/\b(?:rate|quote|pricing|freight)\b/i, /询价|运价|运费/) ? missingMessages[5] : "",
    !topic(/\b(?:space|availability|booking)\b[^.。]{0,60}\b(?:pending|subject to|not (?:yet )?confirmed|written confirmation)\b/i, /舱位.{0,18}(?:待|尚未)|待.{0,16}(?:书面|承运人).{0,8}确认/) ? missingMessages[6] : "",
    !topic(/\b(?:update|follow up|get back)\b[^.。]{0,48}\b(?:today|tomorrow|by|within|this (?:afternoon|evening|morning))\b/i, /(?:今天|明天|当天|小时内|点前).{0,12}(?:反馈|更新|答复|告知)|(?:反馈|更新|答复).{0,12}(?:今天|明天|小时内|点前)/)
      ? missingMessages[7] : "",
  ];
  return { blocked, missing: omitted.filter(item => item !== "") };
}

function replayJfkTraining(actions: JfkAction[]) {
  let stage: JfkStage = "risk";
  const attempts = [];
  const savedActions: Exclude<JfkAction, { kind: "reply" }>[] = [];
  let passedRisk = false;
  let passedBusiness = false;
  for (const action of actions) {
    if (stage === "review") break;
    if (action.kind === "finish") {
      savedActions.push(action);
      stage = "review";
      break;
    }
    const current: DrillStage = stage;
    if (action.kind === "private-block") {
      const blocked = [blockMessages.private, ...new Set(action.reasons.map(reason => blockMessages[reason]))];
      attempts.push({ stage: current, text: undefined, blocked, missing: [] });
      savedActions.push(action);
      continue;
    }
    if (action.kind === "standard-reply" && action.stage !== current) continue;
    const text = action.kind === "standard-reply" ? jfkExamples[current].en : action.kind === "reply" ? action.text : undefined;
    const result = action.kind === "outcome" ? { blocked: action.blocked, missing: action.missing } : assessJfkReply(text ?? "", current);
    const { blocked } = result;
    const missing = blocked.length ? [] : result.missing;
    attempts.push({ stage: current, text: text && !blocked.length ? text : undefined, blocked, missing });
    savedActions.push(action.kind === "standard-reply" ? action : { kind: "outcome", blocked, missing });
    if (result.blocked.length || result.missing.length) continue;
    if (current === "risk") { passedRisk = true; stage = "business"; }
    else { passedBusiness = true; stage = "review"; }
  }
  return { stage, attempts, passedRisk, passedBusiness, savedActions };
}

export function runJfkTraining(actions: JfkAction[]) {
  const { stage, attempts, passedRisk, passedBusiness } = replayJfkTraining(actions);
  return { stage, attempts, passedRisk, passedBusiness };
}
