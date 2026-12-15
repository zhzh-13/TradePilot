import reference from "../../data/freight-reference-kb.json";
import type { InquiryAnalysis } from "../../shared/schema";

type CargoItem = NonNullable<InquiryAnalysis["cargo_items"]>[number];
type Package = NonNullable<InquiryAnalysis["packages"]>[number];
type Totals = NonNullable<InquiryAnalysis["weight_reconciliation"]>["rows"];

const metal = "金属结构与紧固件";
const polymer = "塑料与橡胶配件";
const classifications: [RegExp, string, string, string?][] = [
  [/\b(?:alumin[ui]+m[- ]extrusi(?:on|ons)|extruded alumin[ui]+m|6063)\b|挤压铝|铝型材/i, metal, "挤压铝型材", "extrusion"],
  [/\b(?:screws?|bolts?|fasteners?|nuts?|washers?)\b|螺钉|螺栓/i, metal, "紧固件"],
  [/\b(?:EPDM|rubber|sealing strips?)\b|橡胶|密封条/i, polymer, "橡胶密封件"],
  [/\b(?:nylon|plastic|end caps?)\b|尼龙|塑料/i, polymer, "塑料配件"],
  [/\b(?:DC|AC|electric|servo|stepper|brushless)[ -]motors?\b|电机|马达/i, "机电驱动", "电机", "motor"],
  [/\b(?:wireless|RF|infrared|IR)[ -]remote(?:[ -]control(?:ler)?s?)?\b|无线遥控|红外遥控/i, "电子控制", "遥控器", "remote"],
];

