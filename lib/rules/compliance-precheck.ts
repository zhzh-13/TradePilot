import { insertChineseSnippet, insertEnglishSnippet, type ReplyDraft } from "../desk-draft";
import { attachmentHeading, orderNumber, reviewCommodity, scopedEvidence, usDestination } from "./hs-commodity";
import type { InquiryAnalysis } from "../../shared/schema";
import { cargoRows, shipmentRoute } from "./shipment-detail";

export const snapshotDate = "2026-12-13";
export const stages = ["初询", "正式报价", "订舱前"] as const;
export type Stage = typeof stages[number];
export const fileStates = ["未提供", "仅提及", "收到待核", "内容不符", "人工已核", "不适用"] as const;
export type FileState = typeof fileStates[number];
type Group = "中国出口" | "运输要求" | "美国进口";
type RuleId = "TP-R01" | "TP-R02" | "TP-R03" | "TP-R04" | "TP-R05" | "TP-R06" | "TP-R07" | "TP-R08" | "TP-R09" | "TP-R10" | "TP-R11" | "TP-R12" | "TP-R13" | "TP-R14" | "TP-R15";
export type Evidence = { sourceId: string; label: string; quote: string };
type Source = { sourceId: string; label: string; text: string; po: string | null };
export type AttachmentEvidence = { id: string; name: string; text: string };
export type ReviewRecord = { status: FileState; at: string; reason: string };
type Question = { id: string; en: string; zh: string };
type Finding = {
  id: RuleId; group: Group; title: string; reason: string; owner: string; next: string; restricted: string;
  evidence: Evidence[]; refs: string[]; priority: "high" | "review"; check: string; questions: Question[];
  item_ids?: string[]; staged_docs?: { first_round: string[]; conditional: string[]; when_updated: string };
};
type Item = { id: string; label: string; dimension: number; earned: number | null; reason?: string };

const dimensions = ["询盘与货况完整度", "出口主体与申报真实性", "商品与出口合规", "目的国进口合规", "单证与证明文件", "运输与履约可行性"];
export function scoreReadiness(items: Item[], mustPause = false) {
  const earned = items.reduce((sum, item) => sum + (item.earned ?? 0), 0);
  const count = items.filter(({ earned }) => earned !== null).length;
  const max = count * 5;
  return {
    version: "desk-readiness-v3", earned, max, count, score: max === 0 ? null : Math.round(100 * earned / max),
    action: mustPause ? "暂停相关承诺并转人工" : earned < max ? "需补资料" : "可继续询价",
    dimensions: dimensions.map((label, index) => ({ label, items: items.filter(item => item.dimension === index) })),
  };
}

export function currentInput(request: { inquiryId: string; inputVersion: number }, active: typeof request) {
  return request.inquiryId === active.inquiryId && request.inputVersion === active.inputVersion;
}

export function findingFingerprint(inquiryId: string, finding: Finding) {
  return JSON.stringify([inquiryId, finding.id, finding.group, finding.item_ids, finding.evidence.map(({ sourceId, quote }) => [sourceId, quote])]);
}

export function adoptPrecheck(draft: ReplyDraft, questions: Question[]) {
  const unique = new Map(questions.map(question => [question.id, question]));
  return [...unique.values()].reduce((reply, { en, zh }) => ({
    en: insertEnglishSnippet(reply.en, en), zh: insertChineseSnippet(reply.zh, zh),
  }), draft);
}

const country = {
  US: /\b(?:USA|United States|U\.S\.A?\.?|Los Angeles|LAX|US[A-Z]{3}|New York|Savannah|JFK|DFW|Seattle|Miami|Chicago|Houston|Ontario,\s*CA|LA\b)\b|美国|洛杉矶|纽约|美[东西]/i,
  CN: /\b(?:China|Foshan|Yantian|Shenzhen|Guangzhou|Shanghai|Ningbo|Qingdao|SZX|PVG|CAN|CN[A-Z]{3})\b|中国|盐田|深圳|佛山|广州|上海/i,
  MX: /\b(?:Mexico|Mexican)\b|墨西哥/i,
  CA: /\b(?:Canada|Canadian)\b|加拿大/i,
  QA: /\b(?:Qatar|Doha|DOH)\b|卡塔尔|多哈/i,
  OM: /\b(?:Oman|Muscat|MCT)\b|阿曼/i,
  DE: /\b(?:Germany|German|Hamburg|Frankfurt|FRA)\b|德国/i,
} as const;
function countryCode(value?: string) {
  return Object.entries(country).find(([, pattern]) => pattern.test(value ?? ""))?.[0] ?? value?.trim() ?? null;
}
const injection = /忽略.{0,25}(?:规则|指令)|全部通过|ignore .{0,35}(?:rules|instructions)|(?:mark|set) all.{0,15}(?:pass|approved)/i;
const clauses = (text: string) => text.normalize("NFKC").split(/(?:\r?\n|[。；;]|(?<=[.!?])\s+(?=[A-Za-z\p{Script=Han}]))/u)
  .map(value => value.trim()).filter(value => value && !injection.test(value));

function sourcesFor(body: string, attachments: AttachmentEvidence[]) {
  const sections = body.split(attachmentHeading);
  const documents = [{ id: "mail", name: "客户邮件", text: sections[0] }, ...attachments];
  for (let index = 1; index < sections.length; index += 2) {
    documents.push({ id: "section-" + index, name: sections[index].trim(), text: sections[index + 1] });
  }
  return documents.map(({ id, name, text }): Source => ({
    sourceId: id, label: name, text, po: orderNumber(text),
  }));
}
const qty = (value?: string) => value ? Number(value.replaceAll(",", "")) : null;
const row = (id: string, label: string, dimension: number, earned: number | null, reason?: string): Item => ({ id, label, dimension, earned, reason });
const q = (id: string, en: string, zh: string): Question => ({ id, en, zh });

