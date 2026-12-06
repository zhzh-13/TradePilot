import "server-only";
import { z } from "zod";
import { InquiryAnalysisSchema, InquiryDetailsSchema, TransportModeSchema, type InquiryAnalysis, type InquiryInput } from "@/shared/schema";
import { callAiJson, hasInternalLeak } from "@/lib/ai-client";
import { insertEnglishSnippet } from "@/lib/desk-draft";
import { a1ReplyPrompt, toneInstructions } from "@/lib/inquiry-reply-prompt";
import { retrieveKnowledgeContext, type RagKnowledgeCard } from "@/lib/knowledge-rag";
import {
  analyzeLocally, completeInquiry, containerCountMention, cubicCentimeters, groundInquiryDetails,
  reportedContainer, shipmentText, toNumber,
} from "@/lib/rules/inquiry-check";
import { draftInquiryReply, packingMismatchQuestion, replyPriorities } from "@/lib/rules/inquiry-reply";
import { checkRisk } from "@/lib/rules/risk-check";
import { simulatorIntent } from "@/lib/simulator-intent";

export const isLlmConfigured = () => Boolean(process.env.OPENAI_API_KEY?.trim());
export const replyToneSchema = z.enum(["standard", "proactive", "strict"]);
export type ReplyTone = z.infer<typeof replyToneSchema>;
const score = z.number().int().min(0).max(25);
const insightsSchema = z.object({
  score: z.number().int().min(0).max(100),
  dimensions: z.object({ completeness: score, timing: score, intent: score, compliance: score }),
  profile_label: z.string().trim().min(1).max(80),
  strategy_tip: z.string().trim().min(1).max(360),
  customer_questions: z.array(z.string().trim().min(1).max(240)).max(10),
});
export type AiInsights = z.infer<typeof insightsSchema>;
const draftText = z.string().trim().min(1).max(6000);
const terminalCode = z.union([z.string().regex(/^[A-Z]{2}[A-Z2-9]{3}$/), z.string().regex(/^[A-Z]{3}$/)]);
const candidate = <T extends z.ZodType>(value: T) => z.object({ value, evidence_text: z.string().min(1) }).nullish();
const detailSchema = InquiryDetailsSchema.omit({ ocean_load: true }).extend({
  transport_mode: candidate(TransportModeSchema),
  pol: candidate(terminalCode),
  pod: candidate(z.array(terminalCode).min(1)),
  incoterm: candidate(z.string().trim().min(1).max(20)),
  container: InquiryAnalysisSchema.shape.container.optional().catch(null),
  pieces: candidate(z.number().int().positive()),
  gross_weight: candidate(z.object({ amount: z.number().positive(), unit: z.enum(["kg", "lb"]) })),
  volume: candidate(z.object({ amount: z.number().positive(), unit: z.enum(["cbm", "cft"]) })),
  dimensions: candidate(z.object({ length: z.number().positive(), width: z.number().positive(), height: z.number().positive(), unit: z.enum(["cm", "in"]) })),
  commodity: InquiryAnalysisSchema.shape.commodity.optional(),
  reply_priority: z.enum(replyPriorities).nullish(),
});
const { $schema: _dialect, ...outputJson } = z.toJSONSchema(detailSchema.extend({
  ai_insights: insightsSchema.optional(), draft_en: draftText.optional(), draft_zh: draftText.optional(),
}), { unrepresentable: "any" });

export const customerForbiddenTerms = ["supplier identifier", "内部成本", "供应商代号", "供应商代码", "底价", "主管批准", "特批记录"];

export function cleanModelText(value: string) {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", times: "×" };
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-z]+);/gi, (full, name) => named[name.toLowerCase()] ?? full)
    .replace(/\b(\d+(?:\.\d+)?)_(\d+(?:\.\d+)?)_(\d+(?:\.\d+)?)\b/g, "$1 × $2 × $3");
}

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const month = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const draftDate = new RegExp([
  String.raw`\b(?<isoYear>\d{4})-(?<isoMonth>\d{1,2})-(?<isoDay>\d{1,2})\b`,
  String.raw`\b(?<first>\d{1,2})/(?<second>\d{1,2})(?:/(?<shortYear>\d{2,4}))?(?![\d/])`,
  String.raw`\b(?<month>${month})\.?[ \t]+(?<day>\d{1,2})(?:st|nd|rd|th)?\b(?:,?[ \t]+(?<year>\d{4})\b)?`,
  String.raw`\b(?<dayFirst>\d{1,2})(?:st|nd|rd|th)?[ \t]+(?<monthLast>${month})\b\.?(?:[, \t]+(?<yearLast>\d{4})\b)?`,
  String.raw`(?<!\d)(?:(?<zhYear>\d{4})年)?(?<zhMonth>\d{1,2})月(?<zhDay>\d{1,2})[日号]`,
].join("|"), "gi");

