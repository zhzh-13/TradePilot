import { CASES, getCase, type CaseId } from "@/lib/data/incotermsCases";
import { getRule, getNodes, EVENTS, TERM_CODES, COMMON_TERMS, type Term, type RiskId } from "@/lib/rules/incoterms";

export type Scenario = CaseId | "ocean" | "air";
export const more: Term[] = TERM_CODES.filter(t => !COMMON_TERMS.some(code => code === t));
export const choices = [...COMMON_TERMS, ...more];

export function routeFor(scenario: Scenario) {
  const sample = scenario === "ocean" || scenario === "air" ? undefined : getCase(scenario);
  const { origin, destination, mode } = sample ?? getCase(scenario === "air" ? "T07" : "T03");
  const air = mode === "air";
  const labels = getNodes(mode, origin, destination);
  if (air) {
    labels[2] = "航司收运";
    labels[4] = "目的机场";
  }
  const short = air ? ["工厂", "交仓", "收运", "空运", "到站", "交接"] : ["委托", "送港", "装船", "海运", "到港", "交接"];
  const proof = [
    "向实际托运人核对货况、委托书及指定交货点。",
    air ? "向起运地货代查交仓回执、截点和磅单。" : "向起运港货代查进港和申报记录。",
    air ? "找航司或地面代理查收运回执、安检和运单。" : "向承运人查装船凭据，订舱、堆场收货不等于已装船。",
    air ? "向承运人查实装、起飞及中转记录。" : "向承运人查离港、运输动态和异常记录。",
    "找海外代理查到达、放货条件及可提状态。", "找收货方核指定地点、卸货安排与交接凭据。",
  ];
  return { origin, destination, air, mode, labels, short, proof, sample };
}
export type Route = ReturnType<typeof routeFor>;
export const samples = CASES.map(item => ({ id: item.id, title: item.id + " · " + item.rawTerm + " · " + item.origin + " → " + item.destination }));

export function describe(term: Term, route: Route, otherPlace: boolean) {
  const { sample, origin, destination, mode } = route;
  const options = { mode, fcaPlace: otherPlace ? "other" : "seller" } as const;
  const rule = getRule(sample?.term === term ? sample.rawTerm : term, options);
  const delivery = sample && (sample.id === "T05" || sample.id === "T06") ? sample.deliveryPoint : destination + "指定点待补";
  const id = rule.risk?.id;
  const place = !id ? "交接点待澄清" : id === "available" || id === "unloaded" ? delivery
    : id === "ready" || id === "loaded" ? origin + "工厂（提货点待补）"
    : id === "aboard" || id === "alongside" ? origin + "装运港"
    : origin + "约定交接点待补";
  const freightPlace = rule.freightPosition === 4 ? destination + "港" : delivery;
  return { rule, options, place, freightPlace };
}
export type Row = ReturnType<typeof describe>;
export type Choice = RiskId | "clarify";
export function choiceLabel(id: Choice) { return id === "clarify" ? "信息不足，先补问" : EVENTS[id].label; }