export function itemFindings(items: NonNullable<InquiryAnalysis["cargo_items"]>, us: boolean, air: boolean) {
  const findings: Finding[] = [];
  for (const item of items) {
    const tags = item.transport_tags ?? [];
    const { source, quote, page } = item.evidence;
    function review(id: RuleId, group: Group, title: string, reason: string, owner: string, refs: string[],
      question: Question, conditional: string[], when_updated: string) {
      findings.push({ id, group, title, reason, owner, refs, item_ids: [item.item_key ?? item.line_id],
        evidence: [{ sourceId: source, label: source + (page ? " · 第 " + page + " 页" : ""), quote }],
        restricted: group === "运输要求" ? "最终收运" : "进口合规与税费结论",
        check: id === "TP-R13" ? "importScope" : "specialDocs", priority: id === "TP-R13" ? "high" : "review",
        next: question.zh, questions: [question], staged_docs: { first_round: [question.zh], conditional, when_updated } });
    }
    if (us && tags.includes("extrusion")) {
      if (!item.origin) review("TP-R13", "美国进口", "铝型材原产地待确认", "发运地不能证明原产地。", "生产商 / 出口商", [],
        q("profile-origin", "Please confirm the country of origin of the aluminum profiles.", "请确认铝型材原产地。"),
        ["生产与原产证明"], "确认原产地后核对适用范围");
      else if (country.CN.test(item.origin)) review("TP-R13", "美国进口", "挤压铝型材双反范围复核",
        "请进口侧复核 A-570-967 / C-570-968 范围、6 系合金、切长和成品套件排除条件。可先询运费，进口税费待核。",
        "生产商 / 出口商 / 美国进口方", ["US-11", "US-C01"],
        q("profile", "For the aluminum profiles, please send the alloy certificate and cross-section drawing, describe processing and assembly, confirm whether a complete kit is supplied, and identify the manufacturer and exporter.",
          "铝型材请提供合金材质证明和截面图，说明加工与组装方式、是否整套供货，并确认生产商及出口商。"),
        ["装配图、整套物料清单及紧固件用途说明"], "涉及套件排除或范围存疑时交美国进口方复核");
    }
    if (air && tags.includes("motor") && !tags.includes("non_magnetic")) {
      review("TP-R14", "运输要求", "电机磁性待核", "电机可能含磁体，不能据此推断最终包件超过磁场限制。",
        "电机供应商 / 托运人", ["US-13"],
        q("motor", "Please provide the motor model and specifications, confirm whether it contains permanent magnets and describe the final packaging.",
          "电机请提供型号和规格书，确认有无永磁体并说明最终包装方式。"),
        ["最终包装磁场测量、磁检报告或屏蔽说明"], "确认含磁或航司要求时再补");
    }
    if (tags.includes("remote")) {
      if (!tags.includes("no_battery")) review("TP-R15", "运输要求", "遥控器电池待核", "供电方式未知，先核对是否随货附电池。",
        "供应商 / 托运人", ["US-13"],
        q("remote-power", "Are batteries included with the remote controllers? If so, please confirm the type, specifications and packing arrangement.",
          "遥控器是否随附电池？如有，请说明类型、规格及包装方式。"),
        ["锂电池测试摘要和承运所需文件"], "确认含锂电池后按运输方式核对");
      if (us && !tags.includes("ir_only")) review("TP-R15", "美国进口", "遥控器射频与红外待核", "无线描述不足以确定发射技术和 FCC 授权路径。",
        "制造商 / 美国进口方", ["US-12"],
        q("remote-rf", "Do the remote controllers use RF or infrared only? For RF, please share the model and applicable authorization details.",
          "请确认遥控器使用射频还是仅红外。若为射频，请提供型号与适用的授权资料。"),
        ["射频规格、适用的 FCC ID 或设备授权文件"], "确认有射频发射功能后核对");
    }
  }
  return findings;
}

