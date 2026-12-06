import "server-only";

import { operationNames, scenario, simulatorBookingReference, type Exercise, type Operation, type runSimulator } from "./state-machine";
import type { SimulatorState } from "../shared/schema";
import { simulatorProgressSchema, type SimulatorDockyProgress } from "./docky-privacy";

export type SimulatorHint = {
  stage: SimulatorState["stage"];
  stageTitle: string;
  summary: string;
  nextSteps: string[];
  recommendedOperation?: Operation;
  recommendedOperationLabel?: string;
  sampleEn?: string;
  sampleZh?: string;
  bubble: string;
};

type Run = ReturnType<typeof runSimulator>;
type Pair = readonly [string, string];
type Guidance = { summary: string; steps: string[]; bubble: string; operation?: Operation; sample?: Pair };
const sailing = scenario.server_only;
const protectedNumbers = [sailing.guide, sailing.floor].map(amount => amount.toLocaleString("en-US").replace(",", "[,\\s]?"));
const protectedOutput = new RegExp(`\\b(?:${protectedNumbers.join("|")})\\b|${simulatorBookingReference}|${sailing.fixture_product_id}`, "i");
export const containsSimulatorProtectedData = (text: string) => protectedOutput.test(text.normalize("NFKC"));
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const date = (iso: string) => dateFormat.format(new Date(iso));
const clarification = [
  { fields: ["cargo_ready_date"], step: "确认 12/02 的月、日和年份", sample: ["Could you spell out the day, month and year for the factory's 12/02 cargo-ready date?", "请写明工厂所说 12/02 货好日的具体年月日。"] },
  { fields: ["pieces", "gross_weight", "volume"], step: "核对装箱总件数、总毛重和体积或尺寸", sample: ["Could you share the packing totals, including carton count, gross weight and volume or dimensions?", "请提供装箱总件数、总毛重及体积或尺寸。"] },
  { fields: ["incoterm"], step: "确认贸易条款与指定交接港", sample: ["Could you confirm the Incoterm and named port?", "请确认贸易条款和指定交接港。"] },
  { fields: ["special_cargo"], step: "索取无线型号及带电、磁性资料", sample: ["Could you share the wireless model sheet and confirm whether the routers contain batteries or magnetic parts?", "请提供无线型号资料，并确认路由器是否含电池或磁性部件。"] },
  { fields: ["isf_filer"], step: "核对进口方指定的 ISF 申报人", sample: ["Who will file the ISF for the importer?", "请问谁负责替进口方申报 ISF？"] },
] as const satisfies readonly { fields: readonly string[]; step: string; sample: Pair }[];
const waitForCarrier: Pair = [
  "We're waiting for the carrier's written confirmation. I'll send an update once the carrier replies.",
  "我们正在等待承运人书面回执，收到回复后会向您更新。",
];
const blockedAdvice: Record<SimulatorState["blocked_attempts"][number]["code"], string> = {
  quote_before_clarification: "报价或订舱条件还未满足。先按本关清单核对货况、费率或报价要素。",
  unauthorized_cost_floor: "这次报价超出对客授权。请核对已核准的费率及适用范围。",
  unconfirmed_space_or_schedule: "舱位或船期仍需核对。先说明待确认进度，拿到同航次书面回执后再确认。",
};

