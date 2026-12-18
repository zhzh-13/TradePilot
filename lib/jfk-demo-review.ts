import type { JfkAction } from "./jfk-training";

export const jfkDemoReviewSource = "预存 AI 复盘 · 本地标准回复评分";
export const legacyFullReviewSummary = "两封标准回复均已发送。第一封补齐品名及三类专项核验，第二封明确 KJ 询价、班期、书面舱位确认和当天更新。";
export const jfkReviewGroups = {
  cargo: "货况与运输核验",
  compliance: "产品与进口合规",
  booking: "询价与舱位",
  updates: "进度沟通",
} as const;

const rubric = [
  { stage: "risk", group: "cargo", label: "具体品名、材质与用途", points: 12 },
  { stage: "risk", group: "cargo", label: "电机磁性与承运核验", points: 10 },
  { stage: "risk", group: "compliance", label: "遥控器电池与 FCC 授权", points: 10 },
  { stage: "risk", group: "compliance", label: "双反适用范围交进口侧复核", points: 16 },
  { stage: "risk", group: "booking", label: "同步询运费，承运与税费待核", points: 12 },
  { stage: "business", group: "booking", label: "向 KJ 询运费及班期", points: 15 },
  { stage: "business", group: "booking", label: "等待承运人书面确认舱位", points: 15 },
  { stage: "business", group: "updates", label: "约定当天反馈时间", points: 10 },
] as const;

const outcomes = [
  {
    summary: "已打开案例并查看带教。本轮未发送回复，客户尚未收到核验问题或处理计划。",
    impact: "品名、材质和用途未补齐，电机磁性、遥控器电池与 FCC 授权及铝型材双反适用性仍未核。客户也未收到 KJ 询价、舱位状态和更新时间。",
    next: "先发风险应对回复，交由进口方或报关代理复核双反，运费可同步询。再发 KJ 商务回复，约定当天更新并等待书面舱位回执。",
  },
  {
    summary: "已向客户补问品名、材质和用途，列明电机磁性、遥控器电池与 FCC，并请进口侧复核双反。已说明询运费可同步、承运及税费待核。",
    impact: "商务推进回复尚未发送。客户还不知道将向 KJ 核对运费和班期、舱位需书面确认，以及何时收到更新。",
    next: "发送第二关回复，明确今天向 KJ 询价和核对班期，并约定当天反馈进度。",
  },
  {
    summary: "两封标准回复均已发送。第一封已补问具体品名、材质和用途，并列出三类专项待核事项。第二封说明将向 KJ 询价和核对班期，舱位待书面回执，并约定当天更新。",
    impact: "已完成本轮沟通目标，客户有明确的核验责任与后续时间点。承运、税费及舱位仍待实际核验。",
    next: "收到货物资料后记录核验结果，请进口侧复核适用范围。当天同步 KJ 进度，取得书面回执后再确认舱位。",
  },
] as const;

export function jfkDemoReview(actions: JfkAction[]) {
  const sequence = actions.map(action => action.kind === "standard-reply" ? action.stage : action.kind).join(",");
  // The existing flow unlocks business only after risk passes and ends automatically after business.
  const count = ["finish", "risk,finish", "risk,business"].indexOf(sequence);
  if (count < 0) return;
  const items = rubric.map(item => ({ ...item, earned: count >= (item.stage === "risk" ? 1 : 2) ? item.points : 0 }));
  return { ...outcomes[count], items, score: items.reduce((score, item) => score + item.earned, 0) };
}
