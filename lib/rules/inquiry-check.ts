import reference from "../../data/freight-reference-kb.json";
import type { InquiryAnalysis, InquiryInput } from "../../shared/schema";
import { cargoMentions, genericCommodityPattern } from "./inquiry-cargo";
import { attachmentHeading, orderNumber, reviewCommodity, scopedEvidence, stripHsSuffix, usDestination } from "./hs-commodity";
import type { InquiryMissingField } from "./inquiry-reply";
import { cargoRows, flightRequest, packageSummary, requestedFlightText, shipmentRoute } from "./shipment-detail";

const oceanOrigins = [
  ["CNYTN", /\b(?:CNYTN|Yantian|Shenzhen)\b/i],
  ["CNSHA", /\b(?:CNSHA|Shanghai)\b/i],
  ["CNNGB", /\b(?:CNNGB|Ningbo)\b/i],
  ["CNTAO", /\b(?:CNTAO|Qingdao)\b/i],
  ["HKHKG", /\b(?:HKHKG|Hong Kong)\b/i],
  ["CNFOS", /\b(?:CNFOS|Foshan)\b/i],
  ["CNNSA", /\b(?:CNNSA|Nansha)\b/i],
  ["CNXMN", /\b(?:CNXMN|Xiamen)\b/i],
  ["CNTXG", /\b(?:CNTXG|Tianjin|Xingang)\b/i],
  ["CNDLC", /\b(?:CNDLC|Dalian)\b/i],
] as const;
const oceanDestinations = [
  ["USLAX", /\b(?:USLAX|Los Angeles|LA)\b(?!\s+Airport)|洛杉矶(?:港)?/gi],
  ["USLGB", /\b(?:USLGB|Long Beach)\b|\bLB\b/g],
  ["USSAV", /\b(?:USSAV|Savannah)\b/gi],
  ["USNYC", /\b(?:USNYC|New York)\b/gi],
  ["USHOU", /\b(?:USHOU|Houston)\b/gi],
  ["USSEA", /\b(?:USSEA|Seattle)\b/gi],
  ["USMIA", /\b(?:USMIA|Miami)\b(?!\s+(?:International )?Airport)/gi],
  ["IEDUB", /\bIEDUB\b/gi],
  ["NLRTM", /\b(?:NLRTM|Rotterdam)\b/gi],
  ["BEANR", /\b(?:BEANR|Antwerp)\b/gi],
  ["DEHAM", /\b(?:DEHAM|Hamburg)\b/gi],
  ["AEJEA", /\b(?:AEJEA|Jebel Ali)\b/gi],
  ["SGSIN", /\b(?:SGSIN|Singapore)\b/gi],
] as const;
const airOrigins = [
  ["SZX", /\b(?:SZX|Shenzhen(?: Bao['’]?an)?(?: International)?(?: Airport)?)\b(?: \(SZX\))?|深圳(?:宝安(?:机场)?)?/i],
  ["HKG", /\b(?:HKG|Hong Kong(?: Airport)?)\b/i],
  ["PVG", /\b(?:PVG|Shanghai Pudong(?: Airport)?)\b/i],
  ["CAN", /\b(?:Guangzhou(?: Baiyun)?(?: Airport)?)\b|\bCAN\b/],
  ["SHA", /\b(?:SHA|Shanghai Hongqiao(?: Airport)?)\b/i],
  ["NKG", /\b(?:NKG|Nanjing(?: Lukou)?(?: Airport)?)\b/i],
  ["PEK", /\b(?:PEK|Beijing Capital(?: Airport)?)\b/i],
  ["PKX", /\b(?:PKX|Beijing Daxing(?: Airport)?)\b/i],
  ["HGH", /\b(?:HGH|Hangzhou(?: Xiaoshan)?(?: Airport)?)\b/i],
  ["XMN", /\b(?:XMN|Xiamen(?: Gaoqi)?(?: Airport)?)\b/i],
  ["TAO", /\b(?:TAO|Qingdao(?: Jiaodong)?(?: Airport)?)\b/i],
  ["NGB", /\b(?:NGB|Ningbo(?: Lishe)?(?: Airport)?)\b/i],
  ["CTU", /\b(?:CTU|Chengdu Shuangliu(?: Airport)?)\b/i],
  ["CKG", /\b(?:CKG|Chongqing(?: Jiangbei)?(?: Airport)?)\b/i],
  ["TSN", /\b(?:TSN|Tianjin(?: Binhai)?(?: Airport)?)\b/i],
  ["WUH", /\b(?:WUH|Wuhan(?: Tianhe)?(?: Airport)?)\b/i],
  ["CGO", /\b(?:CGO|Zhengzhou(?: Xinzheng)?(?: Airport)?)\b/i],
] as const;
const airDestinations = [
  ["LAX", /\b(?:LAX|Los Angeles(?: International)? Airport|Los Angeles)\b/gi],
  ["ATL", /\b(?:ATL|Atlanta)\b/gi],
  ["DFW", /\b(?:DFW|Dallas\s*[/–-]\s*Fort Worth|Dallas Fort Worth)\b/gi],
  ["MIA", /\b(?:MIA|Miami(?: International)?(?: Airport)?)\b/gi],
  ["JFK", /\b(?:JFK|John F\.? Kennedy(?: Airport)?)\b/gi],
  ["EWR", /\b(?:EWR|Newark Liberty(?: International)? Airport)\b/gi],
  ["LGA", /\b(?:LGA|LaGuardia(?: Airport)?)\b/gi],
  ["ORD", /\b(?:ORD|Chicago O['’]Hare)\b/gi],
  ["SFO", /\b(?:SFO|San Francisco(?: International)? Airport)\b/gi],
  ["DXB", /\b(?:DXB|Dubai International Airport)\b/gi],
  ["DWC", /\b(?:DWC|Al Maktoum International Airport)\b/gi],
  ["CAI", /\bCAI\b|\b[Cc]airo [Ii]nternational [Aa]irport\b/g],
  ["MCT", /\b(?:MCT|Muscat(?: International(?: Airport)?)?)\b/gi],
  ["DUB", /\b(?:DUB|Dublin(?: International)? Airport)\b/gi],
  ["DOH", /\b(?:DOH|Doha|Hamad International Airport)\b/gi],
  ["KWI", /\b(?:KWI|Kuwait(?: International Airport)?)\b/gi],
  ["AUH", /\b(?:AUH|Abu Dhabi(?: International Airport)?)\b/gi],
  ["RUH", /\b(?:RUH|Riyadh)\b/gi],
  ["JED", /\b(?:JED|Jeddah)\b/gi],
  ["FRA", /\b(?:FRA|Frankfurt(?: Airport)?)\b/gi],
  ["AMS", /\b(?:AMS|Amsterdam(?: Schiphol)?)\b/gi],
  ["CDG", /\b(?:CDG|Charles de Gaulle|Paris Airport)\b/gi],
  ["LHR", /\b(?:LHR|Heathrow)\b/gi],
  ["SIN", /\b(?:SIN|Changi|Singapore Airport)\b/gi],
  ["BKK", /\b(?:BKK|Suvarnabhumi|Bangkok Airport)\b/gi],
  ["KUL", /\b(?:KUL|Kuala Lumpur(?: International Airport)?)\b/gi],
  ["ICN", /\b(?:ICN|Incheon)\b/gi],
  ["NRT", /\b(?:NRT|Narita)\b/gi],
  ["SYD", /\b(?:SYD|Sydney(?: Airport)?)\b/gi],
  ["YYZ", /\b(?:YYZ|Toronto Pearson)\b/gi],
  ["YVR", /\b(?:YVR|Vancouver(?: International Airport)?)\b/gi],
  ["IST", /\b(?:IST|Istanbul(?: Airport)?)\b/gi],
] as const;
const extraTerminals = {
  air: new Set(reference.airports.filter(airport => !airport.multi_airport_city).map(({ iata }) => iata)),
  ocean: new Set(reference.seaports.flatMap(port => port.locode && !/代码状态需核验|；需核验/.test(port.note ?? "") ? [port.locode] : [])),
};
const countWords = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const countPattern = ["[1-9]\\d{0,2}(?:,\\d{3})+", "[1-9]\\d*", ...countWords.slice(1)].join("|");
const packageType = "(?:(?:cartons?|ctns?|pieces?|pcs|crates?|packages?|pallets?|plts?|pkgs?|box(?:es)?|colli)\\b|箱(?!型)|件|托)";
const packageCount = new RegExp("\\b(" + countPattern + ")\\s*" + packageType, "gi");
const countBeforeSize = new RegExp("\\b(" + countPattern + ")[ \\t]*[×x*][ \\t]*$", "i");
const groupCount = new RegExp(packageCount.source + String.raw`[ \t]*(?:(?:at|measuring)[ \t]+|[:=][ \t]*)?$`, "i");
const sizeAxis = '(\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?)(?:[ \\t]*(mm|millimeters?|cms?|centimeters?|m(?:eters?)?|in(?:ches)?|"))?';
const sizePattern = new RegExp("\\b" + [sizeAxis, sizeAxis, sizeAxis].join("\\s*[×x*]\\s*")
  + "(?=\\s|\\.(?!\\d)|[,;()，；（）]|$)", "gi");
const palletSuffix = "[ \\t]*[×x*][ \\t]*(" + countPattern + ")[ \\t]*(?:pallets?|plts?)\\b";
const spacedPalletSize = new RegExp("\\b" + [sizeAxis, sizeAxis, sizeAxis].join("[ \\t]+") + "(?=" + palletSuffix + ")", "gi");
const afterPalletSize = new RegExp("^" + palletSuffix, "i");
const monthPattern = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const readyDatePattern = new RegExp(
  String.raw`\b(?:cargo[- ]ready(?: date)?|ready|available)(?:\s+for\s+pick[- ]?up)?(?:\s+(?:on|by|is|in)|\s*[:=])?\s*`
  + String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|today|tomorrow|next\s+(?:week|month|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|`
  + String.raw`(?:early|mid|late)[ -]+${monthPattern}\.?(?:,?\s+\d{4})?|${monthPattern}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|`
  + String.raw`\d{1,2}\s+${monthPattern}\.?(?:\s+\d{4})?)\b`, "i",
);
export const toNumber = (raw: string) => Number(/^\d+,\d{1,2}$/.test(raw)
  ? raw.replace(",", ".") : raw.replace(/,(?=\d{3}(?:\D|$))/g, ""));
const toCount = (raw: string) => countWords.indexOf(raw.toLowerCase()) > 0 ? countWords.indexOf(raw.toLowerCase()) : toNumber(raw);
const todayInChina = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
const airRequest = /\b(?:a\/f(?:[\s-]+(?:freight|rates?|quote|cargo|shipment))?|air[\s-]*(?:freight|quote|cargo|shipment|rates?)|air\s+to|by air|(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+)?flight|non[- ]?stop)\b|空运|直飞(?:航班)?/i;
const oceanRequest = /\b(?:ocean\s+(?:freight|FCL|LCL)|sea\s*(?:freight|quote|shipment)|by sea|(?:by|on)\s+(?:a |the )?vessel|FCL|LCL)\b|海运/i;
const courierRequest = /\b(?:courier(?:\s+service)?|express\s+(?:delivery|shipping|service))\b|快递/i;
const containerSize = "(?:20|40|45)\\s*['’]?\\s*(?:HQ|HC|GP|DC|DV|RF|RH|OT|FR)\\b";
const containerType = new RegExp("\\b" + containerSize, "i");
const boxCount = "\\b(" + countPattern + ")[ \\t]*";
const explicitBox = new RegExp(boxCount + "(?:[*×x/][ \\t]*)?(" + containerSize + ")", "i");
const bareBox = new RegExp(boxCount + "[*×x/][ \\t]*(20|40|45)\\b(?:['’]|[ \\t]*ft\\b)?"
  + "(?![.,]\\d|[ \\t]*(?:[*×x/]\\s*\\d|mm\\b|cm\\b|m\\b|in\\b))", "gi");
export const containerCountMention = /\b\d+[ \t]*[*×x/][ \t]*(?:20|40|45)(?=\b|HQ|HC|GP|DC|DV|RF|RH|OT|FR)|\b(?:cntr|container)/i;

export function reportedContainer(text: string) {
  const explicit = text.match(explicitBox);
  if (explicit) return evidence({
    quantity: toCount(explicit[1]),
    unit_type: explicit[2].replace(/[\s'’]/g, "").toUpperCase().replace(/HC$/, "HQ").replace(/(?:DV|DC)$/, "GP"),
  }, explicit[0]);
  const bare = [...text.matchAll(bareBox)].find(match => !match[0].includes("/")
    || !/\b(?:ready|cut[- ]?off|date|ET[AD]|on|by)[ \t:=]*$/i.test(text.slice(0, match.index)));
  return bare ? evidence({ quantity: toCount(bare[1]), unit_type: bare[2] + "'（GP/HQ 待确认）" }, bare[0]) : null;
}
const pickupLabel = /\b(?:collection|pick[- ]?up)(?:[ \t]+(?:address|location|place|point))?\b|(?:提货|揽收)(?:地址|地|点)/i;
const destinationLabel = /\b(?:AOD|destination(?: city| address)?)\b|目的(?:地|城市|地址)/i;
const pickupAction = /\b(?:collect(?:ed|ion)?|pick(?:ed)?[ -]?up|pick\b[^.;\r\n]{0,35}?\bup)\b[^.;\r\n]{0,60}?\b(?:from|at)\b|上门提货/i;
const destinationAction = /\b(?:deliver(?:ed|y)?|ship(?:ped|ment)?|send|arriv(?:e|al))\b[^.;\r\n]{0,70}?\b(?:to|in|at)\b|送达/i;
const deliveryLabel = /\b(?:delivery[ \t]+(?:address|location|place)|destination address)\b|派送地址/i;
const destinationStop = /[;.!?\r\n]|[,，][ \t]*(?=\d[\d,]*(?:\.\d+)?[ \t]*(?:cartons?|ctns?|pieces?|pcs|crates?|packages?|pallets?|box(?:es)?|colli|kg|lb|cbm)\b)|\s+(?:via|for|from|by|with|on|using|as|and please)\b/i;
const exwRoute = /\bEXW[ \t]+(?!for\b|quote\b)[^;.!?\r\n→]{1,120}?(?:(?:→|->)[ \t]*|[ \t]+(?:to|[-–—])[ \t]+)/i;
const serviceDestination = /\b(?:air|ocean|sea)(?:[ \t-]+(?:freight|rates?|shipment|LCL|FCL))?[ \t]+to[ \t]+/i;
const incompleteAddress = /\b(?:detailed|full|street) (?:pickup )?address (?:omitted|withheld|to follow)\b|(?:详细地址|详细门牌|门牌号?)[^）)]{0,8}(?:略|待确认)|\[[^\]\r\n]*\bredacted\b[^\]\r\n]*\]/i;
const doorToDoor = /\bdoor[ -]+to[ -]+door\b|门到门/i;
const sectionHeading = /^[ \t]*(?:(?:[-–—]{2,}|attachment[ \t]+extract[ \t]*[-–—:])[ \t]*)?(?:同[ \t]*PO[ \t]*|commercial[ \t]+)?(customer email|客户邮件|packing list|箱单|important notice|重要声明|(?:sea[ \t]+)?transport report|MSDS|SDS)(?:[ \t]*[（(][^)）\r\n]*[)）])?[ \t]*(?:[-–—]{2,}[ \t]*)?(?:[:：][ \t]*|(?=\r?$))/gim;
const attachmentPageLabel = /^\[附件[:：] [^\r\n]* · 第 \d+ 页(?:（扫描件视觉识别）)?\]\r?$/gm;
const packingHeading = /^(?:packing list|箱单)$/i;
const mailHeading = /^(?:customer email|客户邮件)$/i;
const historyHeading = /^[ \t]*(?:[-–—]{2,}[ \t]*(?:original message\b|forwarded message\b|原始邮件)[^\r\n]*|On [^\r\n]{1,150} wrote:|>)/im;
const orderRef = /\b(?:P\.?O\.?(?:[ \t]+(?:number|no\.?))?(?:[ \t]*[:#][ \t]*|[ \t]+)([A-Z0-9]+(?:[/_:-][A-Z0-9]+)*)|(FPO[ \t]*[/:-][ \t]*\d+))\b/gi;
const amendment = /\b(?:quick correction|repacked|use these figures|(?:revised|updated|amended|corrected)[ \t]+(?:packing|shipment|cargo(?: details)?|dimensions?)|(?:amend|revise|update)[ \t]+(?:(?:the|our|this)[ \t]+)?(?:packing|shipment|cargo details))\b|改单|[更修]改为|更新(?:货况|件数|毛重)/i;
const stackPattern = /\b(?:can(?:not|['’]t) be stacked|can be stacked|not to be stacked|(?:non[- ]?|not[ \t]+|no[ \t]+)?stackable(?:[ \t]*[:=][ \t]*(?:yes|no)\b)?|do not stack|no stacking)\b|(?:不可|不能|可)堆叠/gi;
const negativeStack = /^(?:can(?:not|['’]t)|non|no\b|not\b|do not|不可|不能)/i;
const servicePatterns = { air: airRequest, courier: courierRequest, ocean: oceanRequest };
const quoteRequestPatterns = {
  transit_time: /\b(?:transit(?:\s+time)?|T[ \t]*\.[ \t]*T)\b\.?|运输时效/i,
  routing: /\b(?<!(?:the|following)[ \t]+)rout(?:e|ing)\b|运输路线/i,
  vessel: /\bvessel(?:\s+(?:name|details|information))?\b|船名/i,
  rate_match: /\b(?:match|beat)\s+(?:(?:this|that|the|their)\s+)?(?:rate|price)\b|比价/i,
  space: /\b(?:lock|hold|confirm|secure|reserve|guarantee)(?:[ \t]+(?:the|a|our|cargo))?[ \t]+(?:space|booking)\b(?:[ \t]+(?:before|by)\b[^\r\n.!?;]{1,80})?|锁舱|保舱/i,
  direct_flight: /\b(?:direct[ \t]+flights?|non[- ]?stop(?:[ \t]+flights?)?)\b|直飞(?:航班)?/i,
};
const packageMeasure = /\bper[- ](?:package|carton|pallet|piece)\b/i;
const weightPattern = /\b(\d[\d,]*(?:\.\d+)?)\s*(kg(?:s)?|kilograms?|lb(?:s)?|pounds?)\b/gi;
const volumePattern = /\b(\d[\d,]*(?:\.\d+)?)\s*(cbm|m[³3]|cft|cu\.?\s*ft\.?|ft[³3])(?=\s|[.,;!?()，。；！？（）]|$)/gi;
const evidence = <T>(value: T, evidence_text: string) => ({ value, evidence_text });
const fromMatch = <T>(match: RegExpMatchArray | null, value: (match: RegExpMatchArray) => T) =>
  match ? evidence(value(match), match[0]) : null;
const textEvidence = (match: RegExpMatchArray | null) => fromMatch(match, (m) => m[1] ?? m[0]);

function evidenceSpan(text: string, snippets: string[]) {
  const starts = snippets.map((snippet) => text.indexOf(snippet));
  return text.slice(Math.min(...starts), Math.max(...snippets.map((snippet, index) => starts[index] + snippet.length)));
}

function matchingOptions<Key extends string>(text: string, patterns: Record<Key, RegExp>) {
  const matches = (Object.keys(patterns) as Key[]).flatMap((key) => {
    const match = text.match(patterns[key]);
    return match ? [{ key, match }] : [];
  }).sort((a, b) => a.match.index! - b.match.index!);
  const first = matches[0]?.match;
  const last = matches.at(-1)?.match;
  return first && last ? evidence(matches.map(({ key }) => key), text.slice(first.index, last.index! + last[0].length)) : null;
}

function orderIds(text: string) {
  return [...text.matchAll(orderRef)].map(([, po, fpo]) => (po ?? fpo).replace(/[ \t]+/g, "").toUpperCase().replace(/^FPO[:-]/, "FPO/"))
    .filter((id) => /\d/.test(id));
}

function inquirySources(input: InquiryInput) {
  // shortcut: recognizes explicit current-mail and reply headings in the verified text fixtures.
  const attachments = [...input.body.matchAll(attachmentHeading)].map((head, index, matches) => ({
    label: "attachment", name: head[1].trim(), start: head.index, contentStart: head.index + head[0].length,
    end: matches[index + 1]?.index ?? input.body.length,
  }));
  const enteredBody = input.body.slice(0, attachments[0]?.start ?? input.body.length);
  const attachedMail = enteredBody.trim() ? undefined : attachments.shift();
  const bodyStart = attachedMail?.contentStart ?? 0;
  const body = attachedMail ? input.body.slice(bodyStart, attachedMail.end) : enteredBody;
  const history = body.match(historyHeading);
  const currentBody = history && body.slice(0, history.index).trim() ? body.slice(0, history.index) : body;
  const quoted = history && currentBody !== body ? body.slice(history.index! + history[0].length) : "";
  const headings = [...currentBody.matchAll(sectionHeading)];
  const sections = headings.map((head, index) => {
    const end = headings[index + 1]?.index ?? currentBody.length;
    return { label: head[1], name: undefined, start: bodyStart + head.index, end: bodyStart + end, text: currentBody.slice(head.index, end) };
  });
  const mail = sections.find(({ label }) => mailHeading.test(label));
  const currentStart = mail?.start ?? bodyStart;
  const currentEnd = mail?.end ?? sections[0]?.start ?? bodyStart + currentBody.length;
  const current = input.body.slice(currentStart, currentEnd).replace(attachmentPageLabel, "");
  const subject = input.subject ?? "";
  const currentOrders = orderIds(current);
  const order = orderNumber(current) ?? orderNumber(subject);
  const requestedOrders = currentOrders.length ? currentOrders : orderIds(subject);
  const attachedText = attachments.map(({ label, name, start, end, contentStart }) => ({ label, name, start, end,
    text: input.body.slice(contentStart, end),
  }));
  const packing = [...sections.filter(({ label }) => packingHeading.test(label)), ...attachedText].filter(({ text }) => {
    const listed = orderIds(text);
    if (order && orderNumber(text) && orderNumber(text) !== order) return false;
    return !requestedOrders.length || !listed.length || listed.some((id) => requestedOrders.includes(id));
  });
  const amended = amendment.test(current);
  const shipment = [current, ...(!amended ? packing.map(({ text }) => text.replace(attachmentPageLabel, "")) : [])].join("\n");
  const carry = current.split(/[.!?;\r\n。；]+/).filter((line) =>
    /\b(?:still appl(?:y|ies)|unchanged|as per (?:the )?(?:original|previous|earlier))\b|不变|沿用/i.test(line)
      && !/\b(?:except|not|no longer)\b|不再/i.test(line)).join("\n");
  const previous = quoted.split(historyHeading, 1)[0];
  const previousAppendix = [...previous.matchAll(sectionHeading)].find(([, label]) => !mailHeading.test(label));
  const previousMail = previous.slice(0, previousAppendix?.index ?? previous.length)
    .replace(/^(?:(?:[ \t]*|(?:From|Sent|To|Cc|Subject|Date|Reply-To)[ \t]*:[^\r\n]*)\r?\n)+/i, "");
  const inheritedReadyDate = /\b(?:cargo[- ]ready(?: date)?|ready date)\b|货好日/i.test(carry)
    ? textEvidence(previousMail.match(readyDatePattern)) : null;
  const inheritedPickup = /\b(?:pick[- ]?up|collection) (?:address|place|location|point)\b|(?:提货|揽收)(?:地址|地|点)/i.test(carry)
    ? pickupLocation(previousMail) : null;
  const inheritedDestination = /\bdestination\b|目的(?:地|城市|地址)/i.test(carry) ? destinationLocation(previousMail) : null;
  return { current, rawBody: input.body, currentStart, currentEnd, packing, subject, shipment, amended, attachmentOnly: !!attachedMail, attachmentName: attachedMail?.name,
    inheritedReadyDate, inheritedPickup, inheritedDestination };
}

function requestText({ subject, current }: ReturnType<typeof inquirySources>) {
  return airRequest.test(current) || oceanRequest.test(current) || courierRequest.test(current)
    ? current : [subject, current].filter(Boolean).join("\n");
}

function isLocation(value: string) {
  return /\p{L}/u.test(value) && !/^(?:N\/?A|none|same|unknown|TBD|TBC|to be (?:advised|confirmed)|not supplied)$/i.test(value)
    && !/https?:|@|[<>?]/i.test(value);
}

const addressLineHint = /\b(?:building|bldg|floor|fl|room|rm|no\.?|road|rd|street|st|avenue|ave|lane|park|zone|district|city|province|zip|post(?:code)?|china)\b|\d{4,6}|省|市|区|路|街|号|园/i;
const companyTitleLine = /\b(?:LLC|Ltd\.?|Limited|Inc\.?|Corp\.?|Corporation|Co\.?,?[ \t]*Ltd\.?|GmbH|PLC)\b|公司$/i;
const physicalAddress = /\b(?:No\.?[ \t]*\d+[A-Z-]*\b[^\r\n]*\b(?:road|rd|street|st|lane|avenue|ave|town|district)\b|\d+[A-Z-]*[ \t]+[^\r\n]*\b(?:road|rd|street|st|lane|avenue|ave)\b)|(?:路|街|道)[^\r\n]{0,18}\d+号/i;
const packageAddress = /^[ \t]*(?:packages?|pkgs?)[ \t]*#[ \t]*\d+(?:[ \t]*[~～–-][ \t]*\d+)?(?::[ \t]*|[ \t]+)([^\r\n]+)$/gim;

function labeledLocation(text: string, label: RegExp, multiline = false) {
  const heading = text.match(new RegExp("^[ \\t]*(?:\\*\\*)?(?:" + label.source
    + ")[ \\t]*(?:\\*\\*)?(?:[:：=][ \\t]*(?:\\*\\*)?[ \\t]*|(?=\\r?$))([^\\r\\n]*)", "im"));
  if (!heading) return null;
  const after = text.slice(heading.index! + heading[0].length);
  const continuation = multiline ? [...after.matchAll(/\r?\n([^\r\n]*)/g)].slice(0, 10) : [];
  const rows = heading[1].trim() ? [heading[1]] : continuation.map(([, line]) => line);
  const selected: string[] = [];
  let lastRow = -1;
  for (const [index, row] of rows.entries()) {
    const line = row.trim().replace(/^factory[ \t]+address[ \t]+for[ \t]+(?:collection|pick[- ]?up)[ \t]*[:：][ \t]*/i, "")
      .replace(/\*\*$/, "").trimEnd();
    if (!line) {
      if (!selected.length) continue;
      const nextLine = rows[index + 1]?.trim() ?? "";
      if (nextLine && addressLineHint.test(nextLine) && !/^[\w ]+[:：=]/.test(nextLine)) continue;
      break;
    }
    if (/^\[[^\]\r\n]*\bredacted\b[^\]\r\n]*\],?$/i.test(line)) continue;
    if (!isLocation(line) || /^(?:AOD|POL|POD|destination|commodity|materials?|weight|dimensions?|size|cargo|term|stackable|non[- ]?stackable|please|kindly|best regards|thanks|routing|draft packing|total)\b/i.test(line)
      || /^[\w ]+[:：=]/.test(line) || line.match(sizePattern) || /^\d[\d,.]*[ \t]*(?:kg|lb|cm|cbm)\b/i.test(line)) break;
    selected.push(line.replace(/,$/, ""));
    lastRow = index;
  }
  const addressLines = selected.length >= 2 && companyTitleLine.test(selected[0]) && !addressLineHint.test(selected[0])
    ? selected.slice(1) : selected;
  const value = addressLines.join(", ");
  if (!value || value.length > (multiline ? 500 : 160)) return null;
  const source = heading[1].trim() ? heading[0] : heading[0] + continuation.slice(0, lastRow + 1).map(([line]) => line).join("");
  return evidence(value, source.trim());
}

function placeAfter(text: string, expression: RegExp, max: number) {
  const phrase = text.match(expression);
  if (!phrase) return null;
  const after = text.slice(phrase.index! + phrase[0].length).split(destinationStop, 1)[0].trim();
  return after.length <= max && isLocation(after) ? evidence(after, phrase[0] + after) : null;
}

function stackability(text: string) {
  const matches = [...text.matchAll(stackPattern)].filter((match) => {
    const before = text.slice(Math.max(0, match.index - 40), match.index).split(/[.!?;\r\n]/).at(-1);
    return !/\bwhether\b/i.test(before ?? "") && !/^[ \t]*(?:\?|[:=][ \t]*(?:TBD|TBC|unknown)\b)/i.test(measureSuffix(text, match));
  });
  const isNegative = (match: RegExpExecArray) => negativeStack.test(match[0]) || /[:=][ \t]*no$/i.test(match[0]);
  const first = matches[0];
  const value = first ? !isNegative(first) : null;
  const conflict = value !== null && matches.find((match) => isNegative(match) === value);
  return {
    field: first && value !== null && !conflict ? evidence(value, first[0]) : null,
    conflict: first && conflict ? text.slice(first.index, conflict.index + conflict[0].length) : null,
  };
}

function pickupLocation(text: string) {
  const stops = [...text.matchAll(packageAddress)].filter(([, address]) => isLocation(address) && physicalAddress.test(address));
  const value = stops.map(([, address]) => address.trim()).join("\n");
  return stops.length && value.length <= 500
    ? evidence(value, text.slice(stops[0].index, stops.at(-1)!.index + stops.at(-1)![0].length).trim())
    : labeledLocation(text, pickupLabel, true)
      ?? placeAfter(text, /\b(?:collect(?:ed)?|pick(?:ed)?[ -]?up)[ \t]+(?:from|at)[ \t]+/i, 160);
}

function destinationLocation(text: string) {
  return labeledLocation(text, deliveryLabel, true) ?? labeledLocation(text, destinationLabel)
    ?? placeAfter(text, exwRoute, 160)
    ?? placeAfter(text, /\bfrom[ \t]+[^.;!?\r\n]{1,100}?\bto[ \t]+/i, 160)
    ?? placeAfter(text, serviceDestination, 160);
}

function inquiryDetails(sources: ReturnType<typeof inquirySources>, text: string, request: string) {
  const { field: stackable, conflict } = stackability(text);
  const pickup_location = pickupLocation(sources.shipment) ?? sources.inheritedPickup ?? pickupLocation(sources.subject);
  const destination_location = destinationLocation(sources.shipment) ?? sources.inheritedDestination ?? destinationLocation(sources.subject);
  const service_options = matchingOptions(request, servicePatterns);
  const full = request.match(/\b(?:FCL|full container load)\b/i)?.[0]
    ?? request.match(containerType)?.[0] ?? reportedContainer(request)?.evidence_text;
  const part = request.match(/\b(?:LCL|less[- ]than[- ]container[- ]load|groupage)\b/i);
  const ocean_load = full && !part ? evidence("fcl" as const, full) : part && !full ? evidence("lcl" as const, part[0]) : null;
  return { pickup_location, destination_location, stackable, service_options, ocean_load,
    quote_requests: matchingOptions(request, { ...quoteRequestPatterns,
      direct_flight: quoteRequestPatterns.direct_flight.test(requestedFlightText(request)) ? quoteRequestPatterns.direct_flight : /(?!)/,
    }), stackConflict: conflict };
}

type ModelDetails = Pick<InquiryAnalysis, "pickup_location" | "destination_location" | "stackable" | "service_options" | "quote_requests">;

export function groundInquiryDetails(input: InquiryInput, candidates: ModelDetails): ModelDetails {
  const sources = inquirySources(input);
  const text = activeShipmentText(sources);
  const request = requestText(sources);
  const source = <T>(field: { value: T; evidence_text: string } | null | undefined) => {
    if (!field) return null;
    const start = text.indexOf(field.evidence_text);
    if (start < 0) return null;
    const end = text.indexOf("\n", start + field.evidence_text.length);
    return text.slice(text.lastIndexOf("\n", start - 1) + 1, end === -1 ? text.length : end);
  };
  const place = (field: ModelDetails["pickup_location"], label: RegExp, action: RegExp, pickup = false) => {
    const line = source(field);
    if (!field || !line || !isLocation(field.value) || !field.evidence_text.includes(field.value)) return null;
    const start = line.indexOf(field.value);
    const before = line.slice(0, start).split(/[;.!?]/).at(-1) ?? "";
    const after = line.slice(start + field.value.length);
    if (/[\p{L}\d]$/u.test(before) || /^[\p{L}\d]/u.test(after) || /\b(?:not|wrong|instead of|rather than|unknown)\b/i.test(before)) return null;
    const physicalPickup = pickup && physicalAddress.test(field.value)
      && !/\b(?:delivery|destination|consignee|ship[ -]?to)\b|目的|收货|派送/i.test(line.slice(0, start))
      && ([...line.matchAll(packageAddress)].length > 0 || line.trim() === field.value);
    const exwDestination = !pickup && placeAfter(line, exwRoute, 160)?.value === field.value;
    return label.test(before) || action.test(before) || physicalPickup || exwDestination ? field : null;
  };
  const options = <T extends string>(field: { value: T[]; evidence_text: string } | null | undefined, patterns: Record<T, RegExp>) => {
    if (!field || !request.includes(field.evidence_text)) return null;
    const actual = matchingOptions(field.evidence_text, patterns)?.value;
    return actual && field.value.every((option) => actual.includes(option)) ? field : null;
  };
  const stackable = candidates.stackable;
  const stackEvidence = source(stackable);
  const confirmedStack = stackEvidence && stackability(stackEvidence).field;
  return {
    pickup_location: place(candidates.pickup_location, pickupLabel, pickupAction, true),
    destination_location: place(candidates.destination_location, destinationLabel, destinationAction),
    stackable: stackable && confirmedStack && confirmedStack.value === stackable.value
      && stackable.evidence_text.includes(confirmedStack.evidence_text) ? stackable : null,
    service_options: options(candidates.service_options, servicePatterns),
    quote_requests: candidates.quote_requests?.value.includes("direct_flight") && !quoteRequestPatterns.direct_flight.test(requestedFlightText(request))
      ? null : options(candidates.quote_requests, quoteRequestPatterns),
  };
}

type Terminals = readonly (readonly [string, RegExp])[];

function origin(text: string, terminals: Terminals) {
  const matches = terminals.flatMap(([code, expression]) => {
    const match = text.match(expression);
    return match ? [{ code, match }] : [];
  }).sort((a, b) => (a.match.index ?? 0) - (b.match.index ?? 0));
  return matches[0] ? evidence(matches[0].code, matches[0].match[0]) : null;
}

function destinations(text: string, terminals: Terminals) {
  const matches = terminals.flatMap(([code, expression]) => {
    return [...text.matchAll(expression)]
      .filter((match) => match[0] !== "LB" || !/\d\s*$/.test(text.slice(0, match.index)))
      .map((match) => ({ code, start: match.index, end: match.index + match[0].length }));
  }).sort((a, b) => a.start - b.start);
  const distinct = matches.filter((match, index) => matches.findIndex(({ code }) => code === match.code) === index);
  return distinct.length ? evidence(distinct.map(({ code }) => code), text.slice(distinct[0].start, distinct.at(-1)?.end)) : null;
}

function explicitReferenceRoute(text: string, mode: "air" | "ocean") {
  const code = mode === "air" ? "[A-Z]{3}" : "[A-Z]{2}[A-Z2-9]{3}";
  const pair = text.match(new RegExp(`\\b(${code})[ \\t]*(?:→|->|–|-|\\b[Tt][Oo]\\b)[ \\t]*(${code})\\b`));
  const terminal = (label: string, side?: string) => {
    const match = text.match(new RegExp(`${label}[ \\t]*[:=：]?[ \\t]*(${code})\\b`, "i"));
    const value = match?.[1] ?? side;
    return value && extraTerminals[mode].has(value) ? evidence(value, value) : null;
  };
  const pol = terminal("(?:\\b(?:from|pol|aol|origin)\\b|[自从])", pair?.[1]);
  const arrival = terminal("(?:\\b(?:to|pod|aod|destination)\\b|[至到])", pair?.[2]);
  return { pol, pod: arrival && evidence([arrival.value], arrival.evidence_text) };
}

function transportConflict({ current, rawBody, currentStart, currentEnd, packing }: ReturnType<typeof inquirySources>) {
  const asksAir = airRequest.test(current) || courierRequest.test(current);
  const asksOcean = oceanRequest.test(current);
  const conflicting = packing.find(({ text }) => asksAir && !asksOcean && oceanRequest.test(text)
    || asksOcean && !asksAir && airRequest.test(text));
  if (conflicting) {
    return rawBody.slice(Math.min(currentStart, conflicting.start), Math.max(currentEnd, conflicting.end)).trim();
  }
  const declared = current.match(/\b(?:marked|listed|labell?ed|classified)\s+as\s+((?:ocean(?:\s+FCL)?|sea\s+freight|FCL|LCL)|air(?:\s*freight)?)\b/i);
  if (!declared) return null;
  const opposite = /^air/i.test(declared[1]) ? current.match(oceanRequest) : current.match(airRequest);
  if (!opposite) return null;
  const start = Math.min(declared.index!, opposite.index!);
  const end = Math.max(declared.index! + declared[0].length, opposite.index! + opposite[0].length);
  return current.slice(start, end);
}

function quotedAirOrigins(text: string) {
  let first: InquiryAnalysis["pol"] = null;
  const phrases = text.matchAll(/\bfrom[ \t]+([^;\r\n.!?]{1,110}?)(?=[ \t]+(?:to|via|through|connecting|with a (?:connection|stopover))\b|[;\r\n.!?]|$)/gi);
  for (const [, phrase] of phrases) {
    const options = phrase.split(/\s+(?:or|and)\s+|[/,]/i).flatMap((item) => {
      const name = item.trim();
      const match = origin(name, airOrigins);
      return match && name.startsWith(match.evidence_text) ? [match] : [];
    });
    const codes = [...new Set(options.map(({ value }) => value))];
    first ??= options[0] ?? null;
    if (codes.length > 1) return { first, options: { codes, evidence: phrase } };
  }
  return { first, options: null };
}

const perContainerSuffix = /^[ \t]*(?:\/|per[ \t-]+)[ \t]*(?:(?:cntrs?|containers?|ctrs?)\b\.?|柜)/i;
const perItemSuffix = /^[ \t]*(?:gross[ \t]+)?(?:each\b|per[- ](?:package|carton|pallet|piece|cntrs?|containers?|ctrs?)\b|per[- ]柜)/i;
const totalSuffix = /^[ \t]*(?:(?:in[ \t]+)?total|gross)\b(?![ \t]+(?:gross[ \t]+)?(?:weight|volume)\b)/i;
const netWeightLabel = /(?:\b(?:n\.?[ \t]*w\.?|net[ \t]+weight)|净重)[ \t]*[:=：]?[ \t]*$/i;
const grossWeightLabel = /(?:\bg\.?[ \t]*w\.?|毛重)[ \t]*[:=：]?[ \t]*$/i;
const packageQualifier = /^[ \t]*(?:\/|per\b)[ \t]*(?:(?:cartons?|ctns?|box(?:es)?|cases?|pallets?|crates?|packages?|cntrs?|containers?|ctrs?)\b\.?|柜)/i;
const measureSuffix = (text: string, match: RegExpExecArray) => text.slice(match.index + match[0].length);

function shipmentPackageCounts(text: string) {
  return [...text.matchAll(packageCount)].filter((match) =>
    !packageQualifier.test(measureSuffix(text, match)));
}

function preferredPackageCount(text: string, counts: RegExpExecArray[]) {
  return counts.find((match) => /\btotal(?:[ \t]+(?:cartons?|packages?))?[ \t]*[:=]?[ \t]*$/i.test(text.slice(Math.max(0, match.index - 28), match.index)))
    ?? counts[0] ?? null;
}

function hasPackageMeasure(text: string) {
  return packageMeasure.test(text) || [weightPattern, volumePattern].some((pattern) =>
    [...text.matchAll(pattern)].some((match) => {
      const after = measureSuffix(text, match);
      return perItemSuffix.test(after) || packageQualifier.test(after);
    }));
}

function shipmentTotal(text: string, kind: "weight" | "volume") {
  const expression = kind === "weight" ? weightPattern : volumePattern;
  const otherUnit = kind === "weight" ? volumePattern : weightPattern;
  const pairedMeasure = new RegExp(String.raw`^[ \t]*(?:and\b|[/,])[ \t]*(?:` + otherUnit.source + ")", "i");
  const label = kind === "weight" ? "(?:(?:total|combined)\\s+(?:gross\\s+)?weight|gross\\s+weight|GW)" : "(?:total|combined)\\s+volume";
  const totalPrefix = new RegExp("\\b" + label + "(?:\\s+(?:is|of|was))?\\s*[:=]?\\s*$", "i");
  const totalLine = /^[ \t]*(?:in[ \t]+)?(?:grand[ \t]+)?total\b/i;
  const matches = [...text.matchAll(expression)].map((match) => ({
    match,
    before: text.slice(0, match.index).split(/[;!?\r\n]/).at(-1) ?? "",
  })).filter(({ before }) => kind !== "weight" || !netWeightLabel.test(before));
  const explicit = matches.find(({ match, before }) => {
    const after = measureSuffix(text, match);
    if (perItemSuffix.test(after) || packageQualifier.test(after)) return false;
    const pair = after.match(pairedMeasure);
    return totalPrefix.test(before) || totalLine.test(before) || kind === "weight" && grossWeightLabel.test(before)
      || totalSuffix.test(after) || !!(pair && totalSuffix.test(after.slice(pair[0].length)));
  });
  return explicit?.match ?? (matches.length === 1 && !hasPackageMeasure(text) ? matches[0].match : null);
}

export function reportedContainerWeight(text: string, container: InquiryAnalysis["container"]) {
  if (!container || !text.includes(container.evidence_text)) return null;
  const rows = [...text.matchAll(weightPattern)].flatMap(match => {
    const before = text.slice(0, match.index).split(/[\r\n;!?]/).at(-1) ?? "";
    const suffix = measureSuffix(text, match).match(perContainerSuffix);
    if (!suffix || netWeightLabel.test(before)) return [];
    return [evidence({ amount: toNumber(match[1]), unit: /^k/i.test(match[2]) ? "kg" as const : "lb" as const }, match[0] + suffix[0])];
  });
  const first = rows[0];
  return first && rows.every(({ value }) => value.amount === first.value.amount && value.unit === first.value.unit) ? first : null;
}

function reportedWeight(text: string, container: InquiryAnalysis["container"], original = text) {
  const match = shipmentTotal(text, "weight");
  if (!match) {
    const single = reportedContainerWeight(text, container);
    return container && single ? evidence({ ...single.value, amount: single.value.amount * container.value.quantity },
      evidenceSpan(original, [container.evidence_text, single.evidence_text])) : null;
  }
  const grossLabel = text.slice(0, match.index).match(grossWeightLabel)?.[0] ?? "";
  return evidence({ amount: toNumber(match[1]), unit: /^k/i.test(match[2]) ? "kg" as const : "lb" as const },
    grossLabel + match[0]);
}
const reportedVolume = (text: string) => fromMatch(shipmentTotal(text, "volume"),
  (m) => ({ amount: toNumber(m[1]), unit: /^(?:cbm|m)/i.test(m[2]) ? "cbm" as const : "cft" as const }));
function activeShipmentText({ subject, shipment, amended, inheritedReadyDate, inheritedPickup, inheritedDestination }: ReturnType<typeof inquirySources>) {
  return [amended ? "" : subject, shipment, inheritedReadyDate?.evidence_text, inheritedPickup?.evidence_text,
    inheritedDestination?.evidence_text].filter(Boolean).join("\n");
}

function commodityDocuments({ current, subject, packing, amended, attachmentOnly, rawBody }: ReturnType<typeof inquirySources>) {
  if (attachmentOnly) return rawBody;
  if (amended) return [current];
  if (!packing.length && rawBody.search(attachmentPageLabel) >= 0) return rawBody;
  const mail = [subject, current].filter(Boolean).join("\n");
  return [mail, ...packing.map(item => item.text)];
}

export function shipmentText(input: InquiryInput) {
  const sources = inquirySources(input);
  if (sources.amended || !sources.packing.length && !sources.attachmentOnly) return activeShipmentText(sources);
  return scopedEvidence(commodityDocuments(sources)).texts.map(text => text.replace(attachmentPageLabel, "")).filter(Boolean).join("\n");
}

function dimensionsFromMatch(match: RegExpExecArray, headingUnit?: string) {
  const units = [match[2], match[4], match[6]].map((unit) => unit ?? headingUnit).map((unit) => {
    if (!unit) return null;
    if (/^(?:mm|millimeter)/i.test(unit)) return 0.1;
    if (/^m/i.test(unit)) return 100;
    if (/^c/i.test(unit)) return 1;
    return 2.54;
  });
  const distinct = new Set(units.filter((unit) => unit !== null));
  const shared = units[2];
  if (units.includes(null) && (!shared || distinct.size > 1)) return null;
  const inches = distinct.size === 1 && distinct.has(2.54);
  const [length, width, height] = [match[1], match[3], match[5]].map((value, axis) =>
    Number((toNumber(value) * (inches ? 1 : units[axis] ?? shared!)).toPrecision(12)));
  if (![length, width, height].every((value) => Number.isFinite(value) && value > 0)) return null;
  return {
    length, width, height, unit: inches ? "in" as const : "cm" as const,
  };
}

const sizeHeading = /^(?:package[ \t]+)?(?:sizes?|dimensions?|measurements?)(?:[ \t]*[（(](mm|cms?|m|in(?:ches)?)[)）])?$/i;
const goodsHeading = /^(?:specification|description of goods|commodity|product name)$/i;
type PackingGroup = { start: number; field: NonNullable<InquiryAnalysis["dimension_groups"]>[number] };

function packingTable(text: string) {
  const lines = [...text.matchAll(/^[^\r\n]+/gm)];
  const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
  const header = lines.findIndex(([line]) => line.includes("|") && cells(line).some((cell) => sizeHeading.test(cell)));
  const groups: PackingGroup[] = [];
  const goods: { name: string; line: RegExpExecArray }[] = [];
  if (header === -1) return { groups, commodity: null };
  const labels = cells(lines[header][0]);
  const sizeColumn = labels.findIndex((cell) => sizeHeading.test(cell));
  const unit = labels[sizeColumn].match(sizeHeading)?.[1];
  const goodsColumn = labels.findIndex((cell) => goodsHeading.test(cell));
  const cartonColumn = labels.findIndex((cell) => /^(?:cartons?|ctns?|package count|(?:no\.? of|number of)[ \t]+(?:cartons?|packages?))$/i.test(cell));
  const piecesColumn = labels.findIndex((cell) => /^(?:qty|quantity)$/i.test(cell));
  const ambiguousColumn = labels.findIndex((cell) => /^qty[ \t]*\/[ \t]*carton$/i.test(cell));
  let allRowsValid = true;
  for (const line of lines.slice(header + 1)) {
    if (!line[0].includes("|") || /^\s*\|?[ \t]*(?:total|subtotal)\b/i.test(line[0])) break;
    if (/^[\s|:-]+$/.test(line[0])) continue;
    const row = cells(line[0]);
    const name = row[goodsColumn];
    if (name && /\p{L}/u.test(name)) goods.push({ name, line });
    const size = row[sizeColumn] ?? "";
    const match = [...size.matchAll(sizePattern)][0];
    const dimensions = match && dimensionsFromMatch(match, unit);
    const pieces = toNumber(row[cartonColumn < 0 ? ambiguousColumn : cartonColumn] ?? "");
    const inner = size.match(/\b(\d+)[ \t]*(?:pcs|pieces?)[ \t]*\/[ \t]*carton\b/i);
    if (!dimensions || !Number.isSafeInteger(pieces) || pieces < 1
      || cartonColumn < 0 && (!inner || toNumber(inner[1]) * pieces !== toNumber(row[piecesColumn] ?? ""))) {
      allRowsValid = false;
    } else {
      groups.push({ start: line.index, field: evidence({ ...dimensions, pieces }, line[0]) });
    }
  }
  const first = goods[0]?.line;
  const last = goods.at(-1)?.line;
  const commodity = first && last ? evidence([...new Set(goods.map(({ name }) => name))].join(" / "),
    text.slice(first.index, last.index + last[0].length)) : null;
  return { groups: allRowsValid ? groups : [], commodity };
}

const numberedSizePrefix = /\b(pallet|plt|carton|ctn|crate|box|package|pkg)[ \t]*#?\d+[ \t]*[:=-][ \t]*$/i;
const blockUnits = /(?:\b(?:sizes?|dimensions?|measurements?)[ \t]+in|размеры[ \t]+в|单位[ \t]*[:：]|包装尺寸[ \t]*[（(])[ \t]*(mm|cms?|m|in(?:ches)?)\b/gi;

function packageSizes(text: string) {
  const table = packingTable(text);
  if (table.groups.length) return { single: null, ...table, inferredPieces: null, needsConfirmation: false, groupedByPallet: false };
  const unitHeadings = [...text.matchAll(blockUnits)];
  const sizes = [...text.matchAll(sizePattern), ...text.matchAll(spacedPalletSize)].sort((a, b) => a.index - b.index).map((match) => {
    const before = text.slice(Math.max(0, match.index - 65), match.index);
    const heading = before.match(/(?:^|\n)([ \t]*(?:package[ \t]+)?(?:sizes?|dimensions?|measurements?)[ \t]*[（(](mm|cms?|m|in(?:ches)?)[)）][ \t]*[:：]?[ \t]*)$/i);
    const block = unitHeadings.findLast(({ index }) => index < match.index && match.index - index <= 450);
    const hasInlineUnit = match[2] || match[4] || match[6];
    const units = heading?.[2] ?? (hasInlineUnit ? undefined : block?.[1]);
    return { match, dimensions: dimensionsFromMatch(match, units), source: (heading?.[1].trimStart() ?? "") + match[0] };
  });
  const first = sizes[0];
  // shortcut: groups need an inline package count; ask for a breakdown when the counts are listed separately.
  const matchedGroups = sizes.flatMap(({ match: size, dimensions }) => {
    if (!dimensions) return [];
    const suffix = measureSuffix(text, size).match(afterPalletSize);
    if (suffix) return [{ start: size.index, isPallet: true,
      field: evidence({ ...dimensions, pieces: toCount(suffix[1]) }, size[0] + suffix[0]) }];
    if (sizes.length < 2) return [];
    const before = text.slice(Math.max(0, size.index - 100), size.index);
    const prefix = before.match(groupCount) ?? before.match(countBeforeSize);
    const numbered = !prefix ? before.match(numberedSizePrefix) : null;
    if (!prefix && !numbered) return [];
    const matched = prefix ?? numbered!;
    const each = measureSuffix(text, size).match(/^[ \t]+each\b/i)?.[0] ?? "";
    return [{ start: size.index - matched[0].length, isPallet: Boolean(numbered && /^p(?:allet|lt)$/i.test(numbered[1])),
      field: evidence({ ...dimensions, pieces: prefix ? toCount(prefix[1]) : 1 }, matched[0] + size[0] + each) }];
  });
  const groups = matchedGroups.length && matchedGroups.length === sizes.length ? matchedGroups : [];
  const groupedByPallet = groups.length > 0 && groups.every(({ isPallet }) => isPallet);
  const single = !matchedGroups.length && first?.dimensions && sizes.every(({ source }) => source === first.source)
    ? evidence(first.dimensions, first.source) : null;
  const multiplier = single && first
    ? text.slice(Math.max(0, first.match.index - 32), first.match.index).match(countBeforeSize) : null;
  const inferredCount = multiplier ? toCount(multiplier[1]) : 0;
  const inferredPieces = multiplier && Number.isSafeInteger(inferredCount) ? evidence(inferredCount, multiplier[0].trimEnd()) : null;
  return { single, groups, commodity: table.commodity, inferredPieces, needsConfirmation: sizes.length > 0 && !single && !groups.length, groupedByPallet };
}

export const cubicCentimeters = ({ length, width, height, unit }: NonNullable<InquiryAnalysis["dimensions"]>["value"]) =>
  length * width * height * (unit === "in" ? 2.54 ** 3 : 1);

function reportedChargeableWeight(text: string) {
  return fromMatch(text.match(/\b(?:chargeable\s+weight|CW)\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:kgs?|kilograms?)\b/i), match => toNumber(match[1]));
}

function airChargeableWeight(
  text: string, source: string, gross: InquiryAnalysis["gross_weight"], pieces: InquiryAnalysis["pieces"],
  dimensions: InquiryAnalysis["dimensions"], volume: InquiryAnalysis["volume"], groupedVolume: ReturnType<typeof evidence<number>> | null,
): InquiryAnalysis["chargeable_weight_kg"] {
  const measured = volume
    ? evidence(volume.value.amount * (volume.value.unit === "cft" ? 28316.846592 : 1000000), volume.evidence_text)
    : groupedVolume;
  if (gross && (measured || (dimensions && pieces))) {
    const kg = gross.value.amount * (gross.value.unit === "lb" ? 0.45359237 : 1);
    const cubicCm = measured?.value ?? pieces!.value * cubicCentimeters(dimensions!.value);
    const snippets = [gross.evidence_text, ...(measured ? [measured.evidence_text] : [dimensions!.evidence_text, pieces!.evidence_text])];
    const cw = Math.ceil(Math.max(kg, cubicCm / 6000) * 100) / 100;
    return evidence(cw, evidenceSpan(source, snippets));
  }
  return reportedChargeableWeight(text);
}

export function inquiryText(input: InquiryInput) {
  return [input.from && "From: " + input.from, input.reply_to && "Reply-To: " + input.reply_to,
    input.subject && "Subject: " + input.subject, input.body].filter(Boolean).join("\n");
}

export function completeInquiry(input: InquiryInput, result: InquiryAnalysis): InquiryAnalysis {
  const { container, incoterm, isf_filer } = result;
  const sources = inquirySources(input);
  const { current, subject, shipment, amended } = sources;
  const request = requestText(sources);
  const text = activeShipmentText(sources);
  const evidenceSource = inquiryText(input);
  const conflict = transportConflict(sources);
  const { stackConflict, ...details } = inquiryDetails(sources, text, request);
  const pickup_location = details.pickup_location ?? result.pickup_location ?? null;
  const inheritedAreaOnly = !!sources.inheritedPickup && pickup_location === sources.inheritedPickup
    && /\b(?:district|province|city|industrial (?:park|zone))\b|片区|园区/i.test(pickup_location.value)
    && !/\d|\b(?:road|street|lane|avenue|building)\b|街道|门牌|路\d*号/i.test(pickup_location.value);
  const options = details.service_options ?? result.service_options ?? null;
  const parallel = !conflict && options?.value.includes("air") && options.value.includes("ocean")
    && /\bboth[ \t]+(?:options|services|modes)\b|^[ \t]*(?:option|方案)[ \t]*[\dA-Z一二]+[ \t]*[:：.)、]/im.test(current);
  const lanes = parallel ? [airRequest, oceanRequest].map((mode) => current.split(/\r?\n/).find((line) => mode.test(line)) ?? "") : [];
  const laneTerminals = lanes.map((line, index) => {
    const lane = line.match(/\bfrom[ \t]+([^;.!?]+?)[ \t]+to[ \t]+([^;.!?]+)/i);
    return {
      origin: lane && origin(lane[1], index === 0 ? airOrigins : oceanOrigins),
      destination: lane && destinations(lane[2], index === 0 ? airDestinations : oceanDestinations),
    };
  });
  const service_options = options && parallel && lanes.every(Boolean) ? evidence(options.value, evidenceSpan(current, lanes)) : options;
  const transport_mode = conflict || parallel ? null : result.transport_mode;
  const air = transport_mode?.value === "air";
  const destination_location = parallel ? null : details.destination_location ?? result.destination_location ?? null;
  const stackable = stackConflict ? null : details.stackable ?? result.stackable ?? null;
  const quote_requests = details.quote_requests ?? result.quote_requests ?? null;
  const ocean_load = details.ocean_load;
  const exwRouteWithoutMode = !transport_mode && incoterm?.value === "EXW" && exwRoute.test(destination_location?.evidence_text ?? "");
  const courier = service_options?.value.includes("courier");
  const courierOnly = !conflict && !transport_mode && courier && service_options?.value.length === 1;
  const doorDelivery = !conflict && doorToDoor.test(request);
  const deliveryAddress = labeledLocation(text, deliveryLabel, true);
  const areaEvidence = air && text.match(/\b(?:(?:air\s+to\s+)?NYC|New York(?: area)?)\b|纽约(?:地区)?/i)?.[0];
  const explicitAirports = areaEvidence ? destinations(text, airDestinations) : null;
  const requiresAirport = Boolean(areaEvidence && !explicitAirports?.value.some((code) => ["JFK", "EWR", "LGA"].includes(code)));
  const labeledDestination = labeledLocation(text, destinationLabel);
  const airports = air ? quotedAirOrigins(text) : null;
  const mode = transport_mode?.value;
  const fallback = (mode === "air" || mode === "ocean") && !requiresAirport && !exwRouteWithoutMode
    ? explicitReferenceRoute(request, mode) : null;
  const scope = scopedEvidence(commodityDocuments(sources));
  const mail = scope.texts[0];
  const documents = scope.attachments.map(({ text }) => text.replace(attachmentPageLabel, ""));
  const packingSource = scope.texts.map(text => text.replace(attachmentPageLabel, "")).filter(Boolean).join("\n");
  const flight = air ? flightRequest(mail) : {};
  const lane = shipmentRoute(mail, documents);
  const specified = air && lane.route && origin(lane.route[1], airOrigins);
  const primary = (exwRouteWithoutMode || parallel ? null : airports?.first ?? result.pol) ?? fallback?.pol ?? null;
  const pol = specified ? evidence(specified.value, lane.route![0].trim())
    : flight.alternate_pols?.some(option => option.value === primary?.value) ? null : primary;
  const originOptions = airports?.options;
  const laneEvidence = lane.conflict || /^POD\b/i.test(lane.podEvidence ?? "") || lane.podEvidence === lane.route?.[0]
    ? lane.podEvidence : lane.pod;
  const pod = air && lane.pod && (!requiresAirport || !areaEvidence || /\b(?:JFK|EWR|LGA)\b/.test(lane.pod)) ? evidence([lane.pod], laneEvidence ?? lane.pod)
    : (exwRouteWithoutMode || parallel ? null : areaEvidence ? explicitAirports : labeledDestination && transport_mode
    ? destinations(labeledDestination.value, air ? airDestinations : oceanDestinations) : result.pod) ?? fallback?.pod ?? null;
  const packed = packageSummary(mail.replace(attachmentPageLabel, ""), documents);
  const totals = packed?.weight_reconciliation.rows;
  const reconciliation = packed?.weight_reconciliation;
  const declared = reconciliation?.conflict ? reconciliation.mail ?? reconciliation.attachment : undefined;
  const weightEvidence = declared?.gross_weight_kg ? evidence({ amount: declared.gross_weight_kg, unit: "kg" as const }, declared.evidence_text) : null;
  const cargo_items = cargoRows([
    { name: sources.attachmentName ?? "邮件", text: scope.texts[0] },
    ...scope.attachments.map(({ source, text }) => {
      const match = sources.packing.find(item => item.text === source);
      return { name: match?.name ?? match?.label ?? "附件", text };
    }),
  ]);
  const packing = packageSizes(packingSource);
  const review = reviewCommodity(scope, usDestination(mail, pod?.value));
  const heading = mail.match(/(?:commodity|品名)\s*[:：][ \t]*([^\r\n]+)/i)?.[1];
  const commodity = heading && (cargo_items.length || packed && review.commodity_clarity.status === "vague") ? evidence(heading, heading)
    : cargo_items.length ? evidence(cargo_items.map(item => item.raw_name).join(" / "), cargo_items[0].evidence.quote)
    : review.commodity_clarity.status !== "specific" ? review.commodity
    : result.commodity ?? packing.commodity ?? review.commodity;
  const checkTotals = !!conflict || hasPackageMeasure(packingSource);
  const containerWeight = conflict || transport_mode?.value !== "ocean" ? null : container;
  const independentWeight = weightEvidence ?? (reconciliation?.conflict ? reportedWeight(mail, containerWeight) : null);
  const gross_weight = independentWeight
    ?? (totals ? evidence({ amount: totals.gross_weight_kg!, unit: "kg" as const }, totals.evidence_text)
      : checkTotals || packing.groups.length ? reportedWeight(packingSource, containerWeight, evidenceSource) : result.gross_weight);
  const declaredVolume = reconciliation?.conflict
    ? (declared?.volume_cbm ? evidence({ amount: declared.volume_cbm, unit: "cbm" as const }, declared.evidence_text) : null)
    : totals ? evidence({ amount: totals.volume_cbm!, unit: "cbm" as const }, totals.evidence_text)
      : checkTotals || packing.groups.length ? reportedVolume(packingSource) : result.volume;
  const dimension_groups = packing.groups.length ? packing.groups.map(({ field }) => field) : undefined;
  const groupedPieces = dimension_groups?.reduce((sum, group) => sum + group.value.pieces, 0);
  const firstGroup = packing.groups[0];
  const lastGroup = packing.groups.at(-1);
  const groupEvidence = firstGroup && lastGroup
    ? evidenceSpan(evidenceSource, [firstGroup.field.evidence_text, lastGroup.field.evidence_text]) : "";
  const independentCount = dimension_groups && preferredPackageCount(packingSource,
    shipmentPackageCounts(packingSource).filter(({ index }) => packing.groups.every(({ start, field }) =>
      index < start || index >= start + field.evidence_text.length)));
  const pieces = declared?.pieces ? evidence(declared.pieces, declared.evidence_text) : totals ? evidence(totals.pieces!, totals.evidence_text) : independentCount ? evidence(toCount(independentCount[1]), independentCount[0])
    : groupedPieces ? evidence(groupedPieces, groupEvidence) : result.pieces ?? packing.inferredPieces;
  const dimensions = packed || dimension_groups || packing.needsConfirmation ? null : packing.single ?? result.dimensions;
  const detailVolume = dimension_groups
    ? evidence(dimension_groups.reduce((sum, { value }) => sum + value.pieces * cubicCentimeters(value), 0), groupEvidence)
    : null;
  const groupedVolume = groupedPieces === pieces?.value ? detailVolume : null;
  const nestedPallets = packing.groupedByPallet && independentCount && /(?:\b(?:cartons?|ctns?|boxes)\b|箱)/i.test(independentCount[0]);
  const declaredCbm = declaredVolume && declaredVolume.value.amount * (declaredVolume.value.unit === "cft" ? 0.028316846592 : 1);
  const calculatedCbm = detailVolume && detailVolume.value / 1_000_000;
  const sizeMismatch = !nestedPallets && calculatedCbm && (independentCount && groupedPieces !== pieces?.value
    || declaredCbm && Math.abs(calculatedCbm - declaredCbm) / Math.max(calculatedCbm, declaredCbm) > 0.03);
  const measuredVolume = groupedVolume ?? (dimensions && pieces
    ? evidence(pieces.value * cubicCentimeters(dimensions.value), evidenceSpan(evidenceSource, [pieces.evidence_text, dimensions.evidence_text])) : null);
  const volume = declaredVolume ?? (measuredVolume && Number.isFinite(measuredVolume.value)
    ? evidence({ amount: Number((measuredVolume.value / 1_000_000).toPrecision(12)), unit: "cbm" as const }, measuredVolume.evidence_text)
    : null);
  const chargeable_weight_kg = air && reconciliation?.conflict ? reportedChargeableWeight(packingSource)
    ?? airChargeableWeight(packingSource, evidenceSource, independentWeight, pieces, null, declaredVolume, null)
    : air && packed && totals ? evidence(Math.ceil(Math.max(totals.gross_weight_kg!, totals.volume_cbm! * 1e6 / 6000) * 100) / 100, totals.evidence_text)
    : air && !sizeMismatch && (!checkTotals || gross_weight)
    ? airChargeableWeight(packingSource, evidenceSource, gross_weight, pieces, dimensions, declaredVolume, groupedVolume) : null;
  const cargo_ready_date = textEvidence(shipment.match(readyDatePattern)) ?? sources.inheritedReadyDate
    ?? (amended ? null : textEvidence(subject.match(readyDatePattern)) ?? result.cargo_ready_date);
  const [scopedMail, ...scopedPacking] = scope.texts;
  const bodyCargoText = [subject && scopedMail.startsWith(subject) ? scopedMail.slice(subject.length) : scopedMail,
    ...scopedPacking].join("\n").replace(attachmentPageLabel, "");
  const bodyCargo = cargoMentions(bodyCargoText);
  const subjectCargo = cargoMentions(subject);
  const cargo = bodyCargo.length ? bodyCargo : subjectCargo;
  const source = bodyCargo.length ? bodyCargoText : subject;
  const lastCargo = cargo.at(-1);
  const special_cargo = lastCargo ? evidence(
    [...new Set(cargo.map(({ sentence }) => sentence))].join("\n"),
    source.slice(cargo[0].start, lastCargo.start + lastCargo.sentence.length),
  ) : result.special_cargo;
  const wirelessSource = bodyCargo.some(({ kind }) => kind === "wireless") ? bodyCargo : subjectCargo;
  const wirelessMentions = wirelessSource.filter(({ kind }) => kind === "wireless");
  const coveredWireless = (item: typeof wirelessMentions[number]) => cargo_items.some(row =>
    row.transport_tags?.includes("remote") && row.evidence.quote.includes(item.sentence));
  const fccEvidence = wirelessMentions.length ? wirelessMentions.find(item => !item.negated && !coveredWireless(item))
    : [...bodyCargo, ...subjectCargo].find(item => item.kind === "fcc" && !item.negated && !coveredWireless(item));
  const explicitNonDg = cargo.some(({ kind, negated }) => kind === "dg" && negated);
  const missingSpecialCargo = cargo.length
    ? !cargo.some(({ kind }) => kind === "battery" || kind === "magnetism") && !explicitNonDg
    : !special_cargo;
  const ocean = transport_mode?.value === "ocean";
  const dateEvidence = cargo_ready_date?.evidence_text ?? "";
  const numericDate = dateEvidence.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  const first = Number(numericDate?.[1]);
  const second = Number(numericDate?.[2]);
  const ambiguousFormat = first > 0 && second > 0 && first <= 12 && second <= 12 && first !== second;
  const ambiguousDate = cargo_ready_date && (numericDate
    ? ambiguousFormat || numericDate[3]?.length !== 4
    : /^(?:early|mid|late|next|today|tomorrow)\b/i.test(cargo_ready_date.value) || !/\b\d{4}\b/.test(dateEvidence));
  const usOcean = ocean && pod?.value.some((code) => code.startsWith("US"));
  const sentences = shipment.split(/(?<=[.!?])\s+|\r?\n/);
  const requestedSchedule = sentences.find((sentence) => /\brequested (?:departure|arrival|sailing)\b/i.test(sentence));
  const today = Date.parse(todayInChina.format(new Date()));
  const hasPastSchedule = requestedSchedule && [...requestedSchedule.matchAll(/\b(?:\d{4}-\d{2}-\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*\d{4})\b/gi)]
    .some(([date]) => Date.parse(date.includes("-") ? date : date + " UTC") < today);
  // shortcut: flag very low metric density; extend this check if other units need it.
  const packingMismatch = ocean && gross_weight?.value.unit === "kg" && volume?.value.unit === "cbm"
    && volume.value.amount >= 10 && gross_weight.value.amount / volume.value.amount <= 1
    ? sentences.find((line) => line.includes(gross_weight.evidence_text) && line.includes(volume.evidence_text))
    : undefined;
  const imperial = [gross_weight?.value.unit === "lb" && gross_weight.evidence_text,
    dimensions?.value.unit === "in" && dimensions.evidence_text,
    dimension_groups?.find(({ value }) => value.unit === "in")?.evidence_text, volume?.value.unit === "cft" && volume.evidence_text]
    .find((value): value is string => typeof value === "string");
  const checks: [boolean | null | undefined, InquiryMissingField][] = [
    [!transport_mode && !courierOnly && !parallel, "运输方式"], [service_options?.value.includes("air") && service_options.value.includes("courier") && !conflict, "空运或快递报价范围"],
    [!courierOnly && !doorDelivery && !exwRouteWithoutMode && (parallel ? laneTerminals.some((lane) => !lane.origin) : !pol), "起运港／机场"],
    [!courierOnly && !doorDelivery && !exwRouteWithoutMode && (parallel ? laneTerminals.some((lane) => !lane.destination) : !pod || requiresAirport), "目的港／机场"],
    [(courier || doorDelivery) && !conflict && (!deliveryAddress || incompleteAddress.test(deliveryAddress.value)), "派送地址"],
    [!commodity, "品名"],
    [!pieces && !(container && ocean && ocean_load?.value === "fcl"), "件数"], [!gross_weight, "总毛重及单位"],
    [(air || parallel || courierOnly || !!conflict || packing.needsConfirmation || ocean_load?.value === "lcl"
      || (!!dimension_groups && !groupedVolume))
      && (!packed || reconciliation?.conflict && reconciliation.rows.pieces !== pieces?.value) && !dimensions && !groupedVolume && !(packing.groupedByPallet && !!declaredVolume), "单件尺寸及单位"],
    [ocean && ocean_load?.value === "fcl" && !volume && !packing.needsConfirmation && !dimensions && !dimension_groups, "体积"],
    [ocean && !ocean_load, "整柜或拼箱"], [ocean && ocean_load?.value === "fcl" && (!container || container.value.unit_type.includes("待确认")), "箱型与箱量"],
    [!cargo_ready_date || ambiguousDate || !!hasPastSchedule, "明确的货好日"], [!incoterm, "贸易条款及交接地点"],
    [(incoterm?.value === "EXW" || courierOnly || doorDelivery)
      && (!pickup_location || incompleteAddress.test(pickup_location.value) || inheritedAreaOnly), "提货地址"],
    [!!stackConflict, "堆叠属性"],
    [!(packed && !cargo_items.length && review.commodity_clarity.status === "vague")
      && !cargo_items.some(item => item.transport_tags?.some(tag => tag === "motor" || tag === "remote"))
      && missingSpecialCargo && (air || parallel || !!fccEvidence), "无线、锂电池及磁性属性"], [usOcean && !isf_filer, "ISF 申报责任方"],
  ];
  const missing_fields = checks.filter(([missing]) => missing).map(([, label]) => label);

  const warnings: InquiryAnalysis["warnings"] = [...review.warnings];
  if (packed?.weight_reconciliation.conflict) warnings.push({ code: "packing_mismatch",
    message: "邮件、包装分项与附件总计有差异，请核对件数、毛重及体积后再确认报价。", evidence_text: [reconciliation?.mail?.evidence_text, totals?.evidence_text, reconciliation?.attachment?.evidence_text].filter(Boolean).join("\n") });
  if (lane.conflict) warnings.push({ code: "destination_conflict", message: "邮件与运输路线目的地不一致，请先核对目的机场。", evidence_text: lane.route![0] });
  if (lane.address && pod?.value.includes("JFK") && !lane.conflict) warnings.push({ code: "importer_address", message: "请确认收件方与美国实际进口方关系。", evidence_text: lane.address });
  if (pol?.value === "SZX" && incoterm?.value === "EXW" && /Nantong|Jiangsu|南通|江苏/i.test(mail)) warnings.push({
    code: "pickup_transfer", message: "请确认跨区提货至 " + [pol.value, ...flight.alternate_pols?.map(p => p.value) ?? []].join(" / ") + " 的国内接驳安排。", evidence_text: pol.evidence_text });
  if (sizeMismatch) {
    const declared = [
      independentCount && `${pieces!.value} 件`,
      declaredCbm && `${declaredCbm.toFixed(2)} cbm`,
    ].filter(Boolean).join(" / ");
    const evidenceParts = [groupEvidence, independentCount?.[0], declaredVolume?.evidence_text]
      .filter((item): item is string => Boolean(item && evidenceSource.includes(item)));
    warnings.push({
      code: "packing_mismatch",
      message: `明细合计 ${groupedPieces} 件 / ${calculatedCbm.toFixed(2)} cbm 与抬头 ${declared} 不一致，请核对实际出运件数及总体积后再报价。`,
      evidence_text: evidenceSpan(evidenceSource, evidenceParts),
    });
  }
  if (conflict) warnings.push({
    code: "transport_conflict", message: "邮件同时给出相互冲突的海运与空运要求。请先确认运输方式及适用班次。",
    evidence_text: conflict,
  });
  if (originOptions) warnings.push({
    code: "origin_options", message: "客户询价涉及多个起运机场，请分别核价：" + originOptions.codes.join(" / ") + "。",
    evidence_text: originOptions.evidence,
  });
  if (requiresAirport) warnings.push({
    code: "destination_area", message: "NYC 是纽约地区，请核实客户指定的到达机场，例如 JFK、EWR 或 LGA，再核价。",
    evidence_text: areaEvidence || null,
  });
  if (stackConflict) warnings.push({
    code: "stackability_conflict", message: "原文的可堆叠与不可堆叠描述相互冲突，请核对实际装载限制。",
    evidence_text: stackConflict,
  });
  if (packingMismatch) warnings.push({
    code: "packing_confirmation", message: "所报总毛重与总体积的比例很低，请核实件数和整票实测重量、体积及单位。",
    evidence_text: packingMismatch,
  });
  if (hasPastSchedule && requestedSchedule) warnings.push({
    code: "past_schedule", message: "原文所列拟订船期已有日期过期，请确认最新货好日和目标离港／到港日期。",
    evidence_text: requestedSchedule,
  });
  if (ambiguousDate && cargo_ready_date) warnings.push({
    code: "ambiguous_date", message: ambiguousFormat
      ? "日期可能使用 MM/DD 或 DD/MM，请用 YYYY-MM-DD 确认货好日。"
      : "货好日缺少明确的完整日期，请用 YYYY-MM-DD 确认。",
    evidence_text: cargo_ready_date.evidence_text,
  });
  if (imperial) warnings.push({
    code: "imperial_units", message: "核实原始单位后换算。1 lb = 0.45359237 kg，1 in = 2.54 cm，1 ft³ ≈ 0.0283168 m³。",
    evidence_text: imperial,
  });
  if (fccEvidence) warnings.push({
    code: "fcc", message: "按型号确认射频属性、FCC ID 或适用的设备授权，并向进口方核对标签和资料。",
    evidence_text: fccEvidence.sentence,
  });
  if (air) {
    warnings.push({
      code: "air_chargeable_weight", message: "此处泡重按 cm³ ÷ 6000 预估。计费重取总实重与总泡重较大值，逐件尺寸与进位按航司口径确认。",
      evidence_text: chargeable_weight_kg?.evidence_text ?? transport_mode.evidence_text,
    });
    if (!packed && !cargo_items.length) warnings.push({
      code: "battery_magnetism", message: "确认电池类型、Wh、装配方式及磁性。适用时提供 UN38.3 测试摘要和航司要求的磁检资料。",
      evidence_text: special_cargo?.evidence_text ?? commodity?.evidence_text ?? transport_mode.evidence_text,
    });
  }
  if (usOcean) warnings.push({
    code: "isf", message: "核对 ISF 10+2 的 ISF Importer 与申报代理，一般货物应在境外装船前 24 小时提交主要数据。",
    evidence_text: isf_filer?.evidence_text ?? pod?.evidence_text ?? null,
  });
  return { ...result, ...review, transport_mode, pol, pod, commodity, pickup_location, destination_location, stackable, service_options,
    ...flight, ...packed, ...(cargo_items.length && { cargo_items }),
    ocean_load, quote_requests, pieces, dimensions, dimension_groups, gross_weight, volume, chargeable_weight_kg,
    cargo_ready_date, special_cargo, missing_fields, warnings };
}

export function analyzeLocally(input: InquiryInput): InquiryAnalysis {
  const sources = inquirySources(input);
  const { current, subject, amended } = sources;
  const text = [subject, current].filter(Boolean).join("\n");
  const packingSource = scopedEvidence(commodityDocuments(sources)).texts.map(text => text.replace(attachmentPageLabel, "")).filter(Boolean).join("\n");
  const container = reportedContainer(amended ? current : text);
  const modeText = requestText(sources);
  const explicitAir = modeText.match(airRequest);
  const explicitOcean = modeText.match(oceanRequest)?.[0] ?? (!explicitAir ? container?.evidence_text : null);
  const air = explicitAir ?? (explicitOcean ? null : modeText.match(/\b(?:fly|LAX|SZX|HKG|JFK|PVG|ATL|DFW|MIA)\b/));
  const ocean = explicitOcean ?? (explicitAir ? null : modeText.match(/\b(?:ocean|Yantian|Savannah|Nansha)\b/i)?.[0]);
  const isAir = !!air && (!ocean || (air.index ?? 0) < modeText.indexOf(ocean));
  const transport_mode = isAir ? evidence("air" as const, air[0]) : ocean ? evidence("ocean" as const, ocean) : null;
  const pol = origin(text, isAir ? airOrigins : oceanOrigins);
  const pod = destinations(text, isAir ? airDestinations : oceanDestinations);
  const commodity = textEvidence(packingSource.match(genericCommodityPattern)) ?? fromMatch(
    packingSource.match(/(?:\b(?:comm(?:odity)?|description of goods|goods|materials?)|品名|货物名称)[ \t]*[:：](?:[ \t]*\r?\n[ \t]*|[ \t]*)([^,\r\n;，；]{2,100})/i),
    ([, name]) => stripHsSuffix(name).replace(/^(?:consign?ment[ \t]+)?\d[\d,]*[ \t]*[×x*][ \t]*/i, "")
      .replace(/\s*\((?:[^)]*(?:non[- ]?(?:hazardous|dangerous)|stackable)[^)]*)\)\s*$/i, "").trim(),
  ) ?? fromMatch(
    packingSource.match(/\bwe\s+(?:have|are\s+shipping)\s+[\d,]+\s+(?:cartons?|boxes|crates?)\s+of\s+([a-z][a-z0-9 /&()'-]{1,99})(?=,\s*[\d,.]+\s*(?:kgs?|lbs?)\b)/i),
    ([, name]) => name.trim(),
  );
  const pieces = /\b(?:the )?(?:two|three|four|several) groups\b/i.test(packingSource) ? null
    : fromMatch(preferredPackageCount(packingSource, shipmentPackageCounts(packingSource)), (m) => toCount(m[1]));
  const gross_weight = reportedWeight(packingSource, transport_mode?.value === "ocean" ? container : null);
  const volume = reportedVolume(packingSource);
  const incoterm = fromMatch(text.match(/\b(?:EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/i), (m) => m[0].toUpperCase());
  const specifiedService = current.match(/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+(?:flight|sailing)\b/i);
  const urgency = textEvidence(specifiedService
    ?? text.match(/\b(?:ASAP|as soon as possible|urgent|time-sensitive|next available (?:flight|sailing)|(?:deliver|arrive|arrival) by [^,\n;.]{2,45})\b/i));
  const isf_filer = textEvidence(text.match(/\b(?:our (?:US )?(?:customs )?broker|(?:the )?importer|we)\s+(?:will\s+)?(?:file|handle|submit|take care of)\s+(?:the\s+)?ISF(?:\s*10\s*\+\s*2)?/i));
  const additional_requirements = textEvidence(text.match(/\b(?:all[- ]in(?: rate| quote)?|(?:other|another|competing)\s+(?:forwarder|broker)\b[^.\r\n;]{0,110}|target(?:\s+(?:rate|budget))?\s+(?:is\s+)?(?:USD\s*|\$)[\d.,]+|please\s+beat\b[^.\r\n;]{0,70}|BCO arrangement)\b/i)
    ?? text.match(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?[ \t]+[a-z][a-z0-9-]{0,15}[ \t]+cut[ -]?off\b/i)
    ?? (ocean && !container ? text.match(containerType) : null));
  const customer = input.from ? evidence(input.from, input.from) : textEvidence(current.match(/^From:[ \t]*(.+)$/im));

  return completeInquiry(input, {
    transport_mode, pol, pod, customer, commodity, hs6_candidates: null, pieces, gross_weight, dimensions: null, volume, container,
    chargeable_weight_kg: null, cargo_ready_date: null, incoterm, urgency, isf_filer, special_cargo: null, additional_requirements,
    missing_fields: [], warnings: [],
  });
}
