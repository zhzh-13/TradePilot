import type { InquiryAnalysis } from "../../shared/schema";
import { cargoRows } from "./shipment-detail";

type Assessment = NonNullable<InquiryAnalysis["hs_assessment"]>;
type Clarity = NonNullable<InquiryAnalysis["commodity_clarity"]>;
type Documents = string | readonly string[];

export const mainHs6 = /^(?:0[1-9]|[1-8]\d|9[0-7])\d{4}$/;
const crossBorder = "前 6 位国际通用；中国出口 10 位编码（退税与监管条件）与美国进口 10 位 HTSUS（基础税率/301/232/双反/PGA）后 4 位不可直接互换，请分别交出口报关行与美国进口侧（IOR）核定。";

export function usDestination(mail: string, destinations?: string[]) {
  if (destinations?.length) return destinations.some(code => /^(?:US[A-Z]{3}|LAX|JFK|LGA|ORD|DFW|MIA|ATL|SFO|ONT|SEA|EWR|IAH)$/.test(code));
  return /(?:\b(?:to|POD|destination|DDP|DAP)\b|→|->|目的(?:港|地|国)|至|到)[ \t:：]*(?:[^.;\n]{0,45},\s*)?(?:\b(?:US|USA|United States|Los Angeles|New York|Savannah|Chicago|Seattle|Houston)\b|U\.S\.|美国|洛杉矶|纽约)|美国进口|赴美/i.test(mail);
}