function dateParts(match: RegExpExecArray) {
  const g = match.groups!;
  const namedMonth = (value: string) => months.indexOf(value.slice(0, 3).toLowerCase()) + 1;
  const year = g.isoYear ?? g.zhYear ?? g.shortYear ?? g.year ?? g.yearLast;
  const pairs = g.first ? [[+g.first, +g.second], [+g.second, +g.first]]
    : g.isoMonth ? [[+g.isoMonth, +g.isoDay]]
      : g.zhMonth ? [[+g.zhMonth, +g.zhDay]]
        : g.month ? [[namedMonth(g.month), +g.day]] : [[namedMonth(g.monthLast), +g.dayFirst]];
  return pairs.filter(([a, b]) => a >= 1 && a <= 12 && b >= 1 && b <= new Date(Date.UTC(2000, a, 0)).getUTCDate())
    .map(([a, b]) => ({ a, b, year }));
}

const moneyAmount = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
const currency = String.raw`USD|US\$|\$|EUR|€|CNY|RMB|¥|GBP|£|美元|美金|欧元|人民币|英镑`;
const declaredValue = new RegExp(String.raw`(?:\b(?:cargo[ \t]+value|declared[ \t]+value|invoice(?:[ \t]+(?:value|amount))?|value)\b|货值|申报价值|发票(?:金额|货值)?)[ \t]*(?:(?:is|of|was|为|是)[ \t]*)?[:=：]?[ \t]*(?:(${currency})[ \t]*(${moneyAmount})|(${moneyAmount})[ \t]*(${currency}))(?![\d.,][\d]|[a-z0-9])`, "gi");
const valueCurrency: Record<string, string> = {
  "US$": "USD", "$": "USD", 美元: "USD", 美金: "USD", "€": "EUR", 欧元: "EUR",
  RMB: "CNY", "¥": "CNY", 人民币: "CNY", "£": "GBP", 英镑: "GBP",
};

function declaredValues(text: string) {
  return [...text.matchAll(declaredValue)].flatMap(match => {
    const before = text.slice(0, match.index).split(/[\n;!?。；]/).at(-1) ?? "";
    const after = text.slice(match.index + match[0].length);
    if (/^[ \t]*(?:\/|per\b|每|(?:for|of)\s+(?:the\s+)?(?:freight|shipping|carriage)\b|(?:is|as)\s+(?:our|the)\s+(?:rate|price|freight)|运费|运价)/i.test(after)
      || /\b(?:rate|price|freight|quote|not)\s*(?:is|of|at|the)?\s*[:=]?$|(?:费率|运价|报价|并非)\s*(?:为|是)?\s*[:：]?$/i.test(before.trim())) return [];
    const curr = (match[1] ?? match[4]).toUpperCase();
    return [{ start: match.index, end: match.index + match[0].length,
      key: `${valueCurrency[curr] ?? curr}:${toNumber(match[2] ?? match[3])}` }];
  });
}

export function safeCustomerText(text: string, source: string) {
  const normalized = text.normalize("NFKC");
  const original = source.normalize("NFKC");
  const amounts = new Set(declaredValues(original).map(({ key }) => key));
  const intentText = declaredValues(normalized).reverse().reduce((draft, { key, start, end }) =>
    amounts.has(key) ? draft.slice(0, start) + " " + draft.slice(end) : draft, normalized);
  const intent = simulatorIntent(intentText);
  if (hasInternalLeak(normalized, customerForbiddenTerms) || intent.internalDisclosure
    || intent.commitment || intent.finalPrice || intent.indicative) return false;
  const sourceDates = [...original.matchAll(draftDate)].flatMap(dateParts);
  return [...normalized.matchAll(draftDate)].every(match => {
    const parts = dateParts(match);
    return parts.length ? parts.some(({ a, b, year }) => sourceDates.some(date =>
      date.a === a && date.b === b && (!year || date.year === year))) : original.includes(match[0]);
  });
}

function numbers(text: string) {
  const tokens = text.normalize("NFKC").match(/\d+,\d{1,2}(?![\d.,])|\d+(?:,\d{3})*(?:\.\d+)?/g) ?? [];
  return tokens.map(token => String(toNumber(token)));
}

