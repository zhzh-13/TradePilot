import { z } from "zod";
import reference from "../data/freight-reference-kb.json";
import { cards as builtInCards } from "./seed-data";
import type { PublicCompliance } from "./compliance-kb";
import type { Precheck } from "./rules/compliance-precheck";

export function retrieveComplianceContext(precheck: Precheck, entries: PublicCompliance[]) {
  const refs = new Set(precheck.findings.flatMap(finding => finding.refs));
  return entries.filter(entry => entry.kind === "policy" && refs.has(entry.id))
    .map(entry => `[${entry.id} | ${entry.as_of_date}] ${entry.title}。 ${entry.summary}`).join("\n").slice(0, 4200);
}

export const RagKnowledgeCardSchema = z.object({
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(240),
  content: z.string().trim().min(1).max(4000),
  tags: z.array(z.string().trim().min(1).max(40)).max(12),
});
export type RagKnowledgeCard = z.infer<typeof RagKnowledgeCardSchema>;

export const CustomKnowledgeCardsSchema = z.array(RagKnowledgeCardSchema).max(50);

const usAnchorIds = new Set([
  "isf-10-plus-2", "fcc-wireless", "section-301-hts", "la-lb-free-dd",
  "ams-manifest-24h", "pierpass-tmf-chassis-split", "us-customs-exam-cet-vacis",
]);
// Explicit topic signals only. Historical settlements belong in the hub, never in a live quote.
const complianceSignals: Record<string, RegExp> = {
  "trade-cn-duty": /出口管制法|货代责任|明知违法/,
  "trade-cn-dual": /两用物项|稀土|磁性材料|\b(?:dual[- ]use|magnetic materials?)\b/i,
  "trade-cn-hs": /出口管制|管制清单|管制编码/,
  "trade-cn-description": /模糊品名|品名不详|如实申报/,
  "trade-cn-end-use": /最终用户|最终用途|\bend[- ]us(?:e|ers?)\b/i,
  "trade-cn-aeo": /\bAEO\b|海关认证/i,
  "trade-us-ior": /\b(?:DDP|IOR|FBA|importer)\b|进口主体|进口商/i,
  "trade-us-shared": /(?:共用|借用)\s*(?:IOR|进口商|抬头)|挂靠清关|shared IOR/i,
  "trade-us-ofac": /\b(?:OFAC|SDN)\b|制裁名单/i,
  "trade-us-uflpa": /\bUFLPA\b|强迫劳动|供应链溯源/i,
  "trade-us-value": /海关估价|低报(?!价)|customs valu(?:e|ation)|undervalue/i,
  "trade-eu-ics2": /\bICS2\b|入境摘要/i,
  "trade-eu-mrn": /\b(?:MRN|EORI|ENS|DNL)\b/i,
  "trade-eu-ens": /欧线货描|欧盟货描|ENS\s*(?:更正|修改)/i,
  "trade-eu-cbam": /\bCBAM\b|碳边境|碳关税/i,
  "trade-eu-data": /\bGDPR\b|欧盟个人信息/i,
  "trade-risk-ddp": /双清包税|包税到门|\bDDP\b/i,
  "trade-risk-export": /买单出口|借用出口/,
  "trade-risk-low": /低报(?:货值|金额|价格)|少报货值|declare (?:a )?lower (?:customs )?value|undervalue/i,
  "trade-risk-vague": /隐瞒品名|只写普货|拒绝提供品名/,
  "trade-risk-borrow": /借用抬头|共用进口商|use your importer/i,
  "trade-risk-later": /先出货.{0,5}补证|出口许可|export licen[cs]e/i,
};
const coreInquiryIds = new Set([
  "inquiry-extraction-anti-pitfalls", "inquiry-reply-golden-checklist",
]);

function matcher(text: string, value: string, exactCase = false) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s-]+");
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, exactCase ? "" : "i").test(text);
}

