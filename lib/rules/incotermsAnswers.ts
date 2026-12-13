import { getCase, type CaseId } from "../data/incotermsCases";
import { getRule, type FeeId, type RiskId } from "./incoterms";

interface Key {
  riskId: RiskId | "clarify";
  feeIds: FeeId[];
  checks: string[];
  reply: string;
  explanation: string;
  evidence: string;
}

// Only retrieve a key for submitted work. The coaching prompt uses the public case's hint alone.
const KEYS: Record<CaseId, Key> = {
  T01: {
    riskId: "ready", feeIds: ["loading", "pickup", "export", "freight", "nonstack"],
    checks: ["品名和收货限制", "精确提货点及谁装车", "谁能办理出口", "最低计费档及不可堆叠条件"],
    reply: "Could you specify the goods, collection point and who will load the vehicle? We need to check acceptance and the minimum chargeable weight for these non-stackable pallets.",
    explanation: "工厂备妥但未装车即为本题交付动作。实际毛重不直接决定应付金额，先核计费重与最低档；取消提货须另核其余条件。",
    evidence: "Four non-stackable pallets",
  },
  T02: {
    riskId: "aboard", feeIds: ["origin", "onboard", "freight", "insurance", "destination"],
    checks: ["实际装船凭据", "体积及包装", "投保价值与险别", "目的港卸载是否已含"],
    reply: "Please confirm the loading arrangement, volume, cargo value and cover required. We will also check the discharge terms and, for any loss, the policy, transport records and notification contacts.",
    explanation: "盐田装船后海上货损风险通常已转给买方，卖方仍须安排至洛杉矶港的主运与保险。若改为 DDP 指定仓且尚未交付，在途风险仍由卖方承担。",
    evidence: "CIF Los Angeles port (Incoterms 2020), loading at Yantian.",
  },
  T03: {
    riskId: "aboard", feeIds: ["export", "origin", "documents", "onboard", "freight"],
    checks: ["指定船舶与装船点", "已装船凭据", "供应商已付范围及主运结算方"],
    reply: "Which vessel and loading point have you selected, and which origin items are already arranged? Please obtain on-board evidence rather than just the booking notice.",
    explanation: "订舱或堆场接收都不能替代实际装船记录。若仅交至堆场，应先核实具体交付约定，主运实际结算另查委托。",
    evidence: "We will select the vessel to Los Angeles.",
  },
  T04: {
    riskId: "alongside", feeIds: ["alongside", "export", "onboard", "lashing", "freight"],
    checks: ["指定船舶和泊位", "船方接货窗口", "吊装及绑扎是否已含"],
    reply: "Could the operator confirm the vessel, berth, receiving window and whether the lift and securing are included?",
    explanation: "交到指定船边与吊装上船分开核实。选装船是混淆了 FAS 与 FOB。",
    evidence: "FAS Shanghai port",
  },
  T05: {
    riskId: "available", feeIds: ["freight", "delivery", "appointment", "import", "unloading"],
    checks: ["收货区预约", "进口代理", "卸货安排及易碎包装"],
    reply: "Please confirm the appointment and broker, the protective packing and who will unload. We will check whether unloading is in the freight contract.",
    explanation: "到指定仓备妥卸货即交付。进口手续及税费按买方范围核对；核查卸货是否已含，避免重复收费。",
    evidence: "Our receiver has a customs broker.",
  },
  T06: {
    riskId: "available", feeIds: ["freight", "delivery", "import", "tax", "unloading"],
    checks: ["进口主体与可行性", "商业发票及申报价值", "产品归类与原产", "适用税费依据"],
    reply: "We can check freight first. Please provide the invoice, origin, product details and proposed importer so we can verify clearance and taxes before confirming the scope.",
    explanation: "与 DAP 同为指定仓待卸，DDP 另由卖方负责进口清关和税费。资料不足只能先核运费，不确认含税总价。",
    evidence: "Can we agree a firm duty-inclusive figure now?",
  },
  T07: {
    riskId: "clarify", feeIds: ["pickup", "export", "documents", "freight", "destination", "delivery"],
    checks: ["谁送仓及在哪里交接", "出口申报方", "已付起运费用", "产品属性、计费重与目的地范围"],
    reply: "Who will deliver to the airport and handle export clearance? Please confirm the actual handover point, origin items already paid, product details and the required final delivery scope.",
    explanation: "原词 fob 与空运不匹配，不能自动改 FCA 或确认交货点。仅凭品名不能认定含电池，毛重也不是已确认的计费重。空运费不等于到门价。",
    evidence: "Supplier term: fob.",
  },
};

export function getAnswer(id: CaseId) {
  const item = getCase(id);
  const key = KEYS[id];
  const rule = getRule(item.rawTerm, { mode: item.mode });
  return { ...key, question: item.question, nodeEvidence: rule.risk?.evidence ?? rule.warning };
}

/** Required checks are a minimum set, not a cap on due diligence. */
export function gradeIncoterms(id: CaseId, response: { riskId?: RiskId | "clarify"; feeIds?: readonly FeeId[] }) {
  const answer = getAnswer(id);
  const missingFees = answer.feeIds.filter(fee => !response.feeIds?.includes(fee));
  return {
    risk: response.riskId === undefined ? "待补" : response.riskId === answer.riskId ? "正确" : "错误",
    fees: missingFees.length ? "待补" : "正确", missingFees, answer,
  } as const;
}
