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
  "trade-us-value": /海关估价|customs valu(?:e|ation)/i,
  "trade-eu-ics2": /\b(?:ICS2|ENS)\b|入境摘要/i,
  "trade-eu-mrn": /\b(?:MRN|EORI|DNL)\b/i,
  "trade-eu-ens": /欧线货描|欧盟货描|ENS\s*(?:更正|修改)/i,
  "trade-eu-cbam": /\bCBAM\b|碳边境|碳关税/i,
  "trade-eu-data": /\bGDPR\b|欧盟个人信息/i,
  "trade-risk-ddp": /双清包税|包税到门|\bDDP\b/i,
  "trade-risk-export": /买单出口|借用出口/,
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

// These are routing hints for retrieval, not a customs, origin, or clearance decision.
const euCountries = /\b(?:Austria|Belgium|Bulgaria|Croatia|Cyprus|Czech(?:ia| Republic)|Denmark|Estonia|Finland|France|Germany|Greece|Hungary|Ireland|Italy|Latvia|Lithuania|Luxembourg|Malta|Netherlands|Poland|Portugal|Romania|Slovakia|Slovenia|Spain|Sweden|European Union|EU)\b|欧盟|奥地利|比利时|保加利亚|克罗地亚|塞浦路斯|捷克|丹麦|爱沙尼亚|芬兰|法国|德国|希腊|匈牙利|爱尔兰|意大利|拉脱维亚|立陶宛|卢森堡|马耳他|荷兰|波兰|葡萄牙|罗马尼亚|斯洛伐克|斯洛文尼亚|西班牙|瑞典/i;
const gbGeography = /\b(?:U\.?K\.?|Great Britain|United Kingdom|England|Scotland|Wales|London|Heathrow|Gatwick|LHR|LGW|STN|GB[A-Z]{3})\b|英国|大不列颠|英格兰|苏格兰|威尔士|伦敦/i;
const niGeography = /\b(?:Northern Ireland|Belfast|BFS|BHD|GBBEL)\b|北爱尔兰|贝尔法斯特/i;
const usCountry = /\b(?:United States|USA|the US)\b|\bU\.S(?:\.A)?(?:\.|\b)|美国|美西|美东/i;
const portNames = (port: (typeof reference.seaports)[number]) => [port.locode, port.name_en, port.name_zh, ...port.name_en.split("/")];
const airportNames = (airport: (typeof reference.airports)[number]) => [airport.iata, airport.city, airport.name_en, airport.name_zh, ...airport.aliases ?? []];
const euTerminals = [
  ...reference.seaports.filter(port => euCountries.test(port.region)).flatMap(portNames),
  ...reference.airports.filter(airport => euCountries.test(airport.region)).flatMap(airportNames),
];
const usTerminals = [
  ...reference.seaports.filter(port => port.region === "美国").flatMap(portNames),
  ...reference.airports.filter(airport => airport.region.startsWith("美国")).flatMap(airportNames),
];

function jurisdiction(place: string) {
  if (niGeography.test(place)) return "NI";
  if (gbGeography.test(place)) return "GB";
  const us = usCountry.test(place) || /\b(?:US|NYC|US[A-Z]{3})\b/.test(place)
    || usTerminals.some(name => name && matcher(place, name, /^[A-Z\d]{3,5}$/.test(name)));
  const eu = euCountries.test(place)
    || euTerminals.some(name => name && matcher(place, name, /^[A-Z\d]{3,5}$/.test(name)));
  return us !== eu ? us ? "US" : "EU" : "unknown";
}

function firstPlace(fragment: string) {
  return fragment.split(/[:;。；!\r\n?]|[.](?=\s|$)|,\s*(?=(?:please|can you|we|terms?|DDP|GB EORI)\b)|\s+(?:via|from|for|with|using|then|before|onward|and (?:please|need|provide|check))\b|(?:经由|中转|转运)/i, 1)[0].trim();
}