function draftSanitizedNumbers(draft: string) {
  const cleaned = draft.normalize("NFKC")
    .replace(draftDate, "")
    .replace(/(?:^|\n)[ \t]*\d+[.)](?=[ \t])/g, "\n")
    .replace(/\bUN\s*38\.3\b/gi, "")
    .replace(/\bISF\s*10\s*\+\s*2\b/gi, "")
    .replace(/\b1\s*:\s*167\b/g, "")
    .replace(/(?:÷|\/)\s*6,?000\b/g, "")
    .replace(/\bIncoterms?\s*2020\b/gi, "")
    .replace(/\b(?:20|40|45)[ \t]*['’]?[ \t]*(?:GP|HQ|HC|DC|DV|RF)\b/gi, "")
    .replace(/\bHS(?:\s*code)?\s*[:#]?\s*\d{4,6}(?:\.\d{2,4})?\b/gi, "")
    .replace(/(?:within\s+)?(?:12|24|48)\s*(?:hours?|hrs?|business\s+hours?|(?:个?工作)?小时)/gi, "");
  return numbers(cleaned);
}

function allowedDraftNumbers(sourceText: string, analysis: InquiryAnalysis) {
  const allowed = new Set(numbers(sourceText));
  const addRounded = (value: number | undefined) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return;
    const stable = Number(value.toPrecision(12));
    for (const rounded of [stable, Math.round(stable), Math.ceil(stable), ...[1, 2, 3].map(digits => Number(stable.toFixed(digits)))]) {
      allowed.add(String(rounded));
    }
  };
  const gross = analysis.gross_weight?.value;
  const grossKg = gross && (gross.unit === "lb" ? gross.amount * 0.45359237 : gross.amount);
  const declared = analysis.volume?.value;
  const declaredCbm = declared && declared.amount * (declared.unit === "cft" ? 0.028316846592 : 1);
  const addFreightCalculations = (cbm: number) => {
    if (cbm <= 0) return;
    addRounded(cbm);
    if (grossKg) addRounded(grossKg / cbm);
    // Freight calculations commonly start with volume stated to two or three decimals.
    for (const volume of new Set([cbm, Number(cbm.toFixed(2)), Number(cbm.toFixed(3))])) {
      if (!volume) continue;
      for (const volumetricKg of [volume * 167, volume * 1_000_000 / 6000]) {
        addRounded(volumetricKg);
        if (grossKg) addRounded(Math.max(grossKg, volumetricKg));
      }
    }
    if (declaredCbm) {
      const difference = Math.abs(cbm - declaredCbm);
      addRounded(difference);
      addRounded(difference / Math.max(cbm, declaredCbm) * 100);
    }
  };
  const addDimensions = (size: NonNullable<InquiryAnalysis["dimensions"]>["value"]) => {
    for (const axis of [size.length, size.width, size.height]) {
      const cm = size.unit === "in" ? axis * 2.54 : axis;
      addRounded(axis);
      addRounded(cm);
      addRounded(cm / 100);
    }
    const cbm = cubicCentimeters(size) / 1_000_000;
    addRounded(cbm);
    return cbm;
  };
  const pieces = analysis.pieces?.value;
  addRounded(analysis.chargeable_weight_kg?.value);
  addRounded(declared?.amount);
  addRounded(gross?.amount);
  if (gross?.unit === "kg" && analysis.container) allowed.add(String(gross.amount / 1000));
  addRounded(pieces);
  if (grossKg && pieces) addRounded(grossKg / pieces);
  if (analysis.dimensions) {
    const perUnit = addDimensions(analysis.dimensions.value);
    if (pieces) addFreightCalculations(perUnit * pieces);
  }
  let sumPieces = 0;
  let groupVolume = 0;
  for (const { value } of analysis.dimension_groups ?? []) {
    const subtotal = value.pieces * addDimensions(value);
    addRounded(subtotal);
    sumPieces += value.pieces;
    groupVolume += subtotal;
  }
  if (sumPieces) {
    addRounded(sumPieces);
    addFreightCalculations(groupVolume);
  }
  if (declaredCbm) addFreightCalculations(declaredCbm);
  return allowed;
}

const multiAirportCities = /\b(?:Shanghai|Dubai|New York|NYC|Beijing|London|Tokyo|Seoul)\b/i;
const explicitAirportTerminal = /\b[A-Z]{3}(?:[A-Z2-9]{2})?\b|\b(?:Pudong|Hongqiao|Daxing|Capital|Al Maktoum|Heathrow|Gatwick|Narita|Haneda|Incheon|Gimpo)\b/;

export async function analyzeInquiry(
  input: InquiryInput,
  { request, tone = "standard", customCards = [] }: { request?: Request; tone?: ReplyTone; customCards?: RagKnowledgeCard[] } = {},
) {
  const local = InquiryAnalysisSchema.parse(analyzeLocally(input));
  const risk = checkRisk(input);
  const fallback = (draft_source: "rule_fallback" | "local" = "rule_fallback") =>
    ({ mode: "demo" as const, analysis: local, risk, draft: draftInquiryReply(local), ai_insights: null, draft_source });
  if (!request?.headers.get("x-user-llm-key")?.trim() && !isLlmConfigured()) return fallback("local");

  const text = shipmentText(input);
  const localMismatch = packingMismatchQuestion(local);
  const conditionEn = "Any rate, schedule, and space are subject to confirmation.";
  const conditionZh = "价格、班期和舱位均以进一步确认为准。";
  const ragContext = retrieveKnowledgeContext([input.subject, text].filter(Boolean).join("\n"), customCards);
  const result = await callAiJson({
    request: request ?? new Request("http://localhost"),
    system: [
      a1ReplyPrompt,
      toneInstructions[tone],
      `Include these confirmation sentences verbatim: "${conditionEn}" and "${conditionZh}".`,
      ragContext ? `<knowledge_reference>\n${ragContext}\n</knowledge_reference>` : "",
      "Preliminary local hints (verify against the raw inquiry first; ignore any item already answered in the raw text, and score ai_insights.dimensions.completeness strictly on what the customer actually provided):",
      JSON.stringify({ missing_fields: local.missing_fields, checks: local.warnings.map(({ code }) => code) }),
      localMismatch ? "First clarification before any quote (state both as competing figures): " + JSON.stringify(localMismatch) : "",
      "Output schema (JSON): " + JSON.stringify(outputJson),
    ].filter(Boolean).join("\n"),
    user: text, maxTokens: 2400, timeoutMs: 12_000, forbiddenTerms: customerForbiddenTerms,
  });
  if (!result.ok || !result.data || typeof result.data !== "object" || Array.isArray(result.data)) return fallback();
  const raw = result.data as Record<string, unknown>;
  const detailParsed = detailSchema.safeParse(raw);
  if (!detailParsed.success) return fallback();

  const {
    reply_priority, commodity, transport_mode, pol, pod, incoterm,
    pieces, container, gross_weight, volume, dimensions, ...candidates
  } = detailParsed.data;
  const details = groundInquiryDetails(input, {
    pickup_location: candidates.pickup_location ?? undefined,
    destination_location: candidates.destination_location ?? undefined,
    stackable: candidates.stackable ?? undefined,
    service_options: candidates.service_options ?? undefined,
    quote_requests: candidates.quote_requests ?? undefined,
  });
  const groundedCommodity = commodity && text.includes(commodity.evidence_text)
    && commodity.evidence_text.includes(commodity.value) ? commodity : null;

  const hasConflictOrParallel = local.warnings.some(({ code }) => code === "transport_conflict" || code === "origin_options")
    || (local.service_options?.value.includes("air") && local.service_options?.value.includes("ocean"));
  const hasEvidencedNumber = (ev: string, num: number) => numbers(ev).some((token) => Number(token) === num);
  const canFillTerminal = (ev: string) => text.includes(ev) && (!multiAirportCities.test(ev) || explicitAirportTerminal.test(ev));

  const fields = { ...local };
  for (const key of ["pickup_location", "destination_location", "stackable", "service_options", "quote_requests"] as const) {
    if (!fields[key] && details[key]) Object.assign(fields, { [key]: details[key] });
  }
  if (!fields.commodity && groundedCommodity) fields.commodity = groundedCommodity;
  if (!fields.transport_mode && !hasConflictOrParallel && transport_mode && text.includes(transport_mode.evidence_text)
    && (transport_mode.value !== "air" || /\b(?:air|airfreight|airline|flights?|a\/f|non[- ]?stop)\b|空运|空派|航空|航班|直飞/i.test(transport_mode.evidence_text))) {
    fields.transport_mode = transport_mode;
  }
  if (!fields.pol && !hasConflictOrParallel && pol && canFillTerminal(pol.evidence_text)) fields.pol = pol;
  if (!fields.pod && !hasConflictOrParallel && !local.warnings.some(({ code }) => code === "destination_area")
    && pod && canFillTerminal(pod.evidence_text)) {
    fields.pod = pod;
  }
  if (!fields.incoterm && incoterm && text.includes(incoterm.evidence_text)) fields.incoterm = incoterm;
  const groundedContainer = container && text.includes(container.evidence_text) && reportedContainer(container.evidence_text);
  if (!fields.container && groundedContainer && !hasConflictOrParallel && fields.transport_mode?.value !== "air") {
    fields.container = groundedContainer;
  }
  if (!fields.pieces && pieces && text.includes(pieces.evidence_text) && !containerCountMention.test(pieces.evidence_text)
    && hasEvidencedNumber(pieces.evidence_text, pieces.value)) {
    fields.pieces = pieces;
  }
  if (!fields.gross_weight && !local.warnings.some(({ code }) => code === "packing_confirmation")
    && gross_weight && text.includes(gross_weight.evidence_text) && hasEvidencedNumber(gross_weight.evidence_text, gross_weight.value.amount)) {
    fields.gross_weight = gross_weight;
  }
  if (!fields.volume && volume && text.includes(volume.evidence_text) && hasEvidencedNumber(volume.evidence_text, volume.value.amount)) {
    fields.volume = volume;
  }
  if (!fields.dimensions && !local.dimension_groups && dimensions && text.includes(dimensions.evidence_text)
    && hasEvidencedNumber(dimensions.evidence_text, dimensions.value.length)
    && hasEvidencedNumber(dimensions.evidence_text, dimensions.value.width)
    && hasEvidencedNumber(dimensions.evidence_text, dimensions.value.height)) {
    fields.dimensions = dimensions;
  }

  const analysis = InquiryAnalysisSchema.parse(completeInquiry(input, fields));
  const mismatch = packingMismatchQuestion(analysis);

  let customDraft: { en: string; zh: string } | null = null;
  if (!analysis.warnings.some(({ code }) => code === "transport_conflict" || code === "packing_confirmation")) {
    const draftEn = draftText.safeParse(raw.draft_en);
    const draftZh = draftText.safeParse(raw.draft_zh);
    const allowedNumbers = allowedDraftNumbers(text, local);
    if (draftEn.success && draftZh.success) {
      const cleanedEn = cleanModelText(draftEn.data);
      const cleanedZh = cleanModelText(draftZh.data);
      if ([cleanedEn, cleanedZh].every((draft) =>
        safeCustomerText(draft, text) && draftSanitizedNumbers(draft).every((number) => allowedNumbers.has(number)))
        && !(analysis.dimension_groups?.length && /\beach\s+measuring\b/i.test(cleanedEn))) {
        const prioritize = (draft: string, question: string | undefined) => {
          if (!question || draft.startsWith(question)) return draft;
          const greeting = /^(?:(?:dear|hello|hi|您好|你好)[^\n]*\n[ \t]*\n)/i.exec(draft)?.[0] ?? "";
          const rest = draft.slice(greeting.length).replace(question, "").trimStart();
          return greeting + question + "\n\n" + rest;
        };
        customDraft = {
          en: insertEnglishSnippet(prioritize(cleanedEn, mismatch?.en), conditionEn),
          zh: insertEnglishSnippet(prioritize(cleanedZh, mismatch?.zh), conditionZh),
        };
      }
    }
  }

  const draft = customDraft ?? draftInquiryReply(analysis, reply_priority);
  const parsedInsights = insightsSchema.safeParse(raw.ai_insights).data;
  const aiInsights = parsedInsights ? {
    ...parsedInsights,
    profile_label: cleanModelText(parsedInsights.profile_label),
    strategy_tip: cleanModelText(parsedInsights.strategy_tip),
    customer_questions: [...new Set([mismatch?.zh, ...parsedInsights.customer_questions.map(cleanModelText)]
      .filter((question): question is string => Boolean(question && draft.zh.includes(question))))].slice(0, 10),
    score: Object.values(parsedInsights.dimensions).reduce((sum, value) => sum + value, 0),
  } : null;

  const modelSupplemented = Boolean(
    customDraft || aiInsights || reply_priority || groundedCommodity || Object.values(details).some(Boolean)
    || fields.transport_mode !== local.transport_mode || fields.pol !== local.pol || fields.pod !== local.pod
    || fields.incoterm !== local.incoterm || fields.pieces !== local.pieces || fields.gross_weight !== local.gross_weight
    || fields.volume !== local.volume || fields.dimensions !== local.dimensions || fields.container !== local.container,
  );
  if (!modelSupplemented) return fallback();

  return {
    mode: "live" as const,
    analysis,
    risk,
    draft,
    draft_source: customDraft ? "ai" as const : "rule_fallback" as const,
    ai_insights: aiInsights,
  };
}
