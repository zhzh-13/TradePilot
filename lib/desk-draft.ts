import type { draftInquiryReply } from "./rules/inquiry-reply";
import type { RunMode } from "./run-mode";
import type { InquiryAnalysis, RiskCheck } from "../shared/schema";
import type { FirstShipmentApproval } from "./desk-business";
import type { AiInsights, ReplyTone } from "./llm";
import type { AttachmentResult } from "./attachment-extract";

export type DraftSource = "ai" | "rule_fallback" | "local";
export type ReplyDraft = ReturnType<typeof draftInquiryReply>;
export type AnalysisResult = {
  mode: RunMode; analysis: InquiryAnalysis; risk: RiskCheck; draft: ReplyDraft;
  draft_source?: DraftSource;
  draft_sources?: { en: DraftSource; zh: DraftSource };
  draft_fallback_reason?: string;
  draft_fallback_reasons?: { en?: string; zh?: string };
  ai_insights?: AiInsights | null; attachment_results?: AttachmentResult[];
};
type DeskSession = {
  sampleId: string; text: string; result: AnalysisResult | null; draft: ReplyDraft | null;
  inquiryId?: string; approvals?: FirstShipmentApproval[]; tone?: ReplyTone;
};
const key = "tradepilot.desk.session.v1";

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

export function insertEnglishSnippet(draft: string, snippet: string) {
  const normalized = (value: string) => value.replace(/\s+/g, " ").trim();
  if (!snippet.trim() || normalized(draft).includes(normalized(snippet))) return draft;
  const closing = [...draft.matchAll(/(^|\n)(?:(?:best regards|kind regards|regards|sincerely|best|thank you|thanks)[,!]|顺祝商祺[！!])[ \t]*(?:\r?\n|$)/gim)].at(-1);
  if (closing?.index !== undefined) {
    const position = closing.index + closing[1].length;
    return draft.slice(0, position) + snippet.trim() + "\n\n" + draft.slice(position);
  }
  return draft + (draft ? "\n\n" : "") + snippet.trim();
}