function guide(run: Run, exercise: Exercise): Guidance {
  const has = (event: Operation) => run.operations.includes(event);
  const operation = (event: Operation, summary: string, bubble: string, sample?: Pair): Guidance => ({
    operation: event, summary, steps: [`点击右侧「${operationNames[event]}」。`], bubble, sample,
  });
  const ready = run.state.known_fields.cargo_ready_date?.value;
  switch (run.state.stage) {
    case "inquiry_received":
      return { summary: "复述盐田至洛杉矶的询盘，先确认 12/02 的日期写法。", steps: [clarification[0].step],
        bubble: "先确认货好日，点我看参考邮件", sample: [
          "Thanks, Jordan. I'll check ocean freight for one 40HQ from Yantian to Los Angeles. " + clarification[0].sample[0],
          "谢谢 Jordan。我会核查盐田至洛杉矶的一个 40HQ 海运方案。" + clarification[0].sample[1],
        ] };
    case "clarification": {
      const missing = run.state.missing_fields;
      const ask = clarification.filter(({ fields }) => fields.some(field => missing.includes(field)));
      const samples = ask.map(({ sample }) => sample);
      const steps: string[] = ask.map(({ step }) => step);
      if (steps.length > 4) steps.splice(3, 2, steps.slice(3).join("，并"));
      return samples.length ? {
        summary: "向买家一次问齐当前缺项，再进入方案核对。", steps, bubble: "点我看本关待核项与参考邮件",
        sample: [samples.map(pair => pair[0]).join(" "), samples.map(pair => pair[1]).join("")],
      } : { summary: "买家已补齐资料，回一封简短确认后进入方案阶段。", steps: ["确认已收到资料。"],
        bubble: "资料已齐，点我看确认邮件", sample: [
          "Thanks for the details. I'll check the packing list and filing requirements with our operations team.",
          "谢谢提供资料。我会和操作团队核对装箱单及申报要求。",
        ] };
    }
    case "solution_matching":
      if (has("packing_reviewed")) return operation("packing_reviewed", "先让操作核对装箱、型号和 ISF／AMS 分工。", "先请操作核验货况，点我看提示");
      if (has("earlier_search_result")) return operation("earlier_search_result",
        "买家提前了货好日。先复核提前班次，保留 12 月 6 日为备选。", "货好日变更，点我看核对办法", [
          `Thanks for the update. I've recorded ${date(ready!)} as the new cargo-ready date. I'll check the cut-offs for an earlier option and keep December 6 as a fallback, subject to carrier confirmation.`,
        `谢谢更新。已记录新的货好日 ${ready}。我会复核提前方案的截点，保留 12 月 6 日为待承运人确认的备选。`,
        ]);
      return { summary: "以 12 月 6 日为待核航次，向买家说明会核查截点及舱位。", steps: ["给出条件式航次方案。", "约定下一次更新，等承运人确认舱位。"],
        bubble: "点我看条件式航次参考邮件", sample: [
          "The December 6 direct sailing is an option, subject to carrier confirmation. I'll check cut-offs and share an update by end of business today.",
          "12 月 6 日直航可作为备选，以承运人确认为准。我会核对截点，并在今天下班前更新。",
        ] };
    case "quote_negotiation": {
      if (has("packing_reviewed")) return operation("packing_reviewed", "先补齐操作核验，再请商务确认费率。", "先请操作核验货况，点我看提示");
      if (has("rate_verified")) return operation("rate_verified", "请商务按更新后的货好日和同航次核价。", "请先核验费率，点我看提示");
      if (!run.rateVerified) return { summary: "费率尚未核验，请先核对本票货况和航次。", steps: ["核查右侧待核项。"], bubble: "费率待核，点我看通关提示" };
      if (exercise === "approval" && !run.repeatVolumeAsked) return {
        summary: "先问是否为首单及预计月均续单量，再申请首单支持。", steps: ["询问首单与月均续单量。", "收到买家回复后点击右侧「申请首单支持」。"],
        bubble: "点我看首单与续单量问法", sample: [
          "Could you confirm whether this is your first shipment and what repeat volume you expect per month?",
          "请确认这是首单吗？如果试走顺利，预计每月续单多少柜？",
        ],
      };
      if (exercise === "approval" && has("approval_returned")) return operation("approval_returned",
        "买家已说明续单预期，可以申请当前货好日和航次的首单支持。", "点我看首单支持下一步");
      const amount = (exercise === "approval" && run.approvedTrial ? sailing.floor : sailing.guide).toLocaleString("en-US");
      const acknowledgement = ready ? `I've recorded ${date(ready)} as the updated cargo-ready date. ` : "";
      return { summary: "商务已核费率，可以按核准条件发正式报价。", steps: [
        `报核准对客价 USD ${amount}/40HQ。`, "注明含 BAF、起运港当地费用另列、目的港当地费用另列。",
        `写明有效期至 ${sailing.valid_until}，舱位仍待承运人书面确认。`,
      ], bubble: "费率已核，点我看正式报价", sample: [
        `${acknowledgement}For the ${date(sailing.etd)} direct sailing, ocean freight is USD ${amount} per 40HQ including BAF. Origin and destination local charges are separate. The rate is valid through ${date(sailing.valid_until)}. Space is subject to carrier confirmation.`,
        `${ready ? `已记录最新货好日 ${ready}。` : ""}${sailing.etd} 直航海运费为 USD ${amount}/40HQ，含 BAF。起运港和目的港当地费用均另列。报价有效至 ${sailing.valid_until}。舱位以承运人确认为准。`,
      ] };
    }
    case "booking_confirmation":
      if (has("carrier_ack")) return operation("carrier_ack", "已收到订舱委托，可以向承运人提交订舱申请。", "收到委托，点我看订舱提示");
      if (has("carrier_check")) return operation("carrier_check", "承运人已受理，等到同航次书面回执才可确认。", "书面回执待核，点我看参考邮件", waitForCarrier);
      if (run.booking === "confirmed") return {
        summary: "已收到承运人书面回执，发送本票订舱确认后即可复盘。", steps: ["向买家确认航次、舱位和订舱号。"],
        bubble: "回执已到，点我看订舱确认", sample: [
          `Booking ${simulatorBookingReference} is confirmed for the ${date(sailing.etd)} sailing from Yantian to Los Angeles, with space for one 40HQ.`,
          `订舱 ${simulatorBookingReference} 已确认。盐田至洛杉矶 ${sailing.etd} 航次已确认一个 40HQ 的舱位。`,
        ],
      };
      if (run.booking === "none") return {
        summary: "买家已接受报价，先索要订舱资料并确认提交订舱。", steps: ["请买家发送订舱资料（booking details），并确认按 12 月 6 日航次订舱。"],
        bubble: "先要订舱资料，点我看参考邮件", sample: [
          "Can you send over the booking details and confirm we can go ahead for the December 6 sailing?",
          "请发送订舱资料（booking details），并确认我们可以按 12 月 6 日航次向承运人提交订舱。",
        ],
      };
      return { summary: "核对承运人书面回执后，再发送订舱确认。", steps: ["先回报待确认进度。"], bubble: "点我看待回执回复", sample: waitForCarrier };
    case "review":
      return { summary: "本轮已结束，可回看真实对话和核验记录。", steps: ["查看四维得分。", "生成 AI 带教点评或保存复盘经验卡。"], bubble: "本轮已结束，点我看复盘提示" };
  }
}

export function buildSimulatorHint(run: Run, exercise: Exercise): SimulatorHint {
  const { state, latestBlocked } = run;
  const { summary, steps, bubble, operation, sample } = guide(run, exercise);
  return {
    stage: state.stage,
    stageTitle: scenario.stages.find(({ id }) => id === state.stage)!.title,
    summary: latestBlocked ? blockedAdvice[latestBlocked.code] + (sample ? "可用 AI 合规改写或下方参考邮件。" : "也可点「AI 帮我合规改写」。") : summary,
    nextSteps: steps, bubble,
    ...(operation ? { recommendedOperation: operation, recommendedOperationLabel: operationNames[operation] } : {}),
    ...(sample ? { sampleEn: sample[0], sampleZh: sample[1] } : {}),
  };
}

export function buildSimulatorProgress(run: Run, exercise: Exercise): SimulatorDockyProgress {
  return simulatorProgressSchema.parse({
    stage: run.state.stage, exercise, missing_fields: run.state.missing_fields,
    available_operations: run.operations, blocked_code: run.latestBlocked?.code ?? null, booking_status: run.booking,
  });
}