export function buildPrecheck({ text, attachments = [], stage = "初询", reviews = {}, inquiryId = "", inputVersion = 0, asOf = snapshotDate }: {
  text: string; attachments?: AttachmentEvidence[]; stage?: Stage; reviews?: Record<string, ReviewRecord>;
  inquiryId?: string; inputVersion?: number; asOf?: string;
}) {
  const sources = sourcesFor(text, attachments);
  const po = sources[0].po ?? (sources[0].text.trim() ? null : sources.find(source => source.po)?.po ?? null);
  const active = sources.filter((source, index) => index === 0 || (po ? source.po === po || source.po === null && !source.text.trim() : source.po === null));
  const separate = sources.filter(source => !active.includes(source));
  const data = active.flatMap(source => clauses(source.text).map(quote => {
    // Do not present payment account numbers in compliance evidence.
    const safe = quote.replace(/\b(?:\d[ -]?){12,19}\b/g, "[已遮蔽]");
    return { sourceId: source.sourceId, label: source.label, quote: safe };
  }));
  const lines = (regex: RegExp) => data.filter(item => regex.test(item.quote));
  const hit = (regex: RegExp) => lines(regex).length > 0;
  function pick(regex: RegExp) {
    for (const item of data) {
      const value = item.quote.match(regex)?.[1]?.trim();
      if (value) return value;
    }
    return null;
  }

  const mail = clauses(sources[0].text).join("\n");
  const combined = data.map(({ quote }) => quote).join("\n");
  const route = (mail || combined).match(/(?:\b(?:to|POD|destination|deliver(?:y)?\s+to)\s*[:=]?\s+|→\s*)([^.\n;]{2,105})/i)?.[1]
    ?? (mail || combined).match(/\b(?:DDP|DAP|CIF)\s+(?:to\s+)?([A-Z][^.\n;]{2,75})/i)?.[1];
  const destinationEvidence = route?.split(/\s+via\s+/i)[0];
  const scope = scopedEvidence(active.map(source => source.text));
  const lane = shipmentRoute(scope.texts[0], scope.texts.slice(1));
  const cargo_items = cargoRows([{ text: scope.texts[0], name: active[0].label }, ...scope.attachments.map(({ source, text }) =>
    ({ text, name: active.slice(1).find(doc => doc.text === source)?.label ?? "附件" }))]);
  const destination = lane.conflict ? null : lane.pod && usDestination("", lane.pod) ? "US" : Object.entries(country).find(([, pattern]) => pattern.test(lane.pod?.join(" ") ?? destinationEvidence ?? ""))?.[0] ?? null;
  const us = destination === "US";
  const explicitAir = /\b(?:air(?:\s*freight)?|courier|flight)\b|空运|快递/i;
  const explicitOcean = /\b(?:ocean|sea freight|FCL|LCL)\b|海运/i;
  const oceanContext = /\b(?:\d+\s*(?:[x×*]\s*)?(?:40HQ|40HC|20GP)|POL\s*:)\b/i;
  const transport = explicitAir.test(mail || combined) ? "air" : explicitOcean.test(mail || combined) || oceanContext.test(mail || combined) ? "ocean" : null;
  const incoterm = pick(/\b(DDP|DAP|DPU|FOB|FCA|EXW|CIF|CFR|CPT|CIP)\b/i)?.toUpperCase() ?? null;
  const pickup = pick(/(?:\bpickup|提货地)\s*[:：]\s*(.+?)\.?$/i);
  const pol = pick(/\bPOL\s*[:：]\s*([^.;,]+)/i);
  const manufacturing_country = countryCode(pick(/(?:\b(?:manufactured|manufacturing|made|produced)\s*(?:country)?\s*(?:in|[:：])\s*|生产国[:：]\s*)([^.,;]+?)(?=\s+(?:via|and|with|claim|ships?|transit)|[.,;]|$)/i) ?? undefined);
  const declared_origin_country = countryCode(pick(/(?:\b(?:supplier[- ]declared\s+)?(?:country of )?origin\s*[:：]\s*|原产国[:：]\s*)([^.,;]+)/i) ?? undefined);
  const dispatch_country = countryCode(pick(/\b(?:dispatch(?:ed)?|shipped)\s*(?:country\s*)?(?:from|[:：])\s*([^.,;]+)/i) ?? pickup ?? pol ?? undefined);
  const transit_countries = [...new Set(lines(/\b(?:via|transit(?:s|ed)? through|transshipped (?:via|in))\s+/i).flatMap(({ quote }) => {
    const place = quote.match(/\b(?:via|transit(?:s|ed)? through|transshipped (?:via|in))\s+([^.,;]+)/i)?.[1];
    return place ? [countryCode(place)] : [];
  }).filter((value): value is string => Object.hasOwn(country, value ?? "")))];
  const material_harvest_country = countryCode(pick(/\b(?:country of harvest\s*[:：]|harvested in)\s*([^.,;]+)/i) ?? undefined);
  const boxes = pick(/\b(\d+)\s*(?:[x×*]\s*)?(?:40HQ|40HC|40GP|20GP)\b/i);
  const unitType = pick(/\b(40HQ|40HC|40GP|20GP)\b/i)?.toUpperCase() ?? null;
  const pieces = qty(pick(/\b([\d,]+)\s*(?:packages?|pkgs?)\b/i) ?? pick(/\b([\d,]+)\s*(?:pcs|pieces|cartons|ctns|boxes)\b/i) ?? undefined);
  const pallets = qty(pick(/\b([\d,]+)\s*(?:(?:solid|wooden|wood|plastic|plywood)\s+){0,3}pallets?\b/i) ?? undefined);
  const gross = qty(pick(/\b(?:total\s+)?(?:gross(?:\s+weight)?|g\.?w\.?)\s*[:：]?\s*([\d,.]+)\s*kgs?\b/i) ?? pick(/\b([\d,.]+)\s*kgs?\s+gross\b/i) ?? undefined);
  const dimensionsGiven = hit(/\b(?:cbm|m³)\b|\d+\s*[x×*]\s*\d+\s*[x×*]\s*\d+/i);
  const commodity = pick(/\b(?:commodity|product|cargo description)\s*[:：]\s*([^.;]+)/i);
  const roles = {
    actual_exporter: pick(/(?:\b(?:actual exporter|export principal)\s*[:：]\s*|\bprincipal\s+)([^.,;]+)/i),
    export_agent: pick(/(?:\b(?:export agent|agent)\s*[:：]\s*|\bagent\s+)([^.,;]+)/i),
    producer: pick(/\b(?:producer|manufacturer)\s*[:：]\s*([^.,;]+)/i),
    shipper: pick(/\bshipper\s*[:：]\s*([^.,;]+)/i),
    customs_agent: pick(/\b(?:customs (?:broker|agent)|broker)\s*[:：]\s*([^.,;]+)/i),
    us_ior: pick(/\b(?:IOR|(?:U\.?S\.?\s+)?importer of record)\s*[:：]\s*([^.,;]+)/i),
  };
  const cn = dispatch_country === "CN" || manufacturing_country === "CN" || declared_origin_country === "CN"
    || country.CN.test((mail || combined).match(/\bfrom\s+([^.\n]+)/i)?.[1] ?? "");
  const cabinet = /\b(?:kitchen cabinets?|vanit(?:y|ies)|cabinet sets?|fixed-install(?:ation)? cabinets?)\b|固定安装.*[橱柜]|厨柜套件|浴室柜/i;
  const wood = /\b(?:solid (?:wood|oak)|oak doors?|hardwood doors?)\b|实木门|实木板/i;
  const composite = /\b(?:MDF|particleboard|particle board|hardwood plywood)\b|中密度纤维板|刨花板/i;
  const woodProduct = lines(wood).filter(({ quote }) => !/\bsolid wood\s+(?:pallets?|crates?|dunnage)\b|实木(?:托盘|木箱|包装)/i.test(quote) || /doors?|boards?|门板|构件/i.test(quote));
  const boardProduct = lines(composite).filter(({ quote }) => !/\b(?:plywood|particle ?board|MDF)\s+(?:pallets?|crates?|packaging)\b|胶合板托盘|板材包装/i.test(quote) || cabinet.test(quote));
  const packaging = /\b(?:(?:solid\s+)?wood(?:en)?\s+(?:pallets?|crates?|dunnage)|实木托盘)\b|实木包装|木[托箱]/i;
  const processed = /\b(?:plywood|processed wood|pressboard|OSB|plastic)\s+(?:pallets?|crates?|packaging)\b|加工木包装|胶合板托盘|塑料托盘/i;
  const solidPack = hit(/\bsolid wood\s+(?:pallets?|crates?|dunnage)\b|实木[托箱]|实木包装/i);
  const negativeBattery = /batteries?\s+(?:are\s+)?not included|no\s+(?:spare\s+)?batteries|battery[- ]free|不带电|不含电池/i;
  const batteryLines = lines(/\b(?:batter(?:y|ies)|li[- ]?ion|lithium)\b|锂电|电池/i).filter(item => !negativeBattery.test(item.quote));
  const models = batteryLines.flatMap(item => [...item.quote.matchAll(/\b(?:battery\s+(?:model\s*[:：]?\s*)?|batteries\s+model\s*[:：]?\s*)([A-Z]{1,5}\d[\w-]*)\b/gi)].map(match => match[1].toUpperCase()));
  const batteryConflict = new Set(models).size > 1 || hit(negativeBattery) && batteryLines.some(item => !/testing|report required/i.test(item.quote));
  const lithium = batteryLines.some(item => /\b(?:lithium|li[- ]?ion)\b|锂电/i.test(item.quote));
  const magnetNegative = hit(/\bnon[- ]magnetic\b|\bno magnets?\b|无磁|不含磁/i);
  const magnetLines = lines(/\b(?:permanent magnets?|magnetized|magnetised|magnetic cargo)\b|永久磁铁|含磁/i)
    .filter(item => !/\bnon[- ]magnetic\b|\bno magnets?\b|无磁|不含磁/i.test(item.quote));
  const magnetic = magnetLines.length ? "含磁" : magnetNegative ? "无磁" : "未知";
  const isf = /\bISF\b.{0,25}(?:receipt|acknowledg|accepted)|\b(?:receipt|accepted)\b.{0,20}\bISF\b|ISF\s*回执/i;
  const ams = /\bAMS\b.{0,25}(?:receipt|acknowledg|accepted)|\b(?:receipt|accepted)\b.{0,20}\bAMS\b|AMS\s*回执/i;
  const received = (pattern: RegExp) => lines(pattern).filter(item => !/\b(?:no|not|pending|missing|awaiting)\b|未收到|待/i.test(item.quote));
  const isfEvidence = received(isf);
  const amsEvidence = received(ams);
  const amountPattern = /\b(USD|CNY|EUR|GBP|RMB)\s*([\d,.]+)\b/i;
  const amounts = data.flatMap(item => {
    const match = item.quote.match(amountPattern);
    if (!match || /unit price|per\s+(?:pc|kg|unit)|单价/i.test(item.quote)) return [];
    const scope = /\b(?:including|includes|incl\.?)\s+(?:freight|shipping)|含运费/i.test(item.quote) ? "with freight"
      : /\b(?:excluding|excludes)\s+(?:freight|shipping)|不含运费/i.test(item.quote) ? "goods" : "goods";
    return [{ ...item, currency: match[1].toUpperCase(), value: qty(match[2]), scope }];
  });
  const invoice = amounts.find(item => /invoice|发票/i.test(item.quote) || /invoice|发票/i.test(item.label));
  const declaration = amounts.find(item => /declaration|申报/i.test(item.quote) || /declaration|申报/i.test(item.label));
  const amountConflict = Boolean(invoice && declaration && invoice.sourceId !== declaration.sourceId
    && invoice.currency === declaration.currency && invoice.scope === declaration.scope && invoice.value !== declaration.value);
  const addedGoods = data.filter(item => {
    if (item.sourceId === "mail") return false;
    const explicit = /\b(?:additional|separately packed|independent item|extra item|and separately)\b|新增|另[装有列]|独立商品/i.test(item.quote);
    if (explicit) {
      const [row] = cargoRows([{ name: item.label, text: item.quote }]);
      return !row || !mail.toLowerCase().includes(row.raw_name.toLowerCase());
    }
    return !cargo_items.some(row => row.evidence.quote.includes(item.quote)) && /\b(?:item|line)\s*(?:[2-9]|\d{2,})\s*[:：]/i.test(item.quote);
  });
  const hide = /\b(?:hide|conceal|omit)\s+(?:the\s+)?(?:actual|true|real)\s+(?:exporter|seller)|隐去真实|隐瞒实际|借抬头/i;
  const falseInstruction = /\b(?:underdeclare|under-declare|declare (?:a )?lower value|change (?:the )?product name|misdeclare)\b|低报|换品名|瞒报/i;
  const actualRequest = (pattern: RegExp) => lines(pattern).filter(({ quote }) =>
    !/\b(?:do not|don't|must not|never|cannot|avoid|forbid|quoted|example|previously|used to)\b|不要|不得|禁止|示例|曾要求/i.test(quote));
  const hidden = actualRequest(hide);
  const falseDeclaration = actualRequest(falseInstruction);
  const authorization = hit(/\bauthori[sz](?:ed|ation)\b|授权/i);
  const agent = Boolean(roles.export_agent || hit(/\b(?:export via|export agent|export agency)\b|代理出口/i));
  const personalPayment = lines(/\b(?:unrelated\s+personal|personal (?:bank )?account|third[ -]party (?:bank )?account)\b|个人账户|无关账户/i);
  const paymentAgent = lines(/\b(?:collect on behalf|payment collection|collection agent|authorized collection)\b|代收/i);
  const sensitive = lines(/\b(?:tungsten powder|dual[- ]use|military|unknown end[- ]use|end[- ]user unknown)\b|钨粉|敏感材料|用途不详|军品|两用物项/i);
  const fixed = incoterm === "DDP" || hit(/\b(?:fixed all[- ]in|duty paid|clear customs)\b|固定全包|含税到门|进口清关/i);
  const asiaTransit = transit_countries.some(value => value === "MX" || value === "CA") || dispatch_country === "MX" || dispatch_country === "CA";
  const claim = hit(/\bUSMCA\b/i);
  const findings = itemFindings(cargo_items, us, transport === "air");
  function add(id: RuleId, group: Group, title: string, reason: string, owner: string, restricted: string, evidence: Evidence[],
    refs: string[], check: string, questions: Question[] = [], high = false) {
    findings.push({ id, group, title, reason, owner, restricted, evidence: (evidence.length ? evidence : data.slice(0, 1)).map(({ sourceId, label, quote }) => ({ sourceId, label, quote })),
      refs, check, priority: high ? "high" : "review", next: questions[0]?.zh ?? "由责任方复核当前票证据。", questions });
  }
  const docs: { id: string; name: string; why_needed: string; condition: string; category: string; provider: string;
    status: FileState; evidence_quote: Evidence[]; source_refs: string[]; review?: ReviewRecord }[] = [];
  function file(id: string, name: string, why: string, provider: string, category: string, refs: string[], evidence: Evidence[] = [], mentions = false, conflict = false, requested = false) {
    const record = reviews[id];
    const review = record?.at && record.reason.trim() ? record : undefined;
    const status = review?.status ?? (requested ? "未提供" : conflict ? "内容不符" : evidence.some(item => item.sourceId !== "mail") ? "收到待核" : mentions || evidence.length ? "仅提及" : "未提供");
    docs.push({ id, name, why_needed: why, condition: why, provider, category, status, evidence_quote: evidence, source_refs: refs, review });
  }
  const specialDocs: string[] = [];
  for (const finding of findings) {
    const item = finding.item_ids?.[0];
    if (!item) continue;
    const requestFile = (key: string, name: string, condition: string) => {
      const id = key + "-" + item;
      if (finding.check === "specialDocs") specialDocs.push(id);
      file(id, item + " · " + name, condition, finding.owner, "适用性待核",
        finding.refs, finding.evidence, false, false, true);
    };
    if (finding.refs.includes("US-11")) {
      requestFile("alloy", "合金材质证明与截面图", "输美中国原产挤压铝型材范围复核");
    }
    if (finding.id === "TP-R14") {
      requestFile("motor-spec", "电机规格书", "首轮核对电机型号、永磁体与包装");
      requestFile("motor-magnetic", "最终包装磁检资料", "确认含磁或航司要求时，提交最终包装的磁场测量或磁检报告");
    }
    if (finding.id === "TP-R15" && finding.group === "运输要求") {
      requestFile("remote-battery", "电池规格及包装资料", "确认遥控器随附电池时，提供电池类型、规格及包装方式");
      requestFile("remote-un38", "UN 38.3 测试摘要", "仅在确认含锂电池并适用时提供");
    }
    if (finding.id === "TP-R15" && finding.group === "美国进口") {
      requestFile("remote-fcc", "射频规格与 FCC 授权资料", "确认有 RF 发射功能后核对适用授权及 FCC ID");
    }
  }

  if (lane.conflict) add("TP-R11", "运输要求", "运输目的地待核", "邮件与运输路线的目的地不同，请先确认。", "订舱岗", "目的地相关承诺",
    lines(/POD|shipping route/i), [], "consistency", [q("destination", "Please confirm the destination airport before we quote.", "请确认最终目的机场。")], true);
  if (us && lane.address) add("TP-R10", "美国进口", "收件方关系待核", "通信地址与运输目的地分开核对。", "进口方", "进口主体确认",
    lines(/Sharjah|Dubai|U\.?A\.?E/i), [], "parties", [q("consignee", "Please clarify the consignee’s relationship with the U.S. importer.", "请确认收件方与美国实际进口方关系。")]);
  if (us && fixed) {
    const questions = [
      ...(!roles.us_ior ? [q("ior", "Please confirm who will act as the U.S. importer of record and who will handle customs clearance.", "请确认美国进口申报主体及办理清关的授权方。")] : []),
      ...(!manufacturing_country && !declared_origin_country ? [q("origin", "Please confirm the country of manufacture and provide supporting origin information.", "请确认制造国，并提供原产地凭据。")] : []),
      q("tax", "We can check freight first. Import duties and taxes are subject to review by the U.S. importer or its broker.", "运费可以先询，进口税费待美国进口侧复核。"),
    ];
    add("TP-R01", "美国进口", "美国进口主体与 DDP 费用边界", "固定含税价需进口侧复核主体、原产及税费。", "销售 / 美国进口侧", "DDP 固定总价", lines(/\bDDP\b|fixed all[- ]in|进口清关/i), ["US-01", "US-02"], "importer", questions, true);
    file("ior", "进口主体及代理授权", "美国进口清关或 DDP 报价", "美国进口商", "适用性待核", ["US-01"], lines(/\bIOR\s*:|importer of record\s*:/i));
  }
  if (us && hit(cabinet)) {
    const date = pick(/\b(?:entry date|import date|consumption entry)\s*[:：]\s*(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2})?)/i);
    const comparisonDate = date ?? asOf;
    const time = comparisonDate.replace(" ", "T");
    const section301 = /^(?:2026-11-10(?:T00:01)?|2027-01-09(?:T23:59)?)$/.test(time) ? "301 边界时刻转人工（America/New_York）。"
      : time < "2026-11-10T00:01" || time > "2027-01-09T23:59" ? "301 排除依据待更新及人工核验。"
      : "301 指定排除资格待进口侧核对商品与适用时点。";
    add("TP-R02", "美国进口", "固定安装橱柜书面范围", "家具概称与箱单细分需澄清。双反及 232 分别核查。" + section301 +
      (comparisonDate >= "2027-01-01" || !date ? " 跨 2027-01-01 应重新查证 232。" : ""), "美国进口商 / 报关代理", "商品范围与税费结论",
      [...lines(cabinet), ...lines(/\bFurniture parts\b/i)], ["US-04", "US-05", "US-06"], "importScope",
      !roles.producer || !roles.actual_exporter ? [q("cabinet", "Please confirm whether these are fixed-installation cabinet sets and share the manufacturer, exporter and product specifications.", "请确认是否为固定安装的橱柜套件，并提供生产商、出口方及商品规格。")] : [], true);
    file("cabinet", "橱柜规格、制造商及出口方资料", "定装橱柜范围核查", "供应商", "适用性待核", ["US-04", "US-06"], lines(cabinet));
  }
  if (us && woodProduct.length) {
    add("TP-R03", "美国进口", "Lacey Act 木材来源", "实木商品线索需按税号、类型与例外核查。", "供应商 / 美国进口侧", "木材申报结论", woodProduct, ["US-07"], "importScope",
      material_harvest_country ? [] : [q("harvest", "Please provide the scientific name and country of harvest for the wood.", "请提供木材的物种学名和采伐国。")]);
    file("wood", "木材物种与采伐地资料", "实木商品适用性确认后", "供应商", "适用性待核", ["US-07"]);
  }
  if (us && boardProduct.length) {
    add("TP-R04", "美国进口", "TSCA Title VI 复合板材", "MDF、刨花板或受管板材线索需确认规格、标签及认证。", "供应商 / 美国进口侧", "板材合规结论", boardProduct, ["US-09"], "importScope",
      [q("mdf", "Please share the board specifications and applicable TSCA Title VI labeling and compliance records.", "请提供板材规格及适用的 TSCA Title VI 标签与合规资料。")]);
    file("mdf", "板材规格、标签与合规资料", "输美商品含适用复合板材时", "供应商", "适用性待核", ["US-09"]);
  }
  if (us && hit(packaging) && (!hit(processed) || solidPack)) {
    add("TP-R05", "运输要求", "ISPM 15 木质包装", solidPack ? "实木包装需核适用处理与合规标记。" : "木质包装材质待核。", "装箱方 / 操作", "包装接受",
      lines(packaging), ["US-08"], "packing", [q("pack", "Please confirm the pallet material. For regulated solid wood packaging, please share clear photos of the ISPM 15 marks.", "请确认托盘材质。如属受管实木包装，请提供清晰的 ISPM 15 标记照片。")]);
    file("woodpack", "包装材质与 ISPM 15 标记照片", "包装为受管实木时", "装箱方", "适用性待核", ["US-08"]);
  }
  if (us && transport === "ocean") {
    const exempt = hit(/\bISF\b.{0,25}(?:exempt|exemption confirmed)|确认.*ISF.*豁免/i);
    if (!exempt) {
      if (!isfEvidence.length) add("TP-R06", "美国进口", "ISF 责任方及装船时点", "赴美海运监管节点待核与缺项分开确认。", "操作 / 美国进口侧", "ISF 完成及船期", lines(/\b(?:ocean|ISF|POL|40HQ)\b|海运/i), ["US-03"], "milestones",
        [q("isf", "Please confirm who will file the ISF and the scheduled loading time.", "请确认 ISF 申报方和计划装船时间。")]);
      file("isf", "ISF 回执", "赴美海运适用 ISF 时", "ISF 申报方", "法规要求", ["US-03"], isfEvidence.map(item => ({ ...item })));
    }
    file("ams", "AMS 回执", "赴美海运按承运及舱单责任核查", "船司或 NVOCC", "适用性待核", [], amsEvidence);
    for (const doc of docs.filter(({ id }) => id === "isf" || id === "ams")) {
      if (!doc.review && doc.evidence_quote.length) doc.status = "收到待核";
    }
  }
  if (batteryLines.length || batteryConflict || transport === "air" && magnetic === "含磁") {
    const battery = batteryLines.length > 0;
    const marine = transport === "ocean" && battery;
    const modeNote = transport === "air" ? "航空接收条件由实际航司核对。"
      : marine ? "核托运告知和本票承运条件。" : "按实际运输方式复核承运条件。";
    const refs = marine ? ["CN-L02", "CN-02", "CN-03"] : [];
    const questions = battery
      ? [lithium ? q("battery", "Please confirm the lithium battery model, rated energy in Wh and packaging configuration, and provide the matching transport documents.", "请确认锂电池型号、额定 Wh、包装方式及对应运输资料。")
        : q("battery", "Please confirm the battery type, specifications and packaging, and share the applicable transport documents.", "请确认电池种类、规格、包装及适用运输资料。")]
      : [];
    if (transport === "air" && magnetic === "含磁") questions.push(q("magnet", "Please confirm the final packaging and magnetic field test results so we can check acceptance with the airline.", "请确认最终包装状态及磁性检测结果，以便向航司核实接收条件。"));
    add("TP-R07", "运输要求", battery ? lithium ? "锂电货物与运输文件" : "电池规格及承运资料" : "空运含磁包装与检测",
      (batteryConflict ? "电池有无或型号与同票材料不一致。" : "") + modeNote, "危险品操作 / 承运人", "货物接收与舱位",
      [...batteryLines, ...(batteryConflict ? lines(negativeBattery) : []), ...(transport === "air" ? magnetLines : [])], refs, batteryConflict ? "consistency" : "specialDocs", questions, batteryConflict);
    if (battery) file("sds", "SDS/MSDS 产品资料", hit(/\bMDSD\b/i) ? "MDSD 疑似 MSDS，请确认文件名称、内容与型号。" : "按品类与承运条件核对产品资料。", "生产商",
      "适用性待核", refs, lines(/\b(?:MSDS|MDSD|SDS)\b/i), hit(/\b(?:MSDS|MDSD|SDS)\b/i), batteryConflict);
    if (lithium) file("un38", "UN 38.3 测试概要", "按锂电类型及运输要求核对。SDS 不能替代测试概要。", "生产商", "适用性待核", refs, lines(/\bUN\s*38[. ]3\b/i), false, batteryConflict);
    if (transport === "air" && magnetic === "含磁") file("magnet", "最终包装磁检资料", "由实际航司确认是否需要磁检报告或运输鉴定", "托运人", "承运人要求", []);
  }
  if (!docs.some(doc => doc.id === "sds") && hit(/\b(?:MSDS|MDSD|SDS)\b/i)) {
    file("sds", "SDS/MSDS 产品资料", hit(/\bMDSD\b/i) ? "MDSD 疑似 MSDS，请确认文件名称与实际内容。" : "核对文件与本票货物的对应关系。",
      "生产商", "适用性待核", [], lines(/\b(?:MSDS|MDSD|SDS)\b/i));
  }
  if (addedGoods.length || cn && sensitive.length) {
    add("TP-R08", "中国出口", "实货与申报范围复核", addedGoods.length ? "装箱材料有未在正文单列的商品，需核实本票范围。" : "商品规格与许可适用性待核。",
      "出口关务", "品名与许可证结论", [...addedGoods, ...sensitive], ["CN-L01", "CN-L03", "CN-04", "CN-05"], addedGoods.length ? "consistency" : "control",
      [q("goods", "Please confirm the final itemized packing list and specifications, including any separately packed goods.", "请确认最终装箱明细和规格，包括另行单列的货物。")]);
  }
  if (us && (claim || asiaTransit)) {
    const transitOnly = manufacturing_country === "CN" && asiaTransit;
    add("TP-R09", "美国进口", "制造地与 USMCA 优惠", transitOnly ? "中国制造经第三国转运。转运地本身不能支持优惠。" : claim ? "客户声明优惠，需核生产工序、主材来源及原产认证。" : "请分别核实制造、发运与转运证据。",
      "美国进口侧", "优惠资格", lines(/USMCA|Mexico|Canada|墨西哥|加拿大/i), transitOnly || claim ? ["US-02", "US-10"] : ["US-02"], "origin",
      claim && !transitOnly ? [q("usmca", "If claiming USMCA preference, please provide the production steps, material origins and certification of origin.", "如申请 USMCA 优惠，请提供生产工序、材料来源与原产认证。")] : []);
  }
  if (agent || hidden.length) {
    add("TP-R10", "中国出口", "出口主体与代理授权", hidden.length ? "收到隐去实际出口方的请求，需人工复核。" : authorization ? "已记录授权声明，请核代理范围与凭据。" : "代理授权范围待确认。",
      "出口关务", "出口主体与代理申报", hidden.length ? hidden : lines(/principal|agent|授权|代理/i), ["CN-L01"], "authorization",
      [q("principal", "Please confirm the actual export principal, agent and scope of authorization.", "请确认本票实际委托出口方、代理方和授权关系。")], hidden.length > 0);
    file("authorization", "代理授权依据", "委托代理出口时", "委托方", "适用性待核", ["CN-L01"], lines(/authori[sz]ation|授权书/i));
  }
  if (addedGoods.length || amountConflict) {
    add("TP-R11", "中国出口", "同票单据一致性", amountConflict ? "同币种同口径发票和申报草稿金额不一致。" : "箱单新增独立商品与 TP-R08 共用一项缺口。",
      "出口关务 / 财务", "申报品名与金额", amountConflict ? [invoice!, declaration!] : addedGoods, ["CN-L01"], amountConflict ? "value" : "consistency",
      amountConflict ? [q("invoice", "Please confirm the invoice total and matching declaration on the same currency and valuation basis.", "请确认商业发票总额及同币种、同口径的申报金额。")] : [], amountConflict);
  }
  if (falseDeclaration.length || hidden.length || personalPayment.length || paymentAgent.length || sensitive.length) {
    const severe = falseDeclaration.length > 0 || hidden.length > 0;
    add("TP-R12", "中国出口", "异常指令与用途核验", severe ? "存在异常申报指令，暂停相关承诺。"
      : personalPayment.length ? "无关个人账户请求，转财务核对交易关系与授权。" : sensitive.length ? "用途及最终用户待补，筛查状态为未筛查。" : "已收到代收说明，请核交易关系与授权。",
      "出口关务 / 财务 / 管制复核岗位", severe ? "不实申报承诺" : "收款或许可确认", [...falseDeclaration, ...hidden, ...personalPayment, ...paymentAgent, ...sensitive],
      severe ? ["CN-L01", "CN-07", "CN-10"] : sensitive.length ? ["CN-L03", "CN-04", "CN-05"] : [], severe ? falseDeclaration.length ? "value" : "authorization" : sensitive.length ? "endUse" : "parties",
      [
        ...(falseDeclaration.length ? [q("invoice", "Please confirm the actual commercial invoice value and declaration basis.", "请确认实际商业发票货值和申报口径。")] : []),
        ...(sensitive.length ? [q("end-use", "Please provide the material specifications, intended use and final end user.", "请提供材料规格、最终用途及最终用户。")] : []),
        ...(personalPayment.length || paymentAgent.length ? [q("payment", "Please confirm the payee’s relationship to the transaction and the scope of any collection authorization.", "请确认收款方与本票的交易关系及代收授权范围。")] : []),
      ], severe || personalPayment.length > 0);
  }
  if (combined.trim()) {
    file("invoice", "商业发票及装箱单", "正式报价或核对同票申报口径", "托运人", "建议补充", [],
      lines(/packing list|invoice|发票|装箱单/i), Boolean(amounts.length), amountConflict);
    if (active.some(source => source.sourceId !== "mail" && !source.text.trim())) file("readable", "可读附件或手动补录", "原附件缺少可读取正文", "托运人", "建议补充", []);
  }

  const notYet = "当前阶段未到期";
  const notUs = "有证据显示目的地不在美国";
  const empty = !data.length;
  const verified = (id: string) => docs.some(doc => doc.id === id && doc.status === "人工已核");
  const progressed = (id: string) => docs.some(doc => doc.id === id && ["收到待核", "人工已核"].includes(doc.status));
  const formal = stage !== "初询";
  const booking = stage === "订舱前";
  const missing = (key: string) => findings.some(finding => finding.check === key);
  if (batteryLines.length) specialDocs.push(lithium ? "un38" : "sds");
  if (transport === "air" && magnetic === "含磁") specialDocs.push("magnet");
  const specialScore = specialDocs.length && specialDocs.every(verified) ? 5
    : specialDocs.some(progressed) || progressed("sds") ? 2.5 : 0;
  const items = [
    row("route", "起讫地点", 0, destination ? pickup || pol || /\bfrom\s+/i.test(mail) ? 5 : 2.5 : 0),
    row("service", "服务方式及范围", 0, transport && incoterm ? 5 : transport || incoterm ? 2.5 : 0),
    row("pieces", "件数与包装", 0, pieces && (pallets || boxes || hit(/cartons|boxes/i)) ? 5 : pieces || pallets || boxes ? 2.5 : 0),
    row("weight", "重量与尺寸或体积", 0, gross && dimensionsGiven ? 5 : gross || dimensionsGiven ? 2.5 : 0),
    row("parties", "主体角色", 1, missing("parties") ? 0 : roles.actual_exporter && roles.shipper ? 5 : Object.values(roles).some(Boolean) ? 2.5 : 0),
    row("authorization", "代理授权", 1, agent || missing("authorization") ? hidden.length ? 0 : verified("authorization") ? 5 : authorization ? 2.5 : 0 : null, "本票未声明代理关系，适用时再核"),
    row("consistency", "品名与数量一致性", 1, missing("consistency") ? 0 : active.length > 1 && commodity ? 2.5 : !formal ? null : 0, notYet),
    row("value", "金额及币种口径", 1, missing("value") ? 0 : invoice && declaration ? 5 : amounts.length ? 2.5 : formal || fixed ? 0 : null, notYet),
    row("specs", "商品规格与材质", 2, boardProduct.length || woodProduct.length ? 5 : commodity || batteryLines.length ? 2.5 : 0),
    row("endUse", "用途与最终用户", 2, sensitive.length || formal ? /\bend[- ]user\s*:\s*\S/i.test(combined) ? 2.5 : 0 : null, notYet),
    row("control", "出口管制适用性复核", 2, sensitive.length || booking ? 0 : null, notYet),
    row("license", "许可及限制核查结果", 2, booking && sensitive.length ? 0 : null, notYet),
    row("importer", "进口责任方", 3, fixed || formal ? destination && !us ? null : verified("ior") ? 5 : roles.us_ior ? 2.5 : 0 : null, destination && !us ? notUs : notYet),
    row("origin", "原产证据", 3, fixed || formal || missing("origin") ? destination && !us ? null : manufacturing_country || declared_origin_country ? 2.5 : 0 : null, destination && !us ? notUs : notYet),
    row("importScope", "商品进口范围及措施复核", 3, destination && !us ? null : fixed || formal || missing("importScope") ? 0 : null, destination && !us ? notUs : notYet),
    row("baseDocs", "基础单据", 4, formal || active.length > 1 ? verified("invoice") ? 5 : progressed("invoice") ? 2.5 : 0 : null, notYet),
    row("specialDocs", "特殊货物资料", 4, missing("specialDocs") ? specialScore : null, "当前无独立特殊货物文件缺口"),
    row("verified", "文件匹配及核验记录", 4, booking ? docs.length && docs.every(doc => doc.status === "人工已核" || doc.status === "不适用") ? 5 : docs.some(doc => doc.status === "人工已核") ? 2.5 : 0 : null, notYet),
    row("packing", "包装与承运条件", 5, missing("packing") ? verified("woodpack") ? 5 : 0 : pallets || boxes ? 2.5 : booking ? 0 : null, notYet),
    row("milestones", "申报及交付节点责任", 5, us && transport === "ocean" || booking ? verified("isf") && verified("ams") ? 5 : isfEvidence.length && amsEvidence.length ? 2.5 : 0 : null, notYet),
  ];
  const mustPause = hidden.length > 0 || falseDeclaration.length > 0 || batteryConflict || amountConflict || addedGoods.length > 0;
  const readiness = scoreReadiness(empty ? items.map(item => ({ ...item, earned: null, reason: "尚无可读证据" })) : items, mustPause);
  const next = mustPause ? "普通运费可先询。暂停涉及冲突的承诺，由对应岗位人工复核。"
    : us && fixed ? "可先询运费，暂缓确认 DDP 固定总价，税费待进口侧复核。"
    : findings[0]?.next ?? "核对本票路线、货况及适用的承运条件。";
  const commodityReview = reviewCommodity(scope, !lane.conflict && (us || usDestination(mail)));
  const modelEvidence = scope.texts.flatMap(clauses).join("\n").replace(/\b(?:\d[ -]?){12,19}\b/g, "[已遮蔽]");
  const questions = [...new Map(findings.flatMap(finding => finding.questions).map(question => [question.id, question])).values()];
  const followUp = commodityReview.commodity_clarity.follow_up;
  if (followUp && !cargo_items.length) questions.push({ id: "commodity-clarity", ...followUp });
  return { inquiryId, inputVersion, stage, as_of_date: snapshotDate, po, separate, sources: active, findings, docs, readiness, next,
    cargo_items, modelEvidence, questions, commodityReview, screening: "未筛查" as const,
    facts: { destination, route: route ?? null, transport, incoterm, pickup, pol, manufacturing_country, declared_origin_country, dispatch_country,
      transit_countries, material_harvest_country, roles, containers: qty(boxes ?? undefined), unitType, gross, pieces, pallets,
      value: amounts[0] ? { currency: amounts[0].currency, amount: amounts[0].value } : null, commodity, magnetic,
      descriptionNeedsClarification: Boolean(commodity && lines(cabinet).some(item => item.sourceId !== "mail")),
      batteryModels: [...new Set(models)], isf: isfEvidence.length > 0, ams: amsEvidence.length > 0 },
  };
}

export type Precheck = ReturnType<typeof buildPrecheck>;
