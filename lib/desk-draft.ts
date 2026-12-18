import type { draftInquiryReply } from "./rules/inquiry-reply";
import type { RunMode } from "./run-mode";
import type { InquiryAnalysis, RiskCheck } from "../shared/schema";
import type { FirstShipmentApproval } from "./desk-business";
import type { AiInsights, CommodityTranslation, ReplyTone } from "./llm";
import type { JFK_CASE_ID } from "./jfk-case";
import type { AttachmentResult } from "./attachment-extract";

export type DraftSource = "ai" | "rule_fallback" | "local";
export type ReplyDraft = ReturnType<typeof draftInquiryReply>;
export type AnalysisResult = {
  mode: RunMode; analysis: InquiryAnalysis; risk: RiskCheck; draft: ReplyDraft;
  record?: "mail" | "packing";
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

const englishClosing = /^[ \t]*(?:(?:best regards|kind regards|warm regards|regards|sincerely|best|thank you|thanks)[,!]?|顺祝商祺[！!])[ \t]*$/gim;
const chineseClosing = /^[ \t]*(?:顺祝商祺|顺颂商祺|祝商祺|此致|祝好|谨上|商祺|谢谢|感谢)[，,！!。]?[ \t]*$/gm;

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
