import type { InquiryAnalysis } from "../../shared/schema";
import { cargoMentions } from "./inquiry-cargo";
import { cubicCentimeters, reportedContainerWeight } from "./inquiry-check";
import { itemFindings } from "./compliance-precheck";
import { usDestination } from "./hs-commodity";

const questions = {
  "运输方式": ["Would you prefer ocean freight or air freight?", "请问您希望采用海运还是空运？"],
  "空运或快递报价范围": ["Would you like us to quote air freight, courier service, or both?", "请确认需要空运、快递，还是两种方案都报价。"],
  "起运港／机场": ["Which origin port or airport should we use?", "请确认起运港或起飞机场。"],
  "目的港／机场": ["Which destination port or airport should we quote for?", "请确认需要报价的目的港或目的机场。"],
  "派送地址": ["Could you share the full delivery address?", "请提供完整的派送地址。"],
  "品名": ["What is the exact product name and what is it used for?", "请提供准确品名及用途。"],
  "件数": ["How many cartons, pallets, or other packages are in the shipment?", "请提供包装种类和总件数。"],
  "总毛重及单位": ["What is the total gross weight, including packaging, in kg or lb?", "请提供含包装的总毛重，并注明 kg 或 lb。"],
  "单件尺寸及单位": ["Could you provide the length, width, and height per package in cm or in? If sizes differ, please give the count for each size.", "请提供单件长、宽、高及单位（厘米或英寸）。如有多种尺寸，请注明各尺寸的件数。"],
  "体积": ["What is the total shipment volume in CBM or cubic feet?", "请提供整票货物的总体积，并注明立方米或立方英尺。"],
  "整柜或拼箱": ["Do you need a full container (FCL) or a less-than-container-load (LCL) service?", "请确认需要整柜（FCL）还是拼箱（LCL）。"],
  "箱型与箱量": ["What container type and quantity are required?", "请确认所需箱型与箱量。"],
  "明确的货好日": ["What is the cargo-ready date, including the year (YYYY-MM-DD)?", "请用 YYYY-MM-DD 确认货好日（含年份）。"],
  "贸易条款及交接地点": ["Which Incoterm and named place or port should we use?", "请确认贸易条款及指定交接地点或港口。"],
  "提货地址": ["Could you share the full pickup address?", "请提供完整的提货地址。"],
  "堆叠属性": ["Could you confirm whether the cargo can be stacked?", "请确认货物是否可堆叠。"],
  "无线、锂电池及磁性属性": ["Does the cargo have wireless functions, contain batteries, or include magnets or magnetic components?", "请确认货物是否有无线功能、含电池或含磁铁等磁性部件。"],
  "ISF 申报责任方": ["Who will be responsible for the U.S. ISF filing, and will a customs broker file it on their behalf?", "请确认美国 ISF 申报责任方及是否委托报关代理提交。"],
} satisfies Record<string, [string, string]>;

export type InquiryMissingField = keyof typeof questions;
export const replyPriorities = ["shipment", "compliance"] as const;

const monthAndDay = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const inlandAlmaty = /^(?:Almaty|阿拉木图)$/i;

export function packingMismatchQuestion(analysis: InquiryAnalysis) {
  const warning = analysis.warnings.find(({ code }) => code === "packing_mismatch");
  const groups = analysis.dimension_groups;
  if (!warning || !groups?.length) return null;
  const count = groups.reduce((total, { value }) => total + value.pieces, 0);
  const cbm = groups.reduce((total, { value }) => total + value.pieces * cubicCentimeters(value), 0) / 1_000_000;
  const header = [
    analysis.pieces && analysis.pieces.value + " packages",
    analysis.volume && `${analysis.volume.value.amount.toFixed(2)} ${analysis.volume.value.unit}`,
  ].filter(Boolean).join(" / ");
  return {
    en: `The packing details add up to ${count} packages / ${cbm.toFixed(2)} cbm${header ? `, while the header lists ${header}` : ""}. Could you confirm the actual shipment count and total volume before we quote?`,
    zh: warning.message,
  };
}

