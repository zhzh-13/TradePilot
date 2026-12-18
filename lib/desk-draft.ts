import type { draftInquiryReply } from "./rules/inquiry-reply";
import type { RunMode } from "./run-mode";
import type { InquiryAnalysis, RiskCheck } from "../shared/schema";
import type { FirstShipmentApproval } from "./desk-business";
import type { AiInsights, CommodityTranslation, ReplyTone } from "./llm";
import type { AttachmentResult } from "./attachment-extract";
import type { JfkModelRecord } from "./jfk-model-records";
import type { JFK_CASE_ID } from "./jfk-case";

export type DraftSource = "ai" | "rule_fallback" | "local";
export type ReplyDraft = ReturnType<typeof draftInquiryReply>;
export type AnalysisResult = {
  mode: RunMode; analysis: InquiryAnalysis; risk: RiskCheck; draft: ReplyDraft;
  record?: "mail" | "packing";
  model_record?: JfkModelRecord["receipt"];
  jfk_mail?: true;
  training_case?: typeof JFK_CASE_ID;
  draft_source?: DraftSource;
  draft_sources?: { en: DraftSource; zh: DraftSource };
  draft_fallback_reason?: string;
  draft_fallback_reasons?: { en?: string; zh?: string };
  ai_insights?: AiInsights | null; attachment_results?: AttachmentResult[];
  compliance_texts?: string[];
  commodity_translation?: CommodityTranslation;
};
type DeskSession = {
  sampleId: string; text: string; result: AnalysisResult | null; draft: ReplyDraft | null;
  inquiryId?: string; approvals?: FirstShipmentApproval[]; tone?: ReplyTone;
};
const key = "tradepilot.desk.session.v1";

export function restoreDeskAttachments(texts: string[] = [], results: AttachmentResult[] = []) {
  return texts.flatMap((text, index) => {
    if (!text.trim()) return [];
    const result = results[index];
    const name = result?.name ?? "附件 " + (index + 1);
    return [{ id: "saved-" + index, file: new File([text], name, { type: "text/plain" }),
      complianceText: text, result, manualText: "", restored: true }];
  });
}

export function readDeskSession(): DeskSession | null {
  try {
    const value = window.sessionStorage.getItem(key);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

export function writeDeskSession(session: DeskSession) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export function chargeableWeightSnippet(analysis?: InquiryAnalysis): ReplyDraft {
  const count = analysis?.pieces?.value;
  const rows = analysis?.packages?.length || analysis?.dimension_groups?.reduce((sum, group) => sum + group.value.pieces, 0);
  const hasDimensions = analysis?.dimensions || (rows && (!count || rows === count));
  const missing: [string, string][] = [];
  if (!count) missing.push(["the package count", "件数"]);
  if (!analysis?.gross_weight) missing.push(["the total gross weight", "总毛重及单位"]);
  if (!hasDimensions) missing.push(["the outer dimensions of each package", "各件外包装尺寸及单位"]);
  if (missing.length) {
    return {
      en: "Please confirm " + new Intl.ListFormat("en").format(missing.map(([en]) => en)) + " so we can verify the chargeable weight with the airline.",
      zh: "请确认" + missing.map(([, zh]) => zh).join("、") + "，以便我们向航司核实计费重量。",
    };
  }
  if (analysis?.weight_reconciliation?.conflict || analysis?.warnings.some(w => w.code === "packing_mismatch" || w.code === "packing_confirmation")) {
    return {
      en: "Please clarify the discrepancy in the packing details so we can verify the chargeable weight with the airline.",
      zh: "请核对装箱资料中的差异，以便我们向航司核实计费重量。",
    };
  }
  const packages = count === 1 ? "package" : count === 2 ? "two packages" : `${count} packages`;
  return {
    en: `We will verify the chargeable weight based on the gross weight and outer dimensions of the ${packages} provided, and confirm the applicable rate break and rounding rules with the airline. The final chargeable weight will be subject to reweighing and remeasurement upon cargo acceptance.`,
    zh: `我们将根据您提供的${count === 2 ? "两" : count}件货物的实际毛重及外包装尺寸核算计费重量，并向航司确认适用的运价档位及进位规则。最终计费重量以实际收货复磅、复尺结果为准。`,
  };
}

const englishClosing = /^[ \t]*(?:(?:best regards|kind regards|warm regards|regards|sincerely|best)(?:[,!][ \t]*[\p{L} .'’-]{0,50})?|(?:thank you|thanks)[,!]?|顺祝商祺[！!])[ \t]*$/gimu;
const chineseClosing = /^[ \t]*(?:(?:顺祝商祺|顺颂商祺|祝商祺|此致|祝好|谨上|商祺)(?:[，,！!。][ \t]*[\p{L} .·’-]{0,24})?|(?:谢谢|感谢)[，,！!。]?)[ \t]*$/gmu;

function insertBeforeClosing(draft: string, snippet: string, closings: RegExp) {
  const normalized = (value: string) => value.replace(/\s+/g, " ").trim();
  if (!snippet.trim() || normalized(draft).includes(normalized(snippet))) return draft;

  const position = [...draft.matchAll(closings)].at(-1)?.index ?? draft.length;
  const body = draft.slice(0, position);
  const newline = draft.includes("\r\n") ? "\r\n" : "\n";
  const gap = !body || /\r?\n[ \t]*\r?\n$/.test(body) ? "" : body.endsWith("\n") ? newline : newline + newline;
  const closing = draft.slice(position);
  return body + gap + snippet.trim() + (closing ? newline + newline + closing : "");
}

export function insertEnglishSnippet(draft: string, snippet: string) {
  return insertBeforeClosing(draft, snippet, englishClosing);
}

export function insertChineseSnippet(draft: string, snippet: string) {
  return insertBeforeClosing(draft, snippet, chineseClosing);
}