const poLabel = /\b(?:P\.?O\.?(?:[ \t]*(?:no\.?|number))?|packing[ \t]+list[ \t]+(?:ref(?:erence)?|no|number)\.?)[ \t:#：]+([A-Z0-9]+(?:[-_/][A-Z0-9]+)*)\b/i;

export function orderNumber(text: string) {
  return text.match(poLabel)?.[1].toUpperCase() ?? null;
}

export const attachmentHeading = /^[ \t]*---[ \t]*(?:attachment|附件)[:：]([^\r\n]*?)---[ \t]*(?=\r?$)/gim;

function currentDocuments(input: Documents) {
  const [body = "", ...attachments] = typeof input === "string"
    ? input.split(attachmentHeading).filter((_, index) => index % 2 === 0) : input;
  const page = body.search(/^\[附件[:：] [^\r\n]* · 第 1 页/m);
  const mail = page > 0 ? body.slice(0, page) : body;
  if (page > 0) attachments.unshift(body.slice(page));
  const po = orderNumber(mail) ?? (!mail.trim() ? attachments.map(orderNumber).find(Boolean) ?? null : null);
  return [mail, ...attachments.filter(text => orderNumber(text) === po)];
}

// A second code may share the first code's label. Never scan unlabeled weights, dates or PO numbers.
const hsPrefix = /(?:\b(?:HS(?:[ \t]*6)?|HTS(?:US)?|tariff)(?:[ \t]*(?:codes?\b|编码)|\b)|\b(?:commodity|customs)[ \t]+codes?\b|税号|海关编码|商品编码|税则编码)/;
const hsLabel = new RegExp(hsPrefix.source + /[ \t]*(?:(?:[:：](?:[ \t]*\r?\n)?|[#(（=-]|\b(?:is|are|was|be|may|might|could|should|would|of|as|under|number|no)\b\.?|为|是|可为|可能是|拟为|拟用|建议为|建议填|填报|参考|按)[ \t]*)*/.source, "gi");
const hsContext = new RegExp(hsPrefix.source + "|" + /\b(?:heading|subheading|classif(?:y|ied|ication)|customs[ \t]+declaration|(?:declare[ds]?|file[ds]?|enter(?:ed|s)?)[ \t]+under)\b|归类|归入|归到|品目|税目|报关单|报关编码|申报编码|按[ \t]*.{0,6}[ \t]*申报|申报为/.source, "gi");
const hsNumber = /(?:\d{4}(?:\.\d{2}){3}|\d{4}(?:\.|[ \t]+)\d{1,2}(?:(?:\.|[ \t]+)\d{1,4})?|\d{6}(?:\.|[ \t]+)\d{2,4}|\d{4,})(?![A-Za-z0-9]|\.\d|[-/]\d{1,2}(?!\d)|[ \t]*(?:cartons?|ctns?|pcs|pieces?|pallets?|kg|cbm|lbs?|件|箱|托|千克|公斤))/iy;
const dateLead = /(?:\b(?:ETD|ETA|ATD|ATA|date|ready|ship(?:ping|ment)?|sailing|cut[- ]?off|deadline|valid|until)|预计|发货|出运|开船|到港|截关|交期|货好|日期)(?:[ \t]+(?:is|of|on)|为)?[ \t:：=,-]*$/i;

export function stripHsSuffix(name: string) {
  const label = name.search(hsLabel);
  return label > 0 ? name.slice(0, label).replace(/[.。 \t]+$/, "") : name;
}

function codeAt(text: string, offset: number, explicitLabel = false) {
  hsNumber.lastIndex = offset;
  const raw = hsNumber.exec(text)?.[0];
  if (!raw) return;
  const digits = raw.replace(/\D/g, "");
  const before = text.slice(Math.max(0, offset - 30), offset);
  const after = text.slice(offset + raw.length);
  if (/(?:[$¥€£]|\b(?:USD|CNY|RMB|EUR|GBP|HKD|P\.?O\.?|order|invoice)|订单(?:编号|号)?|发票(?:编号|号)?|金额|货值)(?:[ \t]*(?:no\.?|number|id))?[ \t#：:-]*(?:[A-Z0-9]+[-_/])*$/i.test(before)
    || /^\s*(?:USD|CNY|RMB|EUR|GBP|HKD|美元|元|年|%)/i.test(after)
    || /^(?:19|20)\d{2}$/.test(digits)
    || /\b\d{1,2}[-./]$/.test(before)) return { raw, digits: null };
  // Only 1901-1905 and 2001-2009 can double as headings and calendar years.
  if (!explicitLabel && (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(digits)
    || /^(?:19|20)\d{2}\.(?:0?[1-9]|1[0-2])\.(?:0?[1-9]|[12]\d|3[01])$/.test(raw))) {
    const possibleHeading = /^(?:190[1-5]|200[1-9])(?:\.\d{2}\.\d{2}|\d{4})$/.test(raw);
    if (!possibleHeading || dateLead.test(before)) return { raw, digits: null };
  }
  return { raw, digits };
}

function explicitCodes(documents: string[]) {
  const codes: Assessment["codes"] = [];
  for (const text of documents) {
    for (const match of text.matchAll(hsLabel)) {
      let start = match.index;
      let offset = start + match[0].length;
      while (offset < text.length) {
        const number = codeAt(text, offset, true);
        if (!number?.digits) break;
        const { raw, digits } = number;
        const prefix = digits.slice(0, 6);
        const chapter = Number(digits.slice(0, 2));
        let issue: string | undefined;
        if (![6, 8, 10].includes(digits.length)) issue = digits.length + " 位编码不完整或位数异常，请核对 6、8 或 10 位原码。";
        else if (chapter >= 98) issue = "美国 98/99 章为特殊或附加章号，请同时核对 01–97 章主商品编码。";
        else if (!mainHs6.test(prefix)) issue = "章号异常，请核对 01–97 章主商品编码。";
        const end = offset + raw.length;
        codes.push({ raw, digits, hs6: issue ? null : prefix, evidence_text: text.slice(start, end), issue });
        const separator = text.slice(end).match(/^[ \t]*(?:[,，、/;；&]|\b(?:and|or)\b|或|和)[ \t]*(?=\d{4,10}(?!\d))/i);
        if (!separator) break;
        start = end + separator[0].length;
        offset = start;
      }
    }
  }
  return codes;
}

export function extractHsCodes(input: Documents) {
  return explicitCodes(scopedEvidence(input).texts);
}

export function hasDeclarationContext(sentence: string) {
  return sentence.search(hsContext) >= 0 || /\b(?:customs|declar(?:ation|ations|e|ed|ing)|clearance)\b|报关|清关|申报/i.test(sentence);
}

export function findDraftHsMentions(draftText: string): string[] {
  const text = draftText.normalize("NFKC");
  const digits = new Set(explicitCodes([text]).map(code => code.digits));
  let clauseStart = 0;
  for (const boundary of text.matchAll(/[\r\n。；;!?]|(?<!\d)\.(?!\d)|$/g)) {
    const clause = text.slice(clauseStart, boundary.index);
    const contexts = [...clause.matchAll(hsContext)];
    if (contexts.length) {
      let numberEnd = clauseStart;
      for (const match of clause.matchAll(/(?<![A-Za-z0-9])\d{4}/g)) {
        const offset = clauseStart + match.index;
        if (offset < numberEnd) continue;
        const number = codeAt(text, offset, false);
        if (!number) continue;
        numberEnd = offset + number.raw.length;
        if (numberEnd > boundary.index || !number.digits || number.digits.length > 10) continue;
        if (contexts.some(context => match.index >= context.index - 30
          && match.index <= context.index + context[0].length + 40)) digits.add(number.digits);
      }
    }
    clauseStart = boundary.index + boundary[0].length;
  }
  return [...digits];
}

const consolidated = /\bconsolidated\b(?![ \t]+(?:shipping|freight|service|cargo|shipment|quote|container|LCL)\b)/i;
const categories = [
  {
    category: "家具", pattern: /\bfurniture(?: parts?)?\b|家具(?:配件)?/i,
    related: /cabinet|chair|table|wardrobe|橱柜|木柜|餐椅|桌|衣柜/i,
    elements: ["具体家具或部件名称", "板材及木种", "结构、用途与安装方式"],
    en: "What furniture or component is it, what materials and wood species are used, and how will it be used and installed?",
    zh: "请确认具体家具或部件名称、板材和木种、结构、用途及安装方式。",
  },
  {
    category: "服装鞋类", pattern: /\b(?:apparel|clothes|clothing|garments?|shoes)\b|服装|衣服|成衣/i,
    related: /shirt|trousers|shoes|dress|jacket|T恤|针织衫|鞋|裤/i,
    elements: ["款式及适用人群", "纤维成分与占比或鞋面鞋底材质", "织造方式及用途"],
    en: "Please specify the garment or shoe type, intended wearer and use, and the fiber percentages and knit or weave, or upper and sole materials for shoes.",
    zh: "请确认服装或鞋的具体款式、适用人群和用途，并提供纤维成分占比及针织或梭织方式，鞋类请注明鞋面和鞋底材质。",
  },
  {
    category: "零配件", pattern: /\b(?:(?:spare |auto |machinery )?parts|accessories|hardware|components)\b|机械配件|配件|零件|五金件?|汽配/i,
    related: /parts|brackets?|hinges?|fasteners?|screws?|bolts?|bearings?|plugs?|sockets?|brake pads?|零件|支架|螺栓|轴承|插头|插座/i,
    elements: ["零件名称及型号", "材质与结构", "适配设备及功能"],
    en: "Please specify each part's name, model, material and construction, the equipment it fits and its function.",
    zh: "请逐项确认零件名称、型号、材质和结构，以及适配设备和具体功能。",
  },
  {
    category: "电子电器", pattern: /\b(?:(?:consumer )?electronics|appliances|electronic goods)\b|电子产品|电器|家电/i,
    related: /routers?|switches|adapters?|headsets?|earphones?|headphones?|earbuds?|speakers?|computers?|tablets?|laptops?|ipads?|smartphones?|chargers?|sensors?|controllers?|circuit boards?|LED|路由器|交换机|适配器|耳机|音箱|电脑|手机|充电器|电路板/i,
    elements: ["产品名称及型号", "主要部件及供电方式", "功能、用途及无线属性"],
    en: "Please confirm the product name and model, main components, power supply, intended function and any wireless features.",
    zh: "请确认产品名称和型号、主要部件、供电方式、功能用途及是否具备无线功能。",
  },
  {
    category: "化工品", pattern: /\b(?:(?:(?:non[- ]?)?hazardous )?chemicals|chemical products)\b|化工品|化工原料/i,
    related: /alcohol|chloride|氯化钠|乙醇/i,
    elements: ["化学名称及 CAS 号", "成分占比与物态", "用途"],
    en: "Please provide the chemical name, CAS number if available, composition percentages, physical form and intended use.",
    zh: "请提供化学名称、可用的 CAS 号、成分占比、物态及具体用途。",
  },
  {
    category: "通用杂项", pattern: new RegExp(consolidated.source + "|" +
      /\b(?:gifts?|samples?(?![ \t]+(?:quote|rate|price|pricing|email|inquiry|mail|message|reply|template)\b)|general cargo|general merchandise|daily necessities|personal effects|plastic products|metal|iron|as per attached|see bill of lading|see B\/L|FAK)\b|日用品|礼品|样品|普货|塑料制品|杂货/.source, "i"),
    elements: ["逐项具体名称", "材质与规格", "实际用途"],
    en: "Please list each actual product, its material and specifications, and what it will be used for.",
    zh: "请逐项列明实际产品名称、材质、规格及具体用途。",
  },
];

const computers = /\b(?:laptops?|tablet (?:computers?|PCs?)|(?:android|windows|touchscreen|digital|drawing|smart|LCD|OLED) tablets?|iPads?|notebook computers?)\b|笔记本电脑|平板电脑/i;
const medicine = /(?<![a-z])(?:mg|mcg)\b|\b(?:capsules?|pills?|ibuprofen|aspirin|paracetamol|acetaminophen|vitamins?|supplements?|medicines?|pharmaceuticals?)\b|药片|片剂|胶囊|毫克/i;

export function isComputerProduct(text: string) {
  return computers.test(text) && !medicine.test(text);
}

const references: [RegExp, string][] = [
  [/\b(?:(?:wi[- ]?fi|wireless) routers?|network(?:ing)? switches)\b|路由器|(?:网络)?交换机/i, "851762"],
  [/\b(?:flat[- ]packed )?(?:(?:wooden|wood|MDF) )?kitchen cabinet(?: sets?|s)?\b|木制橱柜|厨房木柜/i, "940340"],
  [/\b(?:li[- ]?ion|lithium[- ]ion) batter(?:y|ies)\b|锂离子电池/i, "850760"],
  [/\blead[- ]acid batter(?:y|ies)\b|铅酸电池/i, "850720"],
  [/\b(?:cordless|electric|power) drills?\b|\bhand[- ]held power tools?\b|电动手钻|手持电动工具/i, "846721"],
  [/\b(?:LED (?:lights?|fixtures?|luminaires?)|(?:ex|explosion)[- ]proof flood ?lights?)\b|LED灯具|防爆泛光灯/i, "940542"],
  [/\b(?:loud)?speakers?\b|音箱|扬声器/i, "851822"],
  [/\b(?:bluetooth )?(?:headsets?|earphones?|headphones?|earbuds?)\b|蓝牙耳机/i, "851830"],
  [/\bpower adapt[eo]rs?\b|电源适配器/i, "850440"],
  [computers, "847130"],
  [/\b(?:injection )?steel mou?lds?\b|\binjection mou?lds?\b|注塑钢模具/i, "848071"],
  [/\b(?:travel cases?|suitcases?)\b|旅行箱|行李箱/i, "420212"],
  [/\b(?:100% |pure )?cotton yarn\b|纯棉纱线/i, "520511"],
  [/\bfloor lamps?\b|落地灯/i, "940521"],
  [/\blamp ?shades?\b|灯罩/i, "940599"],
  [/\b(?:electrical |power )?(?:plugs?|sockets?(?![ \t]+head\b))\b|插头|插座/i, "853669"],
  [/\bstainless steel (?:vacuum |insulated )*(?:flasks?|tumblers?|mugs?)\b|不锈钢保温杯/i, "961700"],
  [/\bprinted circuit boards?\b|印刷电路板/i, "853400"],
  [/\bsmartphones?\b|智能手机/i, "851713"],
  [/\bcomputer keyboards?\b|电脑键盘/i, "847160"],
  [/\bUSB flash drives?\b|U盘/i, "852351"],
  [/\bsolar panels?\b|光伏组件/i, "854143"],
  [/\bball bearings?\b|滚珠轴承/i, "848210"],
  [/\b(?:steel |iron )?screws? and bolts?\b|钢制螺栓/i, "731815"],
  [/\bcotton (?:knitted )?t[- ]shirts?\b|纯棉T恤/i, "610910"],
  [/\b(?:electric )?vacuum cleaners?\b|家用吸尘器/i, "850811"],
];
const specificProduct = /\b(?:(?:stainless )?steel parts|(?:metal|iron|steel) (?:brackets?|hinges?|fasteners?|doors?|frames?)|(?:(?:304 )?stainless steel )?(?:vacuum )?insulated water bottles?|(?:knitted |woven )?t[- ]shirts?|(?:stainless )?steel screws?|brake pads?|wooden chairs?|(?:cotton|denim) trousers?|(?:leather|running) shoes|(?:industrial|electronic) (?:controllers|sensors)|ethyl alcohol|sodium chloride)\b|钢制零件|铁制支架|纯棉针织衫|木制餐椅|充电器|氯化钠/i;

const accompanyingBattery = /(?:\b(?:with(?:[ \t]+(?:an?|built[- ]?in|internal|installed|integrated|rechargeable))?|built[- ]?in|installed|contained in)[ \t]+|(?:内置|含)[ \t]*)$/i;

function productIn(text: string) {
  let product: { name: string; hs6?: string } | undefined;
  let battery: typeof product;
  let first = Infinity;
  for (const [pattern, hs6] of references) {
    const match = pattern.exec(text);
    if (!match || match.index >= first || hs6 === "847130" && medicine.test(text)) continue;
    const name = match[0];
    if ((hs6 === "850760" || hs6 === "850720") && accompanyingBattery.test(text.slice(0, match.index))) {
      battery ??= { name, hs6 };
      continue;
    }
    first = match.index;
    product = hs6 === "940340" && !/\b(?:wood(?:en)?|oak|MDF|plywood|particle ?board)\b|木制橱柜|厨房木柜/i.test(text)
      ? { name } : { name, hs6 };
  }
  const specific = specificProduct.exec(text);
  return specific && specific.index < first ? { name: specific[0] } : product ?? battery ?? null;
}

type Item = { text: string; line?: number; sku?: string };
const rowPrefix = /(?:\b(?:Line(?:[ \t]+Item)?|Item|Row)(?:[ \t.:：]*(?:No|Number))?|\bNo|#|行号|项号|序号)[ \t.:：#]*/;
const skuPrefix = /(?:\b(?:SKU|Item\s*Code|P\/N|Part\s*No\.?)[ \t:#：]+|\bItem[ \t.:：]*(?:No[ \t.:：#]+|#[ \t.:：]*)|\b(?:Model|Style)(?:[ \t]*No\.[ \t:#：]*|[ \t]*No[ \t:#：]+|[ \t]*[:：#][ \t]*|[ \t]+(?=[A-Z0-9._/-]*\d))|(?:款号|料号|货号|商品编号|型号|品号|产品编号|物料编码)[ \t:#：]*)/;
// Try the whole numeric token first so "Item No. 10-A" falls through to the SKU branch.
const itemMarker = new RegExp([
  rowPrefix.source + /(\d+)(?![A-Z0-9]|[._/-][A-Z0-9])/.source,
  /第\s*(\d+)\s*[行项条]/.source,
  skuPrefix.source + /([A-Z0-9]+(?:[._/-][A-Z0-9]+)*)/.source,
].join("|"), "gi");
const nonItemPrefix = /(?:\b(?:P\.?O|B\.?L|order|invoice|ref|tel|UN|suite|unit|apt|bldg|container|seal|flight|tracking|HS6?|HTS(?:US)?|tariff|codes?)|订单|发票|编码|税号)\.?[ \t]*[(（\[]?[ \t]*$/i;
const categoryOf = (text: string) => categories.find(item => item.pattern.test(text));
const hasDescription = (text: string) => Boolean(categoryOf(text) || productIn(text));
const declaredName = /(?:\bcommodity|品名|货物名称)[ \t]*[:：]\s*([^\r\n]+)/i;
const totalLine = /^[ \t]*(?:(?:(?:grand[ \t]+)?total|subtotal)\b|合计|总计|总件数|总毛重|总体积)/i;

function itemsIn(text: string) {
  const rows: Item[] = [];
  const totals: string[] = [];
  const leading: string[] = [];
  for (const line of text.split(/[\r\n;；]+/)) {
    let row: Item = { text: "" };
    let start = 0;
    for (const marker of line.matchAll(itemMarker)) {
      // In running text "the item. 2 x 40HQ" starts a new sentence, not a numbered row.
      if (/^(?:No|#|(?:Item|Line|Row)\.[ \t]+\d)/i.test(marker[0])) {
        const before = line.slice(0, marker.index);
        if (!/(?:^|[.;；(（\[])[ \t]*$/.test(before) || nonItemPrefix.test(before)) continue;
      }
      const [, lineNumber, ordinal, identifier] = marker;
      const sku = identifier?.toUpperCase();
      if (sku && /^(?:model|style)/i.test(marker[0]) && /^(?:AND|OR|OF|FOR|THE|IS|TO|WITH)$/.test(sku)) continue;
      // Adjacent line and SKU labels identify one row. Repeated labels start another.
      if (sku ? row.sku : row.line !== undefined) {
        rows.push({ ...row, text: line.slice(start, marker.index) });
        start = marker.index;
        row = { text: "" };
      }
      if (sku) row.sku = sku;
      else row.line = Number(lineNumber ?? ordinal);
    }
    row.text = line.slice(start);
    if (row.line === undefined && !row.sku && totalLine.test(row.text)) {
      totals.push(row.text);
      continue;
    }
    const previous = rows.at(-1);
    if (row.line !== undefined || row.sku || hasDescription(row.text) && (!previous || hasDescription(previous.text))) rows.push(row);
    else if (previous) previous.text += "\n" + row.text;
    else if (row.text.trim()) leading.push(row.text);
  }
  if (!rows.length && leading.length) rows.push({ text: leading.join("\n") });
  else if (rows.length === 1 && leading.length) rows[0].text = [...leading, rows[0].text].join("\n");
  return { rows, totals };
}

function vagueCategory(text: string) {
  const category = categoryOf(text);
  if (!category) return;
  const product = productIn(text);
  if (!product || category.related && !category.related.test(product.name)
    || consolidated.test(text) || /\b(?:as per attached|see bill of lading|see B\/L|FAK)\b/i.test(text)) return category;
}

function normalizedItemName(text: string) {
  const name = text.normalize("NFKC").replace(/^[\s:)-]+/, "").split(/[,;。\n]|\.(?=\s|$)/, 1)[0];
  return stripHsSuffix(name).trim().toLowerCase()
    .replace(/[\s-]+/g, " ")
    .replace(/\b([a-z]+)ies\b/g, "$1y")
    .replace(/(ch|sh|ss|x)es\b/g, "$1")
    .replace(/(?<=[a-z]{2})(?<!s)s\b/g, "");
}

function matchingRows(source: Item, packing: Item[], singleItem: boolean) {
  if (source.sku) {
    const exact = packing.filter(row => row.sku === source.sku);
    if (exact.length) return exact;
  }
  if (source.line !== undefined) {
    const sameLine = packing.filter(row => row.line === source.line && !(source.sku && row.sku));
    if (sameLine.length) return sameLine;
  }
  if (!singleItem || packing.length !== 1) return [];
  const row = packing[0];
  if ((source.line ?? 1) !== 1 || (row.line ?? 1) !== 1 || (source.sku && row.sku)) return [];
  const unmarked = !source.sku && source.line === undefined && !row.sku && row.line === undefined;
  if (vagueCategory(source.text)) return unmarked ? packing : [];
  if (vagueCategory(row.text)) return [];
  const requested = productIn(source.text);
  const listed = productIn(row.text);
  if (requested && listed) {
    return normalizedItemName(requested.name) === normalizedItemName(listed.name) ? packing : [];
  }
  const packedName = row.text.match(declaredName)?.[1];
  const description = packedName ?? row.text.replace(poLabel, "").replace(/^[\s.。]+/, "");
  // Do not treat a product outside the reference table as a measurement-only supplement.
  if (unmarked && !listed && !packedName && (!description || description.search(hsLabel) === 0
    || /^(?:\d|(?:packing list|gross|net|g\.?w|weight|volume|dimensions?|quantity|qty|cartons?|packages?)\b|件数|毛重|体积|尺寸)/i.test(description))) return packing;
  // Outside the reference table require an exact match to the declared product name.
  const declared = source.text.match(declaredName)?.[1];
  if (!declared) return [];
  const name = normalizedItemName(declared.replace(itemMarker, ""));
  return name && name === normalizedItemName(description.replace(itemMarker, "")) ? packing : [];
}

export function scopedEvidence(input: Documents) {
  const documents = currentDocuments(input);
  const [mail, ...attachments] = documents;
  const { rows } = itemsIn(mail);
  const packing = attachments.map(itemsIn);
  const unmarked = rows.every(row => !row.sku && row.line === undefined);
  const wholeOrder = unmarked && !hasDescription(mail) && !declaredName.test(mail);
  const breakdown = unmarked && Boolean(vagueCategory(mail))
    && attachments.some(text => /goods description|packing list (?:ref|no)|商品明细/i.test(text)
      && cargoRows([{ name: "附件", text }]).length > 0);
  if (wholeOrder || breakdown) {
    const items = packing.flatMap(doc => doc.rows.map(row => ({ row, linked: [] as Item[] })));
    return { items, texts: documents, attachments: attachments.map(source => ({ source, text: source })) };
  }
  const items = rows.map(row => ({ row, linked: packing.flatMap(doc => matchingRows(row, doc.rows, rows.length === 1)) }));
  const selected = new Set(items.flatMap(item => item.linked));
  const texts = [mail];
  const scopedAttachments = [];
  for (const [index, doc] of packing.entries()) {
    const matches = doc.rows.filter(row => selected.has(row));
    const totalsOnly = !doc.rows.length && rows.length === 1 && !rows[0].sku && rows[0].line === undefined;
    const chunks = matches.map(row => row.text);
    if (totalsOnly || matches.length && matches.length === doc.rows.length) chunks.push(...doc.totals);
    if (!chunks.length) continue;
    texts.push(...chunks);
    const source = attachments[index];
    const selectedLines = new Set(chunks.flatMap(chunk => chunk.split(/\r?\n/).map(line => line.trim())));
    const text = source.split(/\r?\n/).filter(line => /^\[附件[:：]/.test(line) || selectedLines.has(line.trim())).join("\n");
    scopedAttachments.push({ source, text });
  }
  return { items, texts, attachments: scopedAttachments };
}

type Description = { clarity: Clarity; declared?: string; product: ReturnType<typeof productIn> };

function describe({ items, texts }: ReturnType<typeof scopedEvidence>): Description {
  const specific: Clarity = { status: "specific", risks: [], required_elements: [] };
  let result: Description = { clarity: specific, product: productIn(texts.join("\n")) };
  for (const { row, linked } of items) {
    const category = vagueCategory(row.text);
    if (!category) continue;
    const matched_term = row.text.match(category.pattern)![0];
    const details = { matched_term, category: category.category, required_elements: category.elements };
    const [product, ...others] = linked.map(item => productIn(item.text)).filter(item => item !== null);
    if (product && (!category.related || category.related.test(product.name))
      && others.every(other => normalizedItemName(other.name) === normalizedItemName(product.name))) {
      result = { clarity: { ...details, status: "clarified_by_attachment", risks: [] }, product };
      continue;
    }
    const risks = ["笼统品名可能导致 CBP AMS/ACAS 舱单拒收，也会影响中国出口规范申报和监管条件核对。"];
    if (consolidated.test(row.text)) risks.push("分单（HBL）不可仅写 consolidated。");
    const line = row.text.split("\n").find(line => category.pattern.test(line));
    const declared = line?.match(declaredName)?.[1].split(/\.(?=\s|$)|[。！？!?]/, 1)[0].trim();
    return { declared: declared && category.pattern.test(declared) ? stripHsSuffix(declared) : undefined,
      clarity: { ...details, status: "vague", risks, follow_up: { en: category.en, zh: category.zh } }, product: null };
  }
  return result;
}

export function assessCommodityClarity(input: Documents): Clarity {
  return describe(scopedEvidence(input)).clarity;
}

function localReference(product: Description["product"]) {
  return product?.hs6 ? { source: "local_reference" as const, hs6: product.hs6,
    evidence_text: product.name, note: "参考 HS6 · 待报关行/IOR 核定" } : null;
}

export function suggestLocalHs6(input: Documents) {
  const scope = scopedEvidence(input);
  if (explicitCodes(scope.texts).some(code => code.hs6)) return null;
  return localReference(describe(scope).product);
}

export function reviewCommodity(input: Documents | ReturnType<typeof scopedEvidence>, us: boolean) {
  const scope = typeof input === "object" && "texts" in input ? input : scopedEvidence(input);
  const codes = explicitCodes(scope.texts);
  const { clarity, product, declared } = describe(scope);
  const name = clarity.status === "vague" ? declared ?? clarity.matched_term : product?.name;
  const valid = codes.filter(code => code.hs6);
  const reference = valid.length ? null : localReference(product);
  const assessment: Assessment = {
    source: valid.length ? "explicit" : reference?.source ?? "missing",
    codes, declaration_elements: clarity.required_elements,
    cross_border_note: us && codes.some(code => [8, 10].includes(code.digits.length)) ? crossBorder : undefined,
  };
  const candidates = valid.length ? {
    value: [...new Set(valid.map(code => code.hs6!))], evidence_text: valid[0].evidence_text,
  } : reference ? { value: [reference.hs6], evidence_text: reference.evidence_text } : null;
  const warnings: InquiryAnalysis["warnings"] = [];
  if (clarity.status === "vague") warnings.push({
    code: "vague_commodity", message: clarity.risks.join("") + "请补充" + clarity.required_elements.join("、") + "。",
    evidence_text: name ?? null,
  });
  const issues = codes.filter(code => code.issue);
  if (issues.length || assessment.cross_border_note) warnings.push({
    code: "hs_code_review", message: [...new Set(issues.map(code => code.issue)), assessment.cross_border_note].join("").trim(),
    evidence_text: (issues[0] ?? codes.find(code => code.digits.length > 6))?.evidence_text ?? null,
  });
  return { commodity_clarity: clarity, hs_assessment: assessment, hs6_candidates: candidates, warnings,
    commodity: name ? { value: name, evidence_text: name } : null };
}
