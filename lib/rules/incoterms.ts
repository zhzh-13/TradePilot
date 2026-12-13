/** Incoterms® 2020: normal performance only. The risk band is not a liability or title ruling. */
export const ICC_SOURCE = "https://academy.iccwbo.org/wp-content/uploads/2020/08/803E_Incoterms-2020-Wallchart-A4.pdf";
export const TERM_CODES = ["EXW", "FCA", "CPT", "CIP", "DAP", "DPU", "DDP", "FAS", "FOB", "CFR", "CIF"] as const;
export const COMMON_TERMS = ["EXW", "CIF", "FOB", "FAS", "DAP", "DDP"] as const;
export type Term = typeof TERM_CODES[number];
export type Mode = "sea" | "air" | "multimodal";
export type NodeIndex = 0 | 1 | 2 | 3 | 4 | 5;
export type Party = "卖方" | "买方" | "待确认";
export interface RuleOptions {
  mode?: Mode;
  fcaPlace?: "seller" | "other";
  /** Schematic position, not proof of receipt. Override only for a confirmed handoff. */
  carrierAt?: number;
  destinationAt?: "terminal" | "door";
}

export const ROLES = [
  { id: "all", label: "全流程" },
  { id: "shipper", label: "货主／实际托运人" },
  { id: "forwarder", label: "起运港货代" },
  { id: "carrier", label: "承运人" },
  { id: "overseas", label: "海外对接方" },
] as const;
export type RoleId = typeof ROLES[number]["id"];

/** Zero-based, inclusive node indices. 'all' resets highlights; it does not select a new role. */
export function getRoleSegments(role: RoleId, mode: Mode = "sea") {
  const sea = mode === "sea";
  const air = mode === "air";
  const label = role === "forwarder" && !sea ? (air ? "起运机场货代" : "起运地货代")
    : ROLES.find(r => r.id === role)?.label ?? "全流程";
  const range = (from: NodeIndex, to: NodeIndex, description: string) => ({ from, to, label, description });
  switch (role) {
    case "shipper": return range(0, 1, "核货况、委托范围及拟列托运人。海外联系人不自动等于托运人。");
    case "forwarder": return range(0, 2, sea ? "按委托协调起运操作，查装船凭据。订舱确认不等于已装船。" : "按委托协调交仓和收运，核实实际交接凭据。");
    case "carrier": return range(2, 4, (sea ? "装船至到港" : air ? "航司收运至目的机场交接" : "收运至到站交接") + "仅示意本例分工，实际范围查运输合同，不据此承诺赔付。");
    case "overseas": return range(4, 5, "与海外货代、收货方或工厂核到达及交接凭据，后程服务范围查委托书。");
    default: return range(0, 5, "本例岗位可以重叠，未确认的委托关系须另核。");
  }
}

export function getNodes(mode: Mode, origin: string, destination: string) {
  if (mode === "air") return ["工厂交接", "起运机场货代", origin + "收运", "空运", destination + "到达", "海外交接"];
  if (mode === "multimodal") return ["委托确认", "起运地货代", origin + "交运", "联运", destination + "到站", "海外交接"];
  return ["委托确认", "起运港货代", origin + "装船", "海运", destination + "到港", "海外交接"];
}

// Six playback nodes (0…5), with distinct sub-ticks for events playback would otherwise collapse.
export const EVENTS = {
  ready: { label: "备妥未装车", position: 0.1, evidence: "备货通知、提货点及交接记录" },
  loaded: { label: "工厂装车完成", position: 0.45, evidence: "买方安排车辆的装货回单" },
  tendered: { label: "外部指定地待卸交接", position: 1.15, evidence: "到达记录与指定承运人等的接货凭据" },
  carrier: { label: "交约定承运人", position: 1.35, evidence: "运输约定与承运人收货凭据" },
  alongside: { label: "指定船边", position: 1.75, evidence: "指定船舶、泊位及船边交接记录" },
  aboard: { label: "装上指定船舶", position: 2, evidence: "已装船提单批注或同等装船证明" },
  available: { label: "指定地待卸", position: 4.75, evidence: "到达、备妥卸货与接收记录" },
  unloaded: { label: "指定地卸毕", position: 5, evidence: "卸货完成记录及收货签收单" },
} as const;
export type RiskId = keyof typeof EVENTS;
export interface RiskPoint { id: RiskId; label: string; position: number; evidence: string }
export interface Rule {
  term: Term | null;
  rawTerm: string;
  mode: Mode;
  status: "standard" | "clarify";
  risk: RiskPoint | null;
  basis: string;
  freightBy: Party;
  freightTo: string;
  freightPosition: number | null;
  insurance: string;
  exportBy: Party;
  importBy: Party;
  warning: string;
}