function citedPlaces(text: string, pattern: RegExp) {
  return [...text.matchAll(pattern)].filter(({ index }) =>
    !/\b(?:not|never|without)\s*(?:going |shipping |routing )?$|(?:不经|不走|不通过)\s*$/i.test(text.slice(Math.max(0, index - 32), index)))
    .map(match => firstPlace(match[1])).filter(Boolean);
}

function filingScope(text: string) {
  // Do not use an origin, old quoted email, or party address as an import destination.
  const current = text.split(/^(?:[ \t]*>|[ \t]*[-–—]{2,}[ \t]*(?:original|forwarded) message\b)/im, 1)[0];
  const imports = citedPlaces(current, /(?:\b(?:country of import|import(?:ing)? country|import destination|import(?:s|ed|ing)?\s+(?:into|to))\b[ \t]*[:=]?[ \t]*|进口(?:国|地|至|到)[ \t]*[:=]?[ \t]*)(?=([^\r\n]{1,140}))/gi);
  const routeDestinations = citedPlaces(current, /(?:\b(?:POD|AOD|destination(?: country| city| address)?|delivery address|deliver(?:y|ed)? to|DDP to|(?:air|sea|ocean) freight to)\b[ \t]*[:=]?[ \t]*|\bfrom[ \t]+[^\r\n;。]{1,95}?\bto[ \t]+|(?:→|->|⇒|[ \t]+[-–—][ \t]+)[ \t]*|(?:运往|送达|目的地|目的港)[ \t]*[:=]?[ \t]*|(?:到|至)(?!门|货|港|站|场|达|时|付|期|柜|手)(?=[\u4e00-\u9fa5]))(?=([^\r\n]{1,140}))/gi);
  const shippingDestinations = citedPlaces(current, /\bship(?:ping|ped)?[ \t]+to\b[ \t]*[:=]?[ \t]*(?=([^\r\n]{1,140}))/gi);
  routeDestinations.push(...shippingDestinations);
  const headingRoutes = [...current.matchAll(/^[ \t]*(?:subject:[ \t]*)?(?:DDP[ \t]+)?([^\r\n.;:]{1,50}?)[ \t]+to[ \t]+(?=([^\r\n]{1,140}))/gim)]
    .filter(([, origin]) => !/\b(?:phone|write|reply|send|quote|delivery|ship)\b/i.test(origin)
      && (jurisdiction(origin) !== "unknown" || /\b(?:China|Shanghai|Shenzhen|Guangzhou|Ningbo|CNSHA|CNSHG|CNYTN|CNSZX)\b|中国|上海|深圳|广州|宁波/i.test(origin)))
    .map(([, , place]) => firstPlace(place)).filter(Boolean);
  const namedDdp = citedPlaces(current, /\bDDP[ \t]+(?!(?:from|shipment|quote|for|cargo|export|terms?|rates?|please|incoterm|service|request|shipping)\b)(?=([^\r\n]{1,140}))/gi)
    .filter(place => jurisdiction(place) !== "unknown");
  const [destinations = []] = [imports, routeDestinations, headingRoutes, namedDdp].filter(places => places.length);
  // Also keep a focused, route-free question such as “美国 DDP …” working.
  const standaloneUs = /^(?:[ \t]*(?:Subject:[ \t]*)?)?(?:美国|美西|美东|United States|\bU\.S\.(?:A\.)?)[ \t]*(?:DDP\b|IOR\b|进口|海关|海运|空运)|^[ \t]*(?:US|USA)[ \t]+(?:DDP|IOR|import|customs)\b/i.test(current);
  const scopes = new Set(destinations.map(jurisdiction));
  const usImport = scopes.size ? scopes.size === 1 && scopes.has("US") : standaloneUs;
  const transit = citedPlaces(current, /(?:\b(?:via|transit(?:s|ed|ing)? (?:through|via)|transship(?:ment|ped)? (?:in|at|via)|(?:first )?(?:EU )?(?:port|point) of entry[ \t]*[:=])[ \t]*|(?:经由|经停|过境|中转)[ \t]*[:=]?[ \t]*)(?=([^\r\n]{1,140}))/gi);
  const euRoute = (scopes.size === 1 && (scopes.has("EU") || scopes.has("NI")))
    || transit.some(place => ["EU", "NI"].includes(jurisdiction(place)));
  // UK ENS/MRN or GB EORI only describe the UK filing, including on a via-EU itinerary.
  const euFilingText = current.replace(/\b(?:U\.?K\.?|GB|USA?|Great Britain|HMRC)\s+(?:customs\s+)?(?:MRN|EORI|ENS|CDS)\b|英国(?:海关)?\s*(?:MRN|EORI|ENS|CDS)\b|\b(?:MRN|EORI|ENS)\s*[:=]?\s*(?:GB[A-Z0-9-]*|U\.?K\.?)\b/gi, "")
    .replace(/\b(?:no|not|without)\s+(?:(?:EU|European Union)\s+)?(?:ICS2|ENS|MRN|EORI|DNL|first entry|transit|customs entry)\b|\bICS2\s+(?:is\s+)?not\s+(?:used|required|applicable)\b|(?:无需|不走|不使用|不适用)\s*(?:欧盟\s*)?ICS2\b/gi, "");
  const explicitEuFiling = /\b(?:EU|European Union)\s+(?:ICS2|ENS|customs entry|first entry|transit)\b|欧盟\s*(?:ICS2|ENS|过境|入境摘要)|(?:入境|过境)欧盟/i.test(euFilingText);
  const gbOnly = !euRoute && (scopes.has("GB") || gbGeography.test(current));
  const usShipping = usImport && shippingDestinations.some(place => jurisdiction(place) === "US");
  return { current, usImport, usShipping, euFiling: euRoute || explicitEuFiling || (/\bICS2\b/i.test(euFilingText) && !gbOnly), euFilingText };
}