export function cargoRows(sources: { name: string; text: string }[]) {
  const items = new Map<string, CargoItem>();
  const lineIds = new Set<string>();
  const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  for (const [documentIndex, source] of sources.entries()) {
    let page: number | undefined;
    let name = source.name;
    const lines = source.text.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      let quote = line.trim();
      const header = quote.match(/^\[附件[:：]\s*(.*?) · 第 (\d+) 页/);
      if (header) { name = header[1]; page = Number(header[2]); continue; }
      const row = quote.match(/^(?:((?!PKG|TOTAL)[A-Z]+-?\d+)|(?:item|line|row)\s*(?:no\.?|#)?\s*(\d+))[\s:：|.)-]+(.+?)\s+([\d,]+(?:\.\d+)?)\s*(pcs?|pieces?|rolls?|sets?|units?|pairs?|sheets?|件|卷|套)(?![a-z])(.*)$/i);
      if (!row) continue;
      const line_id = (row[1] ?? row[2]).toUpperCase();
      const continuation = lines[index + 1]?.trim();
      if (/^(?:no (?:batteries|magnets?)|infrared only|IR only|non-magnetic)\b/i.test(continuation ?? "")) quote += "\n" + continuation;
      const quantity = Number(row[4].replaceAll(",", ""));
      if (!(quantity > 0)) continue;
      const raw_name = row[3].split(/\s+(?=(?:for\b|origin\b|[a-z]?\d{1,5}[-\w]*\b))/i)[0];
      const identity = JSON.stringify([line_id, normalize(raw_name), quantity, normalize(row[5])]);
      if (items.has(identity)) continue;
      const item_key = lineIds.has(line_id) ? line_id + "@" + (documentIndex + 1) + ":" + (index + 1) : undefined;
      lineIds.add(line_id);
      const specs = row[3].slice(raw_name.length).trim();
      const origin = quote.match(/(?:\borigin\s*[:：]|\bmade in\b|原产国[:：]?)\s*([^,;.\n]+?)(?=\s+\d|[,;.\n]|$)/i)?.[1]?.trim() ?? null;
      const [, category, subcategory, tag] = classifications.find(([pattern]) => pattern.test(row[3])) ?? [null, "其他待确认", "待确认"];
      const transport_tags = tag ? [tag] : [];
      if (tag === "motor" && /non[- ]magnetic|no magnets?|无磁/i.test(quote)) transport_tags.push("non_magnetic");
      if (tag === "remote") {
        if (/no batter(?:y|ies)|batter(?:y|ies) (?:are )?not included|不含电池/i.test(quote)) transport_tags.push("no_battery");
        if (/(?:infrared|IR) only|仅红外/i.test(quote)) transport_tags.push("ir_only");
      }
      items.set(identity, { line_id, item_key, raw_name, specs: specs || undefined, quantity, unit: row[5], origin,
        category, subcategory, classification_source: "local", risk_status: tag ? "evidence_review" : "pending",
        transport_tags, evidence: { source: name, page, quote } });
    }
  }
  const rows = [...items.values()];
  const remotes = rows.filter(row => row.transport_tags?.includes("remote"));
  if (remotes.length === 1) {
    const notes = sources.flatMap(s => s.text.split(/\r?\n/)).filter(line =>
      /^\s*(?:(?:wireless )?remote (?:controllers?|controls?)\s*[:：-]|no batteries included\.|infrared only\.)/i.test(line)).join("\n");
    const tags = remotes[0].transport_tags!;
    if (/no batteries included/i.test(notes) && !tags.includes("no_battery")) tags.push("no_battery");
    if (/infrared only/i.test(notes) && !tags.includes("ir_only")) tags.push("ir_only");
  }
  return rows;
}

function packageRows(text: string) {
  const rows: Package[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^(?:PKG\s*([\w-]+)\s+(?:(\d+)\s+)?)?(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(cm|in)?\s*[-–—]?\s*(\d+(?:\.\d+)?)\s*(kg[s]?)?$/i);
    if (!match || !match[1] && (!match[8] || !match[6] && !/[-–—]/.test(match[0]))) continue;
    const [, package_no, cut, l, w, h, sizeUnit, kg] = match;
    const [length, width, height, gross_weight_kg] = [l, w, h, kg].map(Number);
    if (Math.min(length, width, height, gross_weight_kg) <= 0) continue;
    const unit = sizeUnit?.toLowerCase() === "in" ? "in" : "cm";
    const volume_cbm = length * width * height * (unit === "in" ? 2.54 ** 3 : 1) / 1e6;
    rows.push({ package_no, length, width, height, unit, gross_weight_kg, volume_cbm,
      reference_note: cut && /cut length\s*\(mm\)/i.test(text) ? "切长 " + cut + " mm" : undefined, evidence_text: match[0] });
  }
  return rows;
}

function totals(text: string): Totals | undefined {
  const evidence_text = text.match(/^[ \t]*(?:grand )?total\b[^\r\n]+/gim)?.join("\n");
  if (!evidence_text) return;
  const amount = (re: RegExp) => Number(evidence_text.match(re)?.[1]?.replaceAll(",", "")) || undefined;
  return { pieces: amount(/([\d,]+)\s*(?:packages?|pkgs?|ctns?|cartons?)/i),
    gross_weight_kg: amount(/([\d,.]+)\s*kgs?\b/i), volume_cbm: amount(/([\d.]+)\s*(?:cbm|m³)/i), evidence_text };
}

function independentTotals(mail: string): Totals | undefined {
  const rows = mail.split(/\r?\n/).filter(line => !/\d\s*[x×*]\s*\d\s*[x×*]\s*\d/.test(line));
  const count = rows.map(line => line.match(/\b([\d,]+)\s*(?:packages?|pkgs?|ctns?|cartons?|pallets?)\b(?![ \t]*(?:\/|per\b))/i)).find(Boolean);
  const gross = rows.map(line => line.match(/\b(?:gross(?:[ \t]+weight)?|g\.?w\.?)[ \t]*[:=]?[ \t]*([\d,.]+)[ \t]*kgs?\b(?![ \t]*(?:\/|per\b|each\b))/i)
    ?? line.match(/\b(?:packages?|pkgs?|ctns?|cartons?|pallets?)[ \t]*[,/;][ \t]*([\d,.]+)[ \t]*kgs?\b(?![ \t]*(?:\/|per\b|each\b|net\b))/i)).find(Boolean);
  const total = totals(mail);
  const number = (match?: RegExpMatchArray | null) => Number(match?.[1]?.replaceAll(",", "")) || undefined;
  if (!total && !count && !gross) return;
  return { pieces: total?.pieces ?? number(count), gross_weight_kg: total?.gross_weight_kg ?? number(gross),
    volume_cbm: total?.volume_cbm, evidence_text: [...new Set([total?.evidence_text, count?.[0], gross?.[0]].filter(Boolean))].join("\n") };
}

export function packageSummary(mail: string, documents: string[]) {
  // Prefer one package table, never concatenate the same packages across documents.
  const email = packageRows(mail);
  const packages = documents.map(packageRows).find(rows => rows.length) ?? email;
  if (!packages.length) return;
  const sum = (rows: Package[]): Totals => ({
    pieces: rows.length, gross_weight_kg: rows.reduce((n, row) => n + row.gross_weight_kg!, 0),
    volume_cbm: Number(rows.reduce((n, row) => n + row.volume_cbm, 0).toFixed(3)),
    evidence_text: rows.map(row => row.evidence_text).join("\n"),
  });
  const rows = sum(packages);
  const declared = independentTotals(mail) ?? (email.length ? sum(email) : undefined);
  const attachment = documents.map(totals).find(Boolean);
  const conflict = [declared, attachment, email.length ? sum(email) : undefined].some(value => value && (
    value.pieces && value.pieces !== rows.pieces || value.gross_weight_kg && Math.abs(value.gross_weight_kg - rows.gross_weight_kg!) > 0.01
    || value.volume_cbm && Math.abs(value.volume_cbm - rows.volume_cbm!) > 0.001));
  return { packages, weight_reconciliation: { mail: declared, rows, attachment, conflict } };
}

export function requestedFlightText(mail: string) {
  return mail.split(/[\r\n.!?;。！？；]+|\b(?:but|however|instead)\b|[,，]\s*(?=(?:please[ \t]+)?(?:send|quote|check|provide|include|skip|exclude)\b|请)|但是|但请/i)
    .filter(clause => !/\b(?:do\s+not|don['’]t|no\s+need|without|skip|exclude|not\s+needed)\b|不需要|不要|无需|不用|排除/i.test(clause))
    .join("\n");
}

export function flightRequest(mail: string) {
  const requested = requestedFlightText(mail);
  const carriers = new Map<string, NonNullable<InquiryAnalysis["requested_carriers"]>[number]>();
  const excluded = /^(?:DO|TO|IN|ON|OF|OR|AT|BY|AS|IF|IS|IT|NO|SO|UP|US|WE|EX|AN|MY|BE|ME|HE|AM|GO|KG|CM|PL)$/;
  for (const match of requested.matchAll(/\b(?:quote|check|via|airlines?|carriers?)\b[ \t:：-]*(?:(?:with|for|on|rates?|via|airlines?|carriers?)\s+)*([a-z\d]{2}\b(?:(?:[ \t]*[/,&+][ \t]*|[ \t]+(?:and|or)[ \t]+)[a-z\d]{2}\b)*)/gi)) {
    for (const code of match[1].toUpperCase().match(/\b[A-Z\d]{2}\b/g) ?? []) {
      if (!excluded.test(code) && /[A-Z]/.test(code) && !carriers.has(code)) carriers.set(code, { code, status: "requested", evidence_text: match[0] });
    }
  }
  const alternatives = new Map<string, { value: string; evidence_text: string }>();
  for (const match of requested.matchAll(/\b(?:check\s+options?\s+ex\s+([A-Z]{3})|ex\s+([A-Z]{3})\s+also)\b/gi)) {
    const value = (match[1] ?? match[2]).toUpperCase();
    if (airportCodes.has(value) && !alternatives.has(value)) alternatives.set(value, { value, evidence_text: match[0] });
  }
  const alternate_pols = [...alternatives.values()];
  const pickup_options = (["dedicated", "standard"] as const).flatMap(kind => {
    const label = kind === "dedicated" ? "专车提货" : "常规提货";
    const evidence_text = requested.match(new RegExp("(?:express rate with |general rate with )?" + kind + " pick[- ]?up", "i"))?.[0];
    return evidence_text ? [{ kind, label, evidence_text }] : [];
  });
  const routing_options = (["direct", "indirect", "flight_schedules"] as const).flatMap(value => {
    const evidence_text = requested.match(new RegExp("\\b" + (value === "flight_schedules" ? "flight schedules?" : value) + "\\b", "i"))?.[0];
    return evidence_text ? [{ value, evidence_text }] : [];
  });
  return { ...(carriers.size && { requested_carriers: [...carriers.values()] }), ...(alternate_pols.length && { alternate_pols }),
    ...(pickup_options.length && { pickup_options }), ...(routing_options.length && { routing_options }) };
}

// The KB flags individual airports that serve multi-airport cities too. Filter city codes themselves.
const airportCodes = new Set(reference.airports.map(airport => airport.iata)
  .filter(code => !/^(?:NYC|LON|PAR|TYO|CHI|WAS|MIL|ROM|STO|BJS)$/.test(code)));

export function shipmentRoute(mail: string, documents: string[]) {
  const request = mail.match(/\bPOD\s*[:：]\s*([A-Z]{3})\b/i)
    ?? mail.match(/\b(?:air (?:rates?|freight)|fly)(?:[ \t]+from[ \t]+[^.;\n]+?)?[ \t]+to[ \t]+([A-Z]{3})\b/i)
    ?? mail.match(/\bfrom[ \t]+[A-Z]{3}[ \t]+to[ \t]+([A-Z]{3})\b/i);
  const requested = request?.[1].toUpperCase();
  const pod = requested && airportCodes.has(requested) ? requested : undefined;
  const route = [mail, ...documents].join("\n").match(/^\s*shipping route\s*[:：]\s*(.+?)\s+to\s+([A-Z]{3})\b.*/im);
  const code = route?.[2].toUpperCase();
  const routePod = code && airportCodes.has(code) ? code : undefined;
  const conflict = !!(pod && routePod && pod !== routePod);
  const address = [mail, ...documents].join("\n").match(/^.*\b(?:Sharjah|Dubai|U\.?A\.?E\.?)\b.*$/im)?.[0];
  return { pod: pod ?? routePod, podEvidence: pod ? request?.[0] : route?.[0], route, conflict, address };
}