function packingAcknowledgement({ pieces, gross_weight: gross, dimensions, dimension_groups: groups, volume, chargeable_weight_kg: cw, transport_mode: mode, container, destination_location }: InquiryAnalysis) {
  if (!pieces && container && mode?.value === "ocean") {
    const { quantity, unit_type } = container.value;
    const size = unit_type.replace("（GP/HQ 待确认）", "");
    const total = gross && `${gross.value.amount} ${gross.value.unit}`;
    const single = reportedContainerWeight(gross?.evidence_text ?? "", container);
    const each = single && `${single.value.amount} ${single.value.unit}`;
    return {
      en: `We've noted ${quantity} × ${size} containers${each ? `, ${each} gross per container` : ""}${total ? `, ${total} total gross` : ""}.`,
      zh: `已记录 ${quantity} × ${size} 整柜${each ? `，单柜毛重 ${each}` : ""}${total ? `，整票总毛重 ${total}` : ""}。`,
    };
  }
  if (!pieces || !gross) return null;
  const count = pieces.value;
  const kind = pieces.evidence_text.match(/\b(box|carton|pallet|plt|crate)(?:es|s)?\b/i)?.[1].toLowerCase().replace(/^plt$/, "pallet") ?? "package";
  const englishCount = (amount: number) => `${amount} ${amount === 1 ? kind : kind === "box" ? "boxes" : kind + "s"}`;
  const chineseUnit = kind === "pallet" ? "托" : ["box", "carton", "crate"].includes(kind) ? "箱" : "件";
  const size = ({ length, width, height, unit }: NonNullable<InquiryAnalysis["dimensions"]>["value"]) =>
    `${length} × ${width} × ${height} ${unit}`;
  const groupValues = groups?.map(({ value }) => value) ?? [];
  const reconciled = groupValues.length > 0 && groupValues.reduce((sum, group) => sum + group.pieces, 0) === count;
  const sizesEn = reconciled ? groupValues.map((group) => `${englishCount(group.pieces)} measuring ${size(group)}`).join(" and ")
    : !groups && dimensions ? `each measuring ${size(dimensions.value)}` : "";
  const sizesZh = reconciled ? groupValues.map((group) => `${group.pieces} ${chineseUnit}为 ${size(group)}`).join("，")
    : !groups && dimensions ? `单件尺寸 ${size(dimensions.value)}` : "";
  const weight = `${gross.value.amount} ${gross.value.unit}`;

  const notesEn: string[] = [];
  const notesZh: string[] = [];
  if (groupValues.length > 0 && !reconciled) {
    notesEn.push(`across ${groupValues.length} pallets (${groupValues.map((group, index) => `Pallet ${index + 1}: ${size(group)}`).join("; ")})`);
    notesZh.push(`分 ${groupValues.length} 托（${groupValues.map((group, index) => `托 ${index + 1}：${size(group)}`).join("；")}）`);
  }
  if (volume) {
    const volText = `${volume.value.amount} ${volume.value.unit}`;
    notesEn.push(`total volume ${volText}`);
    notesZh.push(`总体积 ${volText}`);
  }
  if (mode?.value === "air" && cw) {
    notesEn.push(`estimated air chargeable weight ${cw.value} kg (÷6000)`);
    notesZh.push(`按 ÷6000 预估空运计费重 ${cw.value} kg`);
  } else if (!mode && volume && gross.value.unit === "kg" && volume.value.unit === "cbm") {
    const estAirCw = Math.ceil(Math.max(gross.value.amount, (volume.value.amount * 1_000_000) / 6000) * 100) / 100;
    const inland = inlandAlmaty.test(destination_location?.value ?? "");
    notesEn.push(`approx. ${estAirCw} kg chargeable by air (÷6000)${inland ? "" : `, or ${volume.value.amount} cbm W/M by ocean LCL`}`);
    notesZh.push(`若走空运，按 ÷6000 预估计费重约 ${estAirCw} kg${inland ? "" : `，若走海运拼箱则按 ${volume.value.amount} cbm W/M 计`}`);
  }

  return {
    en: `For the quote, we'll use the reported ${englishCount(count)} and ${weight} gross${sizesEn ? `, with ${sizesEn}` : ""}${notesEn.length ? ` (${notesEn.join("; ")})` : ""}.`,
    zh: `我们会按您提供的货况核价。共 ${count} ${chineseUnit}，毛重 ${weight}${sizesZh ? `，${sizesZh}` : ""}${notesZh.length ? `（${notesZh.join("；")}）` : ""}。`,
  };
}

type BriefPart = { en: string; zh: string; missing: (draft: string, lang: "en" | "zh") => string | undefined };

export function airRoute(analysis: InquiryAnalysis): BriefPart | undefined {
  const { pol, pod } = analysis;
  if (analysis.transport_mode?.value !== "air" || !pol || analysis.warnings.some(w => w.code === "origin_options")) return;
  const destinations = analysis.warnings.some(w => w.code === "destination_conflict") ? [] : pod?.value ?? [];
  const arrival = destinations.join("/");
  const required = [pol.value, ...destinations].map(code => new RegExp("\\b" + code + "\\b", "i"));
  return {
    en: "We will check air freight ex " + pol.value + (arrival ? " to " + arrival : "") + ".",
    zh: arrival ? "我们将核查 " + pol.value + " 至 " + arrival + " 的空运方案。" : "我们将从 " + pol.value + " 起飞的方案开始询价。",
    missing(draft, lang) { return required.every(pattern => pattern.test(draft)) ? undefined : this[lang]; },
  };
}

