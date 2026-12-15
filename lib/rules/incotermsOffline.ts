import { getCase, type CaseId } from "../data/incotermsCases";
import { getFees, getRule, type FeeId, type RiskId } from "./incoterms";

// Public synthetic curriculum only. Never import server explanations, real quotations, or customer data.
const lessons = {
  T01: [["loading", "pickup", "export", "freight", "nonstack"], "Could you confirm the factory collection point, who will load and clear the goods, and the acceptance and minimum weight for non-stackable cargo?"],
  T02: [["origin", "onboard", "freight", "insurance", "destination"], "Could you confirm loading evidence, the insured value and cover, and whether discharge is included at the destination port?"],
  T03: [["export", "origin", "documents", "onboard", "freight"], "Could you confirm the nominated vessel, evidence of loading and which origin services are already arranged?"],
  T04: [["alongside", "export", "onboard", "lashing", "freight"], "Could you confirm the nominated vessel and berth, the receiving window, and whether lifting and lashing are included?"],
  T05: [["freight", "delivery", "appointment", "import", "unloading"], "Could you confirm the warehouse appointment, the customs broker and which party will unload?"],
  T06: [["freight", "delivery", "import", "tax", "unloading"], "Could you share the invoice, product details, origin and proposed importer? We can review freight first, with clearance and duty still to be verified."],
  T07: [["pickup", "export", "documents", "freight", "destination", "delivery"], "Could you confirm who delivers to the airport, the actual handover point, who handles export clearance and whether final delivery is required?"],
} as const satisfies Record<CaseId, readonly [readonly FeeId[], string]>;

export function priorityFees(id: CaseId): FeeId[] {
  return [...lessons[id][0]];
}

export type PracticeFeedback = {
  id: CaseId; risk: string; correct: RiskId | "clarify"; explanation: string; evidence: string; nodeEvidence: string;
  source?: "local";
  details?: { missingFees: FeeId[]; extra: FeeId[]; checks: string[]; reply: string; focus: number | null };
};

export function localPractice(id: CaseId, point: RiskId | "clarify", fees?: readonly FeeId[]): PracticeFeedback {
  const item = getCase(id);
  const rule = getRule(item.rawTerm, { mode: item.mode });
  const correct = rule.risk?.id ?? "clarify";
  const result: PracticeFeedback = {
    id, risk: point === correct ? "正确" : "错误", correct,
    explanation: rule.basis, evidence: item.rawTerm, nodeEvidence: rule.risk?.evidence ?? rule.warning, source: "local",
  };
  // Submission stays staged offline too. An empty risk-only submission cannot expose a sample reply.
  if (!fees?.length) return result;
  const wanted = priorityFees(id);
  const menu = getFees(item.rawTerm, { mode: item.mode });
  return { ...result, details: {
    missingFees: wanted.filter(fee => !fees.includes(fee)),
    extra: menu.filter(fee => fees.includes(fee.id) && !wanted.includes(fee.id)).map(fee => fee.id),
    checks: menu.filter(fee => wanted.includes(fee.id)).map(fee => fee.label + "凭据：" + fee.evidence),
    reply: lessons[id][1],
    focus: null,
  } };
}