function referenceFacts(text: string, isAir: boolean, isOcean: boolean) {
  const facts: { full: string; compact: string }[] = [];
  const add = (kind: string, fact: string, detail?: string, compact = fact) => {
    const prefix = `[KB-${kind}] `;
    facts.push({ full: prefix + fact + (detail ? "；" + detail : ""), compact: prefix + compact });
  };
  const any = (names: (string | undefined)[]) => names.some(name => name && matcher(text, name));
  for (const term of reference.incoterms.filter(term => term.nonstandard)) {
    const conflict = isAir && (term.code === "FOB Airport" && matcher(text, "FOB")
      || term.code === "CIF Air" && matcher(text, "CIF"));
    if (conflict || any(term.aliases ?? [])) {
      add("Incoterm", term.code, `${term.delivery_risk}；${term.customs_insurance}；${term.note}`, `${term.code}：${term.note}`);
    }
  }
  for (const airport of reference.airports) {
    const ambiguousWord = ["CAN", "CPT", "ADD"].includes(airport.iata);
    const routeCode = ambiguousWord
      ? new RegExp(`(?:\\b(?:from|to|via|aol|aod|airport)\\s*[:=]?\\s+|→\\s*)${airport.iata}\\b`).test(text)
        || new RegExp(`\\b${airport.iata}\\s*(?:→|->|/|[-–]\\s*[A-Z]{3}\\b)`).test(text)
      : matcher(text, airport.iata, true);
    const named = any([airport.name_en, airport.name_zh, ...airport.aliases ?? []]);
    if (!routeCode && !named && (isOcean && !isAir || !any([airport.city]))) continue;
    const confirm = airport.multi_airport_city ? "同城或同服务区多场，按指定机场和货站核对" : airport.iata === "ALA" ? airport.note : undefined;
    add("Airport", `${airport.iata} ${airport.name_en} / ${airport.name_zh}`, confirm, `${airport.iata} ${airport.name_zh}`);
  }
  for (const port of reference.seaports) {
    const codes = [port.locode, ...port.legacy_aliases ?? []];
    const named = any([port.name_en, port.name_zh, port.name_en.replace(/ Port$/, ""), ...port.name_en.split(/\s+\/\s+/),
      ...(port.locode === "VNSGN" ? ["Ho Chi Minh", "Saigon"] : [])]);
    if (!codes.some(code => code && matcher(text, code)) && (!named || isAir && !isOcean)) continue;
    const code = port.locode ?? "代码待核";
    const aliases = port.legacy_aliases?.length ? `（历史别名 ${port.legacy_aliases.join("/")}）` : "";
    add("Seaport", `${code}${aliases} ${port.name_en} / ${port.name_zh}`,
      port.note ?? (port.needs_terminal_confirmation ? "核对实际订舱地点与码头" : undefined), `${code}${aliases} ${port.name_en}`);
  }
  for (const airline of reference.airlines) {
    const named = any([airline.name_en, airline.name_zh, ...airline.aliases.filter(alias => alias !== "KJ*")]);
    if (!named && !matcher(text, airline.iata, true)) continue;
    const kl = airline.code_collision && /\bKJ\*|\b(?:KlasJet|business aviation|private charter|executive charter)\b|公务航空|商务包机/i.test(text);
    const fact = kl ? "KJ* KlasJet（受控重复代码）" : `${airline.iata} ${airline.name_en}`;
    const essential = airline.code_collision || ["D0", "5X", "5Y", "KY", "KZ"].includes(airline.iata);
    add("Airline", fact, essential ? airline.note : airline.type, essential ? `${fact}；${airline.note}` : fact);
  }
  for (const carrier of reference.ocean_carriers) {
    const named = any([carrier.canonical, ...carrier.aliases.filter(alias => !/^[A-Z]{2,4}$/.test(alias))]);
    const one = /(?:\b(?:carrier|line|with|via|by)\b\s*[:=]?\s*ONE\b|\bONE\s+(?:line|vessel|service)\b)/.test(text);
    const code = carrier.short_name === "ONE" ? one : carrier.aliases.some(alias => /^[A-Z]{2,4}$/.test(alias) && matcher(text, alias, true));
    if (!named && !code) continue;
    const fact = `${carrier.short_name} ${carrier.canonical}`;
    add("Carrier", fact, `${carrier.as_of} #${carrier.rank}；${carrier.note}；不凭简称猜 SCAC，不凭排名推直达或舱位`,
      carrier.short_name === "IRISL" ? `${fact}；独立合规筛查` : fact);
  }
  for (const term of reference.incoterms.filter(term => !term.nonstandard)) {
    if (!matcher(text, term.code)) continue;
    const mode = term.transport === "ocean" ? "仅海运/内河" : "全方式";
    add("Incoterm", `${term.code} ${mode}`, `${term.delivery_risk}；${term.customs_insurance}；${term.note}`,
      `${term.code} ${mode}；${term.customs_insurance}`);
  }
  for (const abbr of reference.abbreviations) {
    if (any(abbr.aliases ?? []) || matcher(text, abbr.code.toUpperCase(), true) || matcher(text, abbr.code, true)) {
      add("Abbr", `${abbr.code} ${abbr.name_en} / ${abbr.name_zh}`, undefined, `${abbr.code} ${abbr.name_zh}`);
    }
  }
  return facts;
}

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