const carrierBasis = "货物交约定承运人；连续运输未另定交货点时，通常交第一承运人。";
const aboardBasis = "在指定装运港装上船舶；仅交堆场或订妥舱位均不等于装船。";
const arriveBasis = "到达指定地点，在到达运输工具上备妥卸货并交由买方处置。";
const DEFINITIONS: Record<Term, { risk: RiskId; delivery: string; freight: "buyer" | "port" | "place" }> = {
  EXW: { risk: "ready", delivery: "指定地点备妥交由买方处置，尚未装上提货车辆。", freight: "buyer" },
  FCA: { risk: "loaded", delivery: "在卖方场所将货物装上买方安排的运输工具。", freight: "buyer" },
  CPT: { risk: "carrier", delivery: carrierBasis, freight: "place" },
  CIP: { risk: "carrier", delivery: carrierBasis, freight: "place" },
  DAP: { risk: "available", delivery: arriveBasis, freight: "place" },
  DPU: { risk: "unloaded", delivery: "在指定地点卸货完毕并交由买方处置。", freight: "place" },
  DDP: { risk: "available", delivery: "卖方完成进口手续，" + arriveBasis, freight: "place" },
  FAS: { risk: "alongside", delivery: "在指定装运港交至买方指定船舶的船边，尚未装船。", freight: "buyer" },
  FOB: { risk: "aboard", delivery: "由买方指定船舶。" + aboardBasis, freight: "buyer" },
  CFR: { risk: "aboard", delivery: aboardBasis, freight: "port" },
  CIF: { risk: "aboard", delivery: aboardBasis, freight: "port" },
};

export function parseTerm(rawTerm: string): Term | null {
  const words = rawTerm.toUpperCase().split(/[^A-Z0-9]+/);
  const matches = TERM_CODES.filter(code => words.includes(code));
  return matches.length === 1 ? matches[0] : null;
}

export function getRule(rawTerm: string, options: RuleOptions = {}): Rule {
  const term = parseTerm(rawTerm);
  const mode = options.mode ?? "sea";
  if (!term || (mode !== "sea" && ["FAS", "FOB", "CFR", "CIF"].includes(term))) {
    return {
      term, rawTerm, mode, status: "clarify", risk: null, basis: "本票交付动作、风险分界及费用归属待澄清。",
      freightBy: "待确认", freightTo: "待确认", freightPosition: null, insurance: "待确认",
      exportBy: "待确认", importBy: "待确认",
      warning: term ? term + " 仅适用于海运或内河水运。保留来信原词，先核送仓方、交接地点和动作、出口手续及已付费用，不自动改为 FCA。"
        : "未识别到唯一术语，请核实合同原文。",
    };
  }
  const def = DEFINITIONS[term];
  const external = term === "FCA" && options.fcaPlace === "other";
  const id = external ? "tendered" : def.risk;
  const event = EVENTS[id];
  let position: number = event.position;
  const terminal = options.destinationAt === "terminal";
  if (id === "carrier") {
    const at = options.carrierAt;
    position = at !== undefined && at >= 0 && at <= 2 ? at : mode === "air" ? 2 : event.position;
  }
  if (terminal && (id === "available" || id === "unloaded")) position = id === "available" ? 4 : 4.25;
  const delivery = external ? "在其他指定地点，货物仍在卖方运输工具上、备妥卸货并交由买方指定的承运人等处置。" : def.delivery;
  const freightTo = def.freight === "buyer" ? "主运区间依运输委托另核" : def.freight === "port" ? "指定目的港" : "指定目的地";
  return {
    term, rawTerm, mode, status: "standard", risk: { id, ...event, position,
      evidence: (term === "DDP" ? "进口放行凭证、" : "") + event.evidence },
    basis: delivery + "交付时货损风险由卖方转给买方。",
    freightBy: def.freight === "buyer" ? "买方" : "卖方",
    freightTo, freightPosition: def.freight === "buyer" ? null : def.freight === "port" || terminal ? 4 : 5,
    insurance: term === "CIF" || term === "CIP"
      ? "卖方安排保险，通常以 ICC(" + (term === "CIF" ? "C" : "A") + ") 或同等保障为基准，核合同与保单。"
      : "术语无强制投保义务，另核保险安排。",
    exportBy: term === "EXW" ? "买方" : "卖方", importBy: term === "DDP" ? "卖方" : "买方",
    warning: id === "aboard" || id === "alongside" ? "若只在集装箱堆场交货，保留合同原文并核实 FCA 等交货安排。"
      : "图示为常规交付动作，只有城市或国家时须补充具体交付点。",
  };
}

export const RULES = Object.fromEntries(TERM_CODES.map(term => [term, getRule(term)])) as Readonly<Record<Term, Rule>>;

export type FeeId = "loading" | "pickup" | "export" | "origin" | "manifest" | "documents" | "screening"
  | "nonstack" | "alongside" | "onboard" | "lashing" | "freight" | "surcharge" | "insurance"
  | "destination" | "import" | "tax" | "advance" | "delivery" | "appointment" | "unloading";
export interface Fee {
  id: FeeId;
  label: string;
  node: NodeIndex;
  bearer: string;
  commissionedBy: string;
  billTo: string;
  unit: string;
  status: "待询" | "是否适用待核";
  evidence: string;
  reason: string;
}

