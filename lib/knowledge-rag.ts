import { z } from "zod";
import { cards as builtInCards } from "./seed-data";

export const RagKnowledgeCardSchema = z.object({
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(240),
  content: z.string().trim().min(1).max(1600),
  tags: z.array(z.string().trim().min(1).max(40)).max(12),
});
export type RagKnowledgeCard = z.infer<typeof RagKnowledgeCardSchema>;

export const CustomKnowledgeCardsSchema = z.array(RagKnowledgeCardSchema).max(50);

const usAnchorIds = new Set([
  "isf-10-plus-2", "fcc-wireless", "section-301-hts", "la-lb-free-dd",
  "ams-manifest-24h", "pierpass-tmf-chassis-split", "us-customs-exam-cet-vacis",
]);
const coreInquiryIds = new Set([
  "inquiry-extraction-anti-pitfalls", "inquiry-reply-golden-checklist", "global-port-airport-code-primer",
]);

function extractTerms(text: string) {
  const english = text.toLowerCase().match(/[a-z]{2,}(?:\/[a-z]{1,3})?/g) ?? [];
  const chinese = text.match(/[\u4e00-\u9fff]{2,4}/g) ?? [];
  const cjkPairs = (text.match(/[\u4e00-\u9fff]{2,}/g) ?? []).flatMap((segment) =>
    segment.length <= 2 ? [segment] : Array.from({ length: segment.length - 1 }, (_, i) => segment.slice(i, i + 2)),
  );
  return [...new Set([...english, ...chinese, ...cjkPairs])];
}

export function parseCustomKnowledgeCards(raw: unknown): RagKnowledgeCard[] {
  if (!raw) return [];
  const parsed = CustomKnowledgeCardsSchema.safeParse(raw);
  return parsed.success ? parsed.data : [];
}

export function retrieveKnowledgeContext(queryText: string, customCards: RagKnowledgeCard[] = [], maxChars = 2600) {
  const byId = new Map<string, RagKnowledgeCard>();
  for (const card of builtInCards) byId.set(card.id, card);
  for (const card of customCards) byId.set(card.id, card);
  const customIds = new Set(customCards.map(({ id }) => id));

  const normalized = queryText.normalize("NFKC");
  const lower = normalized.toLowerCase();
  const terms = extractTerms(normalized);
  const codes = normalized.match(/\b[A-Z]{3}(?:[A-Z2-9]{2})?\b/g) ?? [];
  const isUsLane = /\b(?:US[A-Z2-9]{3}|Los Angeles|Long Beach|Savannah|New York|Seattle|Houston|Miami|Atlanta|Chicago|DFW|LAX|LGB|JFK|EWR|ORD|SFO|ATL|MIA|ISF|FCC|Section\s*301|HTS|CBP)\b/i.test(normalized)
    || /美国|美西|美东|洛杉矶|长滩|萨凡纳|纽约|西雅图/.test(normalized);
  const isOcean = /\b(?:ocean|sea\s*freight|FCL|LCL|vessel|CY|VGM|40HQ|20GP|CN[A-Z]{3})\b/i.test(normalized) || /海运|整柜|拼箱|船期/.test(normalized);
  const isAir = /\b(?:air|a\/f|flight|airport|courier|pallet|plt|DXB|DWC|MCT|PVG|SHA|CAN|SZX|HKG|DUB)\b/i.test(normalized) || /空运|航班|机场|托盘/.test(normalized);

  const scored = [...byId.values()].map((card) => {
    let score = coreInquiryIds.has(card.id) ? 4 : customIds.has(card.id) ? 3 : 0;
    const titleLower = card.title.toLowerCase();
    const tagsLower = card.tags.map((tag) => tag.toLowerCase());
    const bodyLower = `${card.summary} ${card.content}`.toLowerCase();

    for (const code of codes) {
      if (card.content.includes(code) || card.title.includes(code) || card.tags.includes(code)) score += 12;
    }
    for (const term of terms) {
      if (tagsLower.some((tag) => tag.includes(term))) score += 5;
      if (titleLower.includes(term)) score += 4;
      else if (bodyLower.includes(term)) score += 2;
    }
    if (!isUsLane && usAnchorIds.has(card.id)) score -= 12;
    if (isAir && !isOcean && card.tags.includes("海运") && !card.tags.includes("海空共享")) score -= 6;
    if (card.id === "fob-vs-fca" && /\b(?:fob|fca)\b/i.test(lower)) score += 8;
    if (card.id === "air-chargeable-weight" && isAir) score += 6;
    if (card.id === "air-battery-magnetism" && isAir && /\b(?:batter|lithium|magnet|hazard|non-hazardous|msds)\b/i.test(lower)) score += 8;
    if (card.id === "global-port-airport-code-primer" && (codes.length > 0 || /\b(?:airport|port|to|from)\b/i.test(lower))) score += 6;

    return { card, score };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);

  const lines: string[] = [];
  let length = 0;
  for (const { card } of scored.slice(0, 6)) {
    const line = `- [${card.title}] (${card.tags.join(", ")}): ${card.summary} ${card.content.slice(0, 360)}`;
    if (length + line.length + 1 > maxChars) break;
    lines.push(line);
    length += line.length + 1;
  }
  return lines.join("\n");
}