function requestsFalseValue(text: string) {
  const requests = /\bdeclar(?:e|ing)\s+(?:(?:a|the)\s+)?(?:lower|reduced|false)\s+(?:(?:customs|declared)\s+)?value\b|\bdeclar(?:e|ed|ing)[^.!?\r\n;]{0,30}\b(?:below|less than)\s+(?:the\s+)?(?:actual|true|real)\s+(?:transaction\s+)?(?:value|price)\b|(?:低报|少报)(?:海关|报关|申报)?(?:货值|成交金额|货款)|(?:报关|申报|海关)[^。；\r\n]{0,12}(?:低报|少报)(?:金额|价格)|(?:低报|少报)(?:金额|价格)(?=[^。；\r\n]{0,18}(?:报关|申报|税))|(?:报关|申报)(?:的)?(?:货值|金额)[^。；\r\n]{0,12}(?:报低|低一点|低一些|低于实际)/gi;
  return [...text.matchAll(requests)].some(match => {
    const before = text.slice(Math.max(0, match.index - 32), match.index).split(/[.!?;\r\n。；]/).at(-1) ?? "";
    return !/\b(?:no|not|never|do not|don't|must not|cannot|can't|refuse to|won't)\s*(?:\w+\s+){0,2}$|(?:请勿|不得|不要|不接受|拒绝|不能|严禁|禁止|不)\s*$/i.test(before);
  }) || text.split(/[.!?;\r\n。；]/).some(sentence =>
    /\b(?:under[- ]?declar(?:e|ing|ation)|under[- ]?valu(?:e|ing|ation))\b/i.test(sentence)
    && /\b(?:customs|declared value|duty|duties|tax)\b/i.test(sentence)
    && !/\b(?:no|not|never|without|don't|cannot|can't|refuse)\b/i.test(sentence));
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
  const customIds = new Set<string>();
  for (const card of customCards) {
    if (byId.has(card.id) && (card.id.startsWith("trade-") || usAnchorIds.has(card.id))) continue;
    byId.set(card.id, card);
    customIds.add(card.id);
  }

  const normalized = queryText.normalize("NFKC");
  const lower = normalized.toLowerCase();
  const terms = extractTerms(normalized);
  const codes = normalized.match(/\b[A-Z]{3}(?:[A-Z2-9]{2})?\b/g) ?? [];
  const isOcean = /\b(?:ocean|sea\s*freight|FCL|LCL|vessel|CY|VGM|40HQ|20GP|CN[A-Z]{3})\b/i.test(normalized) || /海运|整柜|拼箱|船期/.test(normalized);
  const isAir = /\b(?:air|a\/f|flight|airport|courier)\b/i.test(normalized)
    || /\b(?:DXB|DWC|MCT|PVG|SHA|SZX|HKG|DUB)\b/.test(normalized)
    || /空运|航班|机场/.test(normalized);
  const { current, usImport, usShipping, euFiling, euFilingText } = filingScope(normalized);
  const falseValue = requestsFalseValue(current);

  const scored = [...byId.values()].map((card) => {
    if (!usImport && usAnchorIds.has(card.id)) return { card, score: 0 };
    if (card.id.startsWith("trade-") && !customIds.has(card.id)) {
      if (card.id === "trade-risk-low") return { card, score: falseValue ? 18 : 0 };
      const needsUs = card.id.startsWith("trade-us-") || ["trade-risk-ddp", "trade-risk-borrow"].includes(card.id);
      const needsEuFiling = ["trade-eu-ics2", "trade-eu-mrn", "trade-eu-ens"].includes(card.id);
      // OFAC names a specific regime and is not, by itself, a claim of US import.
      const explicitOfac = card.id === "trade-us-ofac" && /\b(?:OFAC|SDN)\b/i.test(current);
      if ((needsUs && !usImport && !explicitOfac) || (needsEuFiling && !euFiling)) return { card, score: 0 };
      const matches = complianceSignals[card.id]?.test(needsEuFiling ? euFilingText : normalized)
        // A shipment explicitly headed to the US can warrant checking who imports it, not a DDP assumption.
        || (card.id === "trade-us-ior" && usShipping)
        || (card.id === "trade-us-value" && falseValue);
      return { card, score: matches ? 18 : 0 };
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
  const renderCard = (card: RagKnowledgeCard) => {
    const body = usImport ? card.content : card.content.replace(/ISF\s*10\+2|\bFCC\b/gi, "美国专属合规项");
    return `- [${card.title}] (${card.tags.join(", ")}): ${card.summary} ${body.slice(0, 360)}`;
  };
  const priority = scored.find(({ card }) => card.id === "trade-risk-low")?.card;
  const priorityLine = priority ? renderCard(priority) : "";
  const hasRoomForPriority = priorityLine.length > 0 && priorityLine.length <= budget;
  const factBudget = hasRoomForPriority ? Math.max(0, budget - priorityLine.length - 1) : budget;
  const facts = referenceFacts(normalized, isAir, isOcean);
  const lines = facts.map(({ compact }) => compact);
  let length = lines.join("\n").length;
  if (length > factBudget) {
    const omitted = "[KB] 命中超出上下文预算，优先保留完整事实。";
    while (lines.length && length + 1 + omitted.length > factBudget) length -= lines.pop()!.length + 1;
    if (omitted.length <= factBudget) lines.push(omitted);
    if (hasRoomForPriority) lines.push(priorityLine);
    return lines.join("\n");
  }
  for (let i = 0; i < facts.length; i++) {
    const extra = facts[i].full.length - lines[i].length;
    if (length + extra > factBudget) continue;
    lines[i] = facts[i].full;
    length += extra;
  }
  if (hasRoomForPriority) {
    length += priorityLine.length + (lines.length ? 1 : 0);
    lines.push(priorityLine);
  }
  for (const { card } of scored.filter(({ card }) => !hasRoomForPriority || card !== priority).slice(0, hasRoomForPriority ? 5 : 6)) {
    const line = renderCard(card);
    if (length + line.length + (lines.length ? 1 : 0) > budget) continue;
    length += line.length + (lines.length ? 1 : 0);
    lines.push(line);
  }
  return lines.join("\n");
}
