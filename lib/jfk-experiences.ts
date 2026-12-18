import articles from "../data/jfk-zhihu-experiences.json";
import type { ReplyDraft } from "./desk-draft";

export type JfkExperience = (typeof articles)[number];
export const jfkExperienceByTopic: Partial<Record<string, JfkExperience>> = {
  air_chargeable_weight: articles.find(article => article.id === "weight"),
  first_reply: articles.find(article => article.id === "reply"),
  jfk_motor: articles.find(article => article.id === "motor"),
  jfk_remote: articles.find(article => article.id === "remote"),
};

export function jfkExperienceReply(article: JfkExperience): ReplyDraft {
  if (article.id !== "reply") return { en: article.en, zh: article.zh };
  // A time commitment needs confirmation from the operator.
  return {
    en: article.en.replace(/ We’ll update you today\.$/, ""),
    zh: article.zh.replace(/今天会先向您反馈进展。$/, ""),
  };
}

export function removePackingExperienceReplies(draft: ReplyDraft): ReplyDraft {
  const packing = articles.filter(article => article.id === "motor" || article.id === "remote");
  const remove = (text: string, lang: keyof ReplyDraft) => {
    const separator = text.includes("\r\n") ? "\r\n\r\n" : "\n\n";
    return text.split(separator).filter(paragraph => !packing.some(article => paragraph.trim() === article[lang])).join(separator);
  };
  return {
    en: remove(draft.en, "en"),
    zh: remove(draft.zh, "zh"),
  };
}