export function airBrief(analysis: InquiryAnalysis) {
  const { requested_carriers, pickup_options, routing_options, alternate_pols, cargo_items, pol, pod } = analysis;
  const conflict = analysis.warnings.some(w => w.code === "destination_conflict");
  const originPending = analysis.warnings.some(w => w.code === "origin_options");
  if (!conflict && analysis.transport_mode?.value !== "air") return;
  if (!conflict && !originPending && !requested_carriers && !pickup_options
    && !routing_options && !alternate_pols && !cargo_items && !analysis.weight_reconciliation?.conflict) return;
  const transfer = /Nantong|南通/i.test(analysis.pickup_location?.value ?? "");
  const checks = itemFindings(cargo_items ?? [], !conflict && usDestination("", pod?.value), true);
  const parts: BriefPart[] = [];
  const add = (en: string, zh: string, enPatterns: RegExp[], zhPatterns: RegExp[]) => {
    parts.push({ en, zh, missing: (draft, lang) => (lang === "en" ? enPatterns : zhPatterns).every(pattern => pattern.test(draft)) ? undefined : lang === "en" ? en : zh });
  };
  const addGroup = <T,>(topics: readonly T[], render: (topics: T[]) => { en: string; zh: string },
    covered: (topic: T, draft: string, lang: "en" | "zh") => boolean) => {
    parts.push({ ...render([...topics]), missing(draft, lang) {
      const missing = topics.filter(topic => !covered(topic, draft, lang));
      return missing.length ? render(missing)[lang] : undefined;
    } });
  };
  const codePattern = (code: string) => new RegExp("\\b" + code + "\\b", "i");
  if (conflict) add("Please confirm the destination airport before we quote.", "请确认最终目的机场。",
    [/destination airport/i], [/目的机场|到达机场/]);
  if (analysis.transport_mode?.value !== "air") return parts;
  if (analysis.warnings.some(w => w.code === "importer_address")) add(
    "Please clarify the consignee’s relationship with the U.S. importer.", "请确认收件方与美国实际进口方关系。",
    [/consignee/i, /importer/i], [/收件/, /进口方|进口商/]);
  if (analysis.weight_reconciliation?.conflict) add(
    "Please reconcile the email, package rows and packing list totals.", "请核对邮件、各包装分项和箱单总计的差异。",
    [/reconcile|discrepancy|mismatch/i, /totals?|gross weight/i], [/核对|差异/, /总计|毛重/]);
  const route = airRoute(analysis);
  if (route) parts.push(route);
  else add("Please confirm the preferred departure airport.", "请确认首选起飞机场。",
    [/departure airport|airport of origin/i], [/起飞|始发|起运机场/]);
  for (const { value } of alternate_pols ?? []) add(
    "We will also check the alternative ex " + value + ".", "备选起飞机场 " + value + " 也会一并询价。",
    [codePattern(value)], [codePattern(value)]);
  const carriers = requested_carriers?.map(item => item.code) ?? [];
  if (carriers.length) {
    addGroup(carriers, codes => ({
      en: "We will request " + (codes.length > 1 ? "separate quotes" : "a quote") + " from " + codes.join(" / ") + ", subject to availability.",
      zh: "我们会向 " + codes.join(" / ") + (codes.length > 1 ? " 分别" : " ") + "询价，以实际可用方案为准。",
    }), (code, draft) => codePattern(code).test(draft));
  }
  const routes = routing_options?.map(option => option.value) ?? [];
  if (routes.length) {
    const mentions = {
      direct: { en: /\b(?:direct|nonstop|non-stop)\b/i, zh: /直飞|直航/ },
      indirect: { en: /indirect|connect(?:ing|ion)|layovers?|via a hub|one.stop/i, zh: /中转|转机/ },
      flight_schedules: { en: /schedules?|timetables?/i, zh: /班期|时刻表|航班表/ },
    };
    addGroup(routes, options => {
      const modes = options.filter(x => x !== "flight_schedules");
      const schedules = options.includes("flight_schedules");
      return {
        en: "We will check " + (modes.length ? modes.join(" and ") + " options" + (schedules ? " with flight schedules" : "") : "flight schedules") + ".",
        zh: "我们将核对" + modes.map(m => m === "direct" ? "直飞" : "中转").join("与")
          + (modes.length ? "方案" : "") + (schedules ? (modes.length ? "及" : "") + "班期" : "") + "。",
      };
    }, (value, draft, lang) => mentions[value][lang].test(draft));
  }
  if (pickup_options?.length) {
    const mentions = {
      dedicated: { en: /(?:dedicated|exclusive|private)(?: [\w-]+){0,3} (?:pick.?up|collection|truck)/i, zh: /专车|独立车辆|专属车辆/ },
      standard: { en: /(?:standard|regular|routine|normal)(?: [\w-]+){0,3} (?:pick.?up|collection)/i, zh: /(?:常规|普通|标准).{0,6}(?:提货|揽收|取件)/ },
    };
    addGroup(pickup_options, options => ({
      en: "We will " + (options.length > 1 ? "compare " : "check ") + options.map(p => p.kind + " pickup").join(" and ") + (transfer ? " in Nantong" : "") + ".",
      zh: "我们会核对" + (transfer ? "南通" : "") + options.map(p => p.label).join("与") + "的报价。",
    }), (option, draft, lang) => mentions[option.kind][lang].test(draft));
  }
  if (transfer && pol) add("Please confirm the pickup transfer from Nantong to the departure airport.", "请确认南通提货至起飞机场的接驳安排。",
    [/Nantong/i, /(?:inland|domestic|pickup) transfer|ground transport|trucking|feeder/i], [/南通/, /接驳|转运|中转|转送/]);
  const generic = analysis.commodity_clarity?.follow_up;
  if (!cargo_items && generic) add(generic.en, generic.zh, [/product|goods|parts/i, /material/i, /function|use/i], [/品名|商品|零件|货物/, /材质|成分/, /用途|功能/]);
  const questionCoverage: Record<string, [RegExp[], RegExp[]]> = {
    "profile-origin": [[/country of origin|where.*(?:made|produced)/i], [/原产地|原产国|产地/]],
    motor: [[/permanent magnets?/i], [/永磁体|永磁铁/]],
    "remote-power": [[/batter(?:y|ies)/i, /includ|suppl|contain|with|pack/i], [/电池/, /随附|带|附带|包含|内置|规格/]],
    "remote-rf": [[/\bRF\b|radio frequency/i, /infrared|\bIR\b/i], [/射频|无线电|\bRF\b/i, /红外|\bIR\b/i]],
  };
  for (const question of new Map(checks.flatMap(check => check.questions).map(q => [q.id, q])).values()) {
    if (question.id === "profile") {
      const topics = [
        { en: "the alloy certificate", zh: "合金材质证明", patterns: { en: /(?:alloy|material|mill).{0,24}(?:certificate|certification|report)|\bMTC\b/i, zh: /合金.*证明|材质.*证[书明]|材质报告/ } },
        { en: "the cross-section drawing", zh: "截面图", patterns: { en: /cross.section|profile drawing/i, zh: /截面图|断面图/ } },
      ];
      parts.push({ ...question, missing(draft, lang) {
        const missing = topics.filter(topic => !topic.patterns[lang].test(draft));
        if (missing.length === topics.length) return question[lang];
        if (!missing.length) return;
        return lang === "en" ? "For the aluminum profiles, please also provide " + missing[0].en + "."
          : "铝型材请另提供" + missing[0].zh + "。";
      } });
      continue;
    }
    const coverage = questionCoverage[question.id];
    if (coverage) add(question.en, question.zh, ...coverage);
  }
  if (checks.some(check => check.refs.includes("US-11"))) add(
    "Import duties remain subject to review by the importer.", "进口税费待进口方复核。",
    [/dut(?:y|ies)|tax(?:es)?/i, /subject to|pending|confirm|review|verify/i], [/进口税费|关税/, /待|核实|复核|确认/]);
  add("We can check air freight in parallel. Final acceptance is subject to airline review.", "可先并行询空运费，最终收运以航司审核为准。",
    [/acceptance|carriage/i, /airline|carrier/i, /subject to|approval|review|confirm/i], [/收运|承运/, /航司|航空公司|承运人/, /审核|确认|为准/]);
  return parts;
}