/** Direction for cost checks, not a quote. Only the service contract can identify the billing party. */
export function getFees(rawTerm: string, options: RuleOptions = {}): Fee[] {
  const rule = getRule(rawTerm, options);
  const { term, mode, freightBy, exportBy, importBy } = rule;
  const sea = mode === "sea";
  const air = mode === "air";
  const toDoor = options.destinationAt !== "terminal";
  const dTerm = term === "DAP" || term === "DDP" || term === "DPU";
  const rows: Fee[] = [];
  function add(id: FeeId, label: string, node: NodeIndex, bearer: string, unit: string, evidence: string, reason: string, optional = false) {
    rows.push({ id, label, node, bearer: rule.status === "clarify" ? "待确认" : bearer,
      commissionedBy: "待确认，查委托书", billTo: "待确认，查结算约定", unit: unit + "（待核）",
      status: optional ? "是否适用待核" : "待询", evidence, reason });
  }
  const factoryFca = term === "FCA" && options.fcaPlace !== "other";
  const origin = term === "EXW" || factoryFca ? "买方" : "卖方";
  const terminal = term === "FCA" ? "买方（交接后）" : origin;
  const arrival = dTerm && toDoor ? "卖方（送达前）" : freightBy === "卖方" ? "查运输合同是否已含" : "买方";
  add("loading", "工厂装车", 0, exportBy, "次", "厂方装车约定", "区分备妥未装车与装车后交接，另核协助范围。");
  add("pickup", sea ? "提货／送港" : "提货／送仓", 0, origin, "车次", "提货委托与覆盖范围", "确认装货点、车辆及接货方；自送时重新核范围。");
  add("nonstack", "不可堆叠附加条件", 0, freightBy, "票或占位", "货物包装与渠道接收条件", "核实能否承接以及体积、占位和计费限制。", true);
  add("export", "出口申报服务", 1, exportBy, "票", "申报委托与单证", "先核出口主体和办理可行性，费用与代办关系分开。");
  add("origin", sea ? "码头操作" : "进仓操作", 1, terminal, "票或计费量", "进仓回单及场站价目", "核交接前后服务边界，查重已含操作费。");
  add("manifest", "舱单申报", 1, "按申报责任及运输合同核实", "单", "舱单回执与报价单位", "核单数和申报责任，不与文件费重复。");
  add("documents", air ? "空运单制单" : "运输文件", 1, "按出单义务及运输合同核实", "单", "单据样本及出单委托", "先核主分单范围及原始计费单位。");
  if (air) add("screening", "安检", 1, "核交接点及运输合同", "票或计费重", "安检单与渠道要求", "核实货物属性，不凭品名推定特殊货类。");
  if (term === "FAS" && sea) {
    add("alongside", "送达船边", 2, "卖方", "票", "船边交接记录", "确认具体泊位、接货窗口及码头搬运范围。");
    add("lashing", "绑扎加固", 2, "查船方装载约定", "件", "配载方案和船方报价", "单核绑扎要求与船方报价已含项目。", true);
  }
  if (sea) add("onboard", "吊装上船", 2, term === "FAS" ? "买方" : terminal, "件或箱", "装卸条款及装船证明", "区分交船边和装船；与码头、船方费用查重。");
  add("freight", sea ? "海运费" : air ? "空运费" : "主运费", 3, freightBy, air ? "计费重" : "箱或计费量", "运输合同及有效运价", "核最低档、计费数量、适用货类与区间、预付或到付。");
  add("surcharge", "主运附加费", 3, freightBy, "依报价", "承运人附加费清单", "查适用条件及运费是否已含。", true);
  const insured = term === "CIF" || term === "CIP";
  add("insurance", "保险费", 3, insured ? "卖方" : "另核投保约定", "保额及费率", "投保单、保单与保费凭证", rule.insurance, !insured);
  add("destination", "目的站操作／卸载", 4, arrival, "单或计费量", "目的站清单和运输合同", "按运输范围核卸船、场站等费用，与末端卸货查重。");
  add("import", "进口清关服务", 4, importBy, "票", "进口主体和代理授权", "确认是否具备清关条件及谁办理进口手续。");
  add("tax", "进口税费", 4, importBy, "据实", "发票、归类、原产与税费依据", "未核申报价值、归类和税费依据，不承诺包税。");
  if (term === "DDP") add("advance", "代垫服务", 4, "另核代垫约定", "按协议", "代垫授权与费率约定", "代垫手续费不是进口税费本身。", true);
  const lastMile = toDoor && (dTerm || term === "CPT" || term === "CIP") ? "卖方" : "买方";
  add("delivery", "末端派送", 5, lastMile, "车次", "指定交货点及派送委托", "确认报价终点和送货范围，不把目的港当作客户仓。", !(dTerm && toDoor));
  add("appointment", "预约／等候", 5, "查派送和等候约定", "次或时长", "预约回执与等候记录", "核免费时段及超时计费标准。", true);
  add("unloading", "指定地点卸货", toDoor ? 5 : 4, term === "DPU" ? "卖方" : "买方（运输合同已含则查重）",
    "次", "卸货约定及回单", "风险到待卸还是卸毕，与承运报价是否含卸货分别核实。");
  return rows;
}