export function retrieveKnowledgeContext(queryText: string, customCards: RagKnowledgeCard[] = [], maxChars = 2400) {
  const byId = new Map<string, RagKnowledgeCard>();
  for (const card of builtInCards) byId.set(card.id, card);
  for (const card of customCards) byId.set(card.id, card);
  const customIds = new Set(customCards.map(({ id }) => id));

  const normalized = queryText.normalize("NFKC");
  const lower = normalized.toLowerCase();
  const terms = extractTerms(normalized);
  const codes = normalized.match(/\b[A-Z]{3}(?:[A-Z2-9]{2})?\b/g) ?? [];
  const isOcean = /\b(?:ocean|sea\s*freight|FCL|LCL|vessel|CY|VGM|40HQ|20GP|CN[A-Z]{3})\b/i.test(normalized) || /海运|整柜|拼箱|船期/.test(normalized);
  const isAir = /\b(?:air|a\/f|flight|airport|courier)\b/i.test(normalized)
    || /\b(?:DXB|DWC|MCT|PVG|SHA|SZX|HKG|DUB)\b/.test(normalized)
    || /空运|航班|机场/.test(normalized);
  const airportQuery = normalized.replace(/\bSEA\s+FREIGHT\b/gi, "");
  const isUsLane = /\b(?:United States|U\.S\.?A?\.?|USA|NYC)\b/i.test(normalized)
    || /美国|美西|美东/.test(normalized)
    || reference.airports.some(airport => airport.region.startsWith("美国") && (
      matcher(airportQuery, airport.iata, true)
      || [airport.city, airport.name_en, airport.name_zh, ...airport.aliases ?? []].some(name => matcher(normalized, name))
    ))
    || reference.seaports.some(port => port.region === "美国"
      && [port.locode, port.name_en, port.name_zh].some(name => name && matcher(normalized, name)));

  const scored = [...byId.values()].map((card) => {
    if (!isUsLane && usAnchorIds.has(card.id)) return { card, score: 0 };
    if (card.id.startsWith("trade-") && !customIds.has(card.id)) {
      const needsUs = card.id.startsWith("trade-us-") || ["trade-risk-ddp", "trade-risk-borrow", "trade-risk-low"].includes(card.id);
      if ((needsUs && !isUsLane) || !complianceSignals[card.id]?.test(normalized)) return { card, score: 0 };
      return { card, score: 18 };
    }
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
    if (isAir && !isOcean && card.tags.includes("海运") && !card.tags.includes("海空共享")) score -= 6;
    if (card.id === "fob-vs-fca" && /\b(?:fob|fca)\b/i.test(lower)) score += 8;
    if (card.id === "air-chargeable-weight" && isAir) score += 6;
    if (card.id === "air-battery-magnetism" && isAir && /\b(?:batter|lithium|magnet|hazard|non-hazardous|msds)\b/i.test(lower)) score += 8;

    return { card, score };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);

  const budget = Math.min(maxChars, 2400);
  const facts = referenceFacts(normalized, isAir, isOcean);
  const lines = facts.map(({ compact }) => compact);
  let length = lines.join("\n").length;
  if (length > budget) {
    const omitted = "[KB] 命中超出上下文预算，优先保留完整事实。";
    while (lines.length && length + 1 + omitted.length > budget) length -= lines.pop()!.length + 1;
    if (omitted.length <= budget) lines.push(omitted);
    return lines.join("\n");
  }
  for (let i = 0; i < facts.length; i++) {
    const extra = facts[i].full.length - lines[i].length;
    if (length + extra > budget) continue;
    lines[i] = facts[i].full;
    length += extra;
  }
  for (const { card } of scored.slice(0, 6)) {
    const body = isUsLane ? card.content : card.content.replace(/ISF\s*10\+2|\bFCC\b/gi, "美国专属合规项");
    const line = `- [${card.title}] (${card.tags.join(", ")}): ${card.summary} ${body.slice(0, 360)}`;
    if (length + line.length + (lines.length ? 1 : 0) > budget) continue;
    lines.push(line);
    length += line.length + 1;
  }
  return lines.join("\n");
}