export function draftInquiryReply(analysis: InquiryAnalysis, priority?: typeof replyPriorities[number] | null) {
  const brief = airBrief(analysis);
  const followUps: [string, string][] = [];
  const compliance: [string, string][] = [];
  const warningCodes = new Set(analysis.warnings.map(({ code }) => code));
  const transportConflict = warningCodes.has("transport_conflict");
  const destinationConflict = warningCodes.has("destination_conflict");
  const mismatch = packingMismatchQuestion(analysis);
  const packing = !transportConflict && !mismatch && !analysis.weight_reconciliation?.conflict && !warningCodes.has("packing_confirmation")
    ? packingAcknowledgement(analysis) : null;
  const destinationQuestion = destinationConflict
    ? brief?.[0] ?? { en: "Please confirm the destination airport before we quote.", zh: "请确认最终目的机场。" } : null;
  const briefBody = destinationQuestion ? brief?.slice(1) : brief;
  const originOptions = warningCodes.has("origin_options");
  const compareOrigins = originOptions && !analysis.alternate_pols?.length
    && !analysis.warnings.some(w => w.code === "origin_options" && /shipping route/i.test(w.evidence_text ?? ""));
  const dateEvidence = analysis.warnings.find(({ code }) => code === "ambiguous_date")?.evidence_text;
  const reportedDate = dateEvidence?.match(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/)?.[0];
  const period = analysis.cargo_ready_date?.value;
  const reportedPeriod = dateEvidence && period && /^(?:today|tomorrow|(?:early|mid|late|next)[ -]+[a-z]+\.?(?:,? \d{4})?)$/i.test(period) && dateEvidence.includes(period)
    ? period : null;
  const cargo = cargoMentions(analysis.special_cargo?.value ?? "");
  const generalCargo = cargo.some(({ kind, negated }) => kind === "general" && !negated);
  const quoteRequests = analysis.quote_requests?.value ?? [];
  const options = analysis.service_options?.value ?? [];
  const destination = analysis.destination_location?.value;
  const city = destination && /^[\p{L}][\p{L} '-]{1,47}$/u.test(destination) ? destination : null;
  const inland = inlandAlmaty.test(city ?? "");
  const airOrCourier = options.includes("air") && options.includes("courier");
  const parallelModes = !transportConflict && !analysis.transport_mode && options.includes("air") && options.includes("ocean")
    && !analysis.missing_fields.includes("运输方式");
  const air = analysis.transport_mode?.value === "air";
  const reportedBox = analysis.additional_requirements?.value
    .match(/^(?:20|40|45)\s*['’]?\s*(?:HQ|HC|GP|DC|DV|RF|RH|OT|FR)$/i)?.[0];
  const sizePending = analysis.container?.value.unit_type.match(/^(20|40|45)'（GP\/HQ 待确认）$/)?.[1];
  const single = reportedContainerWeight(analysis.gross_weight?.evidence_text ?? "", analysis.container);
  if (single && single.value.amount * (single.value.unit === "lb" ? 0.45359237 : 1) >= 24_000) {
    compliance.push([
      "Please verify the payload limit for the selected container and the verified gross mass (VGM) before booking.",
      "请在订舱前核对所选箱型的载重上限，并确认核实的集装箱总重（VGM）。",
    ]);
  }
  const cutoff = analysis.additional_requirements?.value.match(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+([a-z][a-z0-9-]{0,15})\s+cut[ -]?off$/i);
  if (cutoff) {
    const [, date, name] = cutoff;
    followUps.push([
      `For ${date}, is this the CY cut-off or the ETD, and which carrier or service does “${name}” refer to?`,
      `请确认 ${date} 指进港截关（CY cut-off）还是预计开船（ETD），以及“${name}”指哪家船司或哪条航线？`,
    ]);
  }

  for (const [field, question] of Object.entries(questions)) {
    if (!analysis.missing_fields.includes(field) || (mismatch && (field === "件数" || field === "单件尺寸及单位"))) continue;
    if (field === "运输方式" && transportConflict) {
      const splitSources = analysis.warnings.some(({ code, evidence_text }) => code === "transport_conflict"
        && /packing list|箱单/i.test(evidence_text ?? "") && /courier|快递/i.test(evidence_text ?? ""));
      followUps.push(splitSources ? [
        "Your email requests air freight or courier service, while the packing list mentions sea freight. Which option or options would you like us to quote for this shipment?",
        "邮件询空运或快递，箱单写海运。请确认这票需要我们核查哪些运输方式。",
      ] : [
        "Your inquiry mentions both ocean freight and a flight. Could you confirm which mode we should check and the required departure date?",
        "原文同时提到海运和航班。请确认希望核查的运输方式和计划发运日期。",
      ]);
    } else if (field === "运输方式" && inland) {
      followUps.push([
        `For ${city}, we can check air freight, road freight, or rail. Which options would you like us to compare?`,
        `运往 ${city} 可核查空运、卡航陆运或铁运（中欧班列），请确认希望比较哪些方案。`,
      ]);
    } else if (field === "运输方式" && quoteRequests.includes("vessel")) {
      followUps.push([
        "Could you confirm whether you need air freight or ocean freight? If ocean, please let us know whether this is FCL or LCL.",
        "请确认需要空运还是海运。如需海运，请注明整柜（FCL）或拼箱（LCL）。",
      ]);
    } else if (field === "运输方式" && city && analysis.incoterm?.value === "EXW") {
      followUps.push([`Would you prefer ocean freight or air freight for delivery to ${city}?`, `请确认运往 ${city} 的货物需要海运还是空运。`]);
    } else if ((field === "目的港／机场" && destinationConflict) || (field === "起运港／机场" && brief && !analysis.pol)) {
      continue;
    } else if (field === "起运港／机场" && airOrCourier) {
      followUps.push(["For the air freight option, do you have a preferred departure airport?", "如需空运，请告知是否有指定的起飞机场。"]);
    } else if (field === "起运港／机场" && air) {
      followUps.push(["Which specific departure airport should we quote from (e.g., PVG or SHA if departing Shanghai)?", "请确认具体的起飞机场（如上海请注明浦东 PVG 或虹桥 SHA）。"]);
    } else if (field === "目的港／机场" && warningCodes.has("destination_area")) {
      followUps.push(["Do you have a preferred arrival airport in the New York area, such as JFK, EWR, or LGA?", "请确认纽约地区的具体到达机场，如 JFK、EWR 或 LGA。"]);
    } else if (field === "目的港／机场" && city) {
      const dubaiHint = /^dubai$/i.test(city);
      followUps.push(air ? [
        (airOrCourier ? "For air freight, do" : "Do") + " you have a preferred arrival airport in " + city + (dubaiHint ? " (such as DXB or DWC)?" : "?"),
        (airOrCourier ? "如需空运，" : "") + "请确认 " + city + " 是否有指定的到达机场" + (dubaiHint ? "（如 DXB 或 DWC）。" : "。"),
      ] : [
        "Could you confirm the exact destination listed as “" + city + "” and the port or airport to quote?",
        "请核实“" + city + "”的具体目的地，并注明需要报价的港口或机场。",
      ]);
    } else if (field === "派送地址" && airOrCourier) {
      followUps.push(["If you'd like door delivery by courier, could you share the full delivery address?", "如需快递派送到门，请提供完整的派送地址。"]);
    } else if (field === "提货地址" && analysis.incoterm?.value === "EXW") {
      followUps.push(analysis.pickup_location ? [
        "Could you share the full street address and postcode for EXW pickup in the area indicated?",
        "请补充该揽收地的详细门牌及邮编，以便核算 EXW 提货费用。",
      ] : ["Could you share the full EXW pickup address?", "请提供 EXW 的完整提货地址。"]);
    } else if (field === "件数" && analysis.dimensions) {
      followUps.push([
        "How many packages does the stated size apply to, and what is the total package count?",
        "请确认这组尺寸对应几件，以及整票的总件数。",
      ]);
    } else if (field === "明确的货好日" && warningCodes.has("past_schedule")) {
      followUps.push([
        "Could you send the updated cargo-ready date and your current target departure and arrival dates?",
        "请确认最新货好日以及目前的目标离港和到港日期。",
      ]);
    } else if (field === "明确的货好日" && reportedDate) {
      const [first, second] = reportedDate.split("/").map(Number);
      if (first > 0 && first <= 12 && second > 0 && second <= 12 && first !== second) {
        const monthFirst = monthAndDay.format(Date.UTC(2000, first - 1, second));
        const dayFirst = monthAndDay.format(Date.UTC(2000, second - 1, first));
        followUps.push([
          "For " + reportedDate + ", did you mean " + monthFirst + " or " + dayFirst + "? Please confirm the full cargo-ready date (YYYY-MM-DD).",
          "请确认原文中的 " + reportedDate + " 指 " + first + " 月 " + second + " 日，还是 " + second + " 月 " + first + " 日，并给出完整日期（YYYY-MM-DD）。",
        ]);
        continue;
      }
      followUps.push([
        `Could you confirm the full cargo-ready date for ${reportedDate}, including the year (YYYY-MM-DD)?`,
        `请将原文中的 ${reportedDate} 写成 YYYY-MM-DD，确认月、日及年份。`,
      ]);
    } else if (field === "明确的货好日" && reportedPeriod) {
      followUps.push([
        `Could you confirm the exact cargo-ready date for “${reportedPeriod}”, including the year (YYYY-MM-DD)?`,
        `请将原文中的“${reportedPeriod}”确认到具体日期（YYYY-MM-DD，含年份）。`,
      ]);
    } else if (field === "箱型与箱量" && sizePending) {
      followUps.push([
        `Please confirm whether the ${sizePending}' containers are ${sizePending}'GP or ${sizePending}'HQ.`,
        `请确认所需 ${sizePending} 英尺柜为 ${sizePending}GP 还是 ${sizePending}HQ。`,
      ]);
    } else if (field === "箱型与箱量" && reportedBox) {
      followUps.push(["How many " + reportedBox + " containers are required?", "请确认需要多少个 " + reportedBox + " 柜。"]);
    } else if (field === "无线、锂电池及磁性属性" && generalCargo) {
      continue;
    } else if (field === "无线、锂电池及磁性属性" && cargo.some(({ kind }) => kind === "wireless")) {
      compliance.push(["Does the shipment contain batteries, magnets, or magnetic components?", "请确认货物是否含电池、磁铁或其他磁性部件。"]);
    } else if (field === "ISF 申报责任方" || field === "无线、锂电池及磁性属性") {
      compliance.push(question);
    } else {
      followUps.push(question);
    }
  }

  if (warningCodes.has("packing_confirmation")) {
    followUps.push([
      "Could you verify the package count, total gross weight and total volume for the whole shipment, including the units?",
      "请复核整票货物的包装件数、实测总毛重和总体积，并注明单位。",
    ]);
  }
  const imperialUnits = [
    analysis.gross_weight?.value.unit === "lb" ? ["gross weight in lb", "总毛重以 lb 计"] : null,
    analysis.dimensions?.value.unit === "in" || analysis.dimension_groups?.some(({ value }) => value.unit === "in")
      ? ["package dimensions in inches", "单件尺寸以英寸计"] : null,
    analysis.volume?.value.unit === "cft" ? ["total volume in cubic feet", "总体积以立方英尺计"] : null,
  ].filter((unit) => unit !== null);
  if (imperialUnits.length) {
    followUps.push([
      `Could you confirm the packing list units (${imperialUnits.map(([en]) => en).join(", ")})?`,
      `请核对装箱单上的原始单位（${imperialUnits.map(([, zh]) => zh).join("、")}）。`,
    ]);
  }
  if (warningCodes.has("fcc")) {
    compliance.push(["Could you share the product model and, if applicable, the FCC ID or equipment authorization details?", "请提供产品型号及适用的 FCC ID 或设备授权信息。"]);
  }
  const coveredByItem = (sentence: string, tag: string) => analysis.cargo_items?.some(item =>
    item.transport_tags?.includes(tag) && item.evidence.quote.includes(sentence));
  const battery = cargo.some(({ kind, negated, sentence }) => kind === "battery" && !negated && !coveredByItem(sentence, "remote"));
  const explicitNonDg = cargo.some(({ kind, negated }) => kind === "dg" && negated);
  if (air) {
    if (explicitNonDg && !battery) {
      compliance.push([
        "Since the cargo is stated as non-hazardous, please provide the MSDS or a non-hazardous declaration letter for airline acceptance, and confirm if pickup or destination clearance/delivery is needed.",
        "客户已声明非危险品，订舱前烦请提供 MSDS 或非危保函以便航司审单，并确认是否需上门提货及目的港清关派送。",
      ]);
    }
    if (battery) {
      compliance.push(["Could you confirm the battery type, watt-hours, and how the batteries are packed, and share the UN38.3 test summary if applicable?", "请确认电池类型、瓦时数及装配方式，并提供适用的 UN38.3 测试摘要。"]);
    }
    if (cargo.some(({ kind, negated, sentence }) => kind === "magnetism" && !negated && !coveredByItem(sentence, "motor"))) {
      compliance.push(["Could you confirm the magnetic field strength of the packed cargo and provide a magnetic inspection report if the airline requires one?", "请确认外包装状态下的磁场强度，并提供航司要求的磁检报告（如适用）。"]);
    }
    if (analysis.incoterm?.value === "FOB") {
      followUps.push([
        "The inquiry lists “FOB” for an air shipment—please confirm whether FCA airport applies, who handles pickup and export customs clearance, and whether destination clearance or delivery is needed.",
        "原文空运写为“FOB”，请确认是否按 FCA 机场交接核价、是否需我方提货及出口报关，以及目的港是否需清关派送。",
      ]);
    }
  } else if (!analysis.transport_mode && battery) {
    compliance.push([
      "Once we know the transport mode, we'll check which documents are applicable to these batteries.",
      "运输方式确认后，我们会核对这些电池适用的运输文件。",
    ]);
  }

  if (analysis.incoterm?.value === "EXW" && !analysis.missing_fields.includes("提货地址")) {
    const multiOrigin = /\bEXW\s+[^/\r\n]+\/[^/\r\n]+\s+to\b/i.test(analysis.destination_location?.evidence_text ?? "");
    followUps.push([
      multiOrigin
        ? "Under EXW, please confirm the exact origin handover city (vs. the listed pickup address), loading dock/forklift conditions, export customs responsibility, whether destination delivery is to terminal or door, and whether cargo is loose or palletized."
        : "Under EXW, please confirm loading dock/forklift conditions, export customs clearance responsibility, whether destination delivery is to terminal or door, and whether cargo is loose or palletized.",
      multiOrigin
        ? "EXW 条款下请确认实际揽收城市（原文并列多地与揽收地址请明确）、工厂装卸/叉车条件、出口报关归属、目的地到港／到机场还是门到门派送，以及货物为散箱还是已打托。"
        : "EXW 条款下请确认工厂装卸/叉车条件、出口报关归属、目的地到港／到机场还是门到门派送，以及货物为散箱还是已打托。",
    ]);
  }

  const orderedQuestions = priority === "compliance" && !transportConflict ? [...compliance, ...followUps] : [...followUps, ...compliance];
  if (mismatch) orderedQuestions.unshift([mismatch.en, mismatch.zh]);
  const origin = originOptions || transportConflict ? undefined : analysis.pol?.value;
  const destinations = analysis.pod?.value.join(" / ");
  const route = !destinationConflict && origin && destinations && !brief ? `${origin} → ${destinations}` : "";
  const schedule = brief ? "schedule" : analysis.transport_mode?.value === "air" ? "flight schedule" : analysis.transport_mode?.value === "ocean" ? "sailing schedule" : "schedule";
  const scheduleZh = brief ? "班期" : analysis.transport_mode?.value === "air" ? "航班" : analysis.transport_mode?.value === "ocean" ? "船期" : "运输班期";
  const requests: [string, string][] = [];
  if (quoteRequests.includes("direct_flight") && !analysis.routing_options?.some(option => option.value === "direct")) requests.push([
    "We'll prioritize checking nonstop flights, available space and rates, and compare a connecting option.",
    "将优先为您核查直飞航班与舱位及运价，并提供中转备选对比。",
  ]);
  if (generalCargo) {
    requests.push([
      "We'll provisionally review this as general cargo as declared. Could you confirm whether the goods contain batteries, magnetic parts or wireless functions?",
      "暂按客户声明的普货／非危险品核查。请确认货物是否含电池、磁性部件或无线功能。",
    ]);
  }
  if (cutoff) requests.push([
    "We'll check space and the applicable cut-off with the carrier once we have those details.",
    "确认对应航线和日期口径后，我们会向承运人核查舱位与截关时间。",
  ]);
  if (parallelModes) requests.push([
    "We'll check the requested service options separately.", "我们会分别核查您询问的运输方案。",
  ]);
  const shipmentRequests = [
    quoteRequests.includes("transit_time") ? ["estimated transit time", "预计运输时效"] : null,
    quoteRequests.includes("routing") ? ["routing", "运输路线"] : null,
    quoteRequests.includes("vessel") ? ["vessel details where applicable", "适用的船舶信息"] : null,
  ].filter((item) => item !== null);
  if (shipmentRequests.length === 1 && quoteRequests.includes("routing")) requests.push([
    "Once the shipping details are clear, we'll check the routing and transit options for you.",
    "确认运输信息后，我们会为您核实具体路线与班期方案。",
  ]);
  else if (shipmentRequests.length) requests.push([
    "Once the shipping details are clear, we'll check the following for you: " + shipmentRequests.map(([en]) => en).join(", ") + ".",
    "确认运输信息后，我们会为您核实" + shipmentRequests.map(([, zh]) => zh).join("、") + "。",
  ]);
  if (quoteRequests.includes("rate_match")) requests.push([
    "We'll check whether we can match the rate once we verify the service and charges.",
    "核对服务和费用范围后，我们会确认能否匹配您提到的报价。",
  ]);
  if (quoteRequests.includes("space")) {
    const eventDeadline = /\b(?:space|booking)[ \t]+(?:before|by)\b[^\r\n.!?;]{0,80}\bevent\b/i.test(analysis.quote_requests?.evidence_text ?? "");
    requests.push(eventDeadline ? [
      "We'll check whether space is available before your event and update you after the carrier responds.",
      "我们会核查能否在您的活动前落实舱位，并在承运人回复后告知您。",
    ] : [
      "We'll check whether space is available by your requested date and update you after the carrier responds.",
      "我们会核查能否在您要求的日期前落实舱位，并在承运人回复后告知您。",
    ]);
  }

  const followUp = brief ? undefined : analysis.commodity_clarity?.follow_up;
  return {
    en: [
      "Hello,",
      route ? `Thank you for your freight inquiry for ${route}.` : "Thank you for your freight inquiry.",
      destinationQuestion?.en,
      ...(briefBody?.map(part => part.en) ?? []),
      compareOrigins ? "We'll check the requested origin airports separately." : null,
      ...requests.map(([en]) => en),
      packing?.en,
      orderedQuestions.length ? "Could you please confirm the following details so we can prepare a quotation?\n"
        + orderedQuestions.map(([question]) => `- ${question}`).join("\n") : "We'll review the shipment details and follow up with available options.",
      followUp?.en,
      `Any rate, ${schedule}, and space are subject to confirmation.`,
      "Best regards,",
    ].filter(Boolean).join("\n\n"),
    zh: [
      "您好，",
      route ? airRoute(analysis)?.zh ?? `感谢您就 ${route} 发来的运输询盘。` : "感谢您发来的运输询盘。",
      destinationQuestion?.zh,
      ...(briefBody?.map(part => part.zh) ?? []),
      compareOrigins ? "我们会按您提供的起运机场分别核价。" : null,
      ...requests.map(([, zh]) => zh),
      packing?.zh,
      orderedQuestions.length ? "为便于准备报价，烦请确认以下信息。\n"
        + orderedQuestions.map(([, question]) => `- ${question}`).join("\n") : "我们会核对货运资料，确认可选方案后再与您联系。",
      followUp?.zh,
      `价格、${scheduleZh}和舱位均以进一步确认为准。`,
      "顺祝商祺！",
    ].filter(Boolean).join("\n\n"),
  };
}
