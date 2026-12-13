import { getFees, getRule, type FeeId, type Mode } from "./incoterms";

/** Supply an approved local record only. Never cast model output to this type. */
export interface QuoteScope {
  shipmentId: string;
  route: string;
  cargo: string;
  mode: Mode;
  term: string;
  version: string;
  date: string;
  conditionKey: string; // Includes handover point, service boundaries, weight class and cargo attributes.
}

export interface QuotedLine {
  id: FeeId;
  state: "quoted";
  sourceId: string;
  sourceText: string;
  conditions: string;
  eligibility: "verified" | "unknown" | "mismatch";
  currency: string;
  rate: string;
  unit: string;
  quantity: string;
  minimum: string | null; // null = verified no lower bound, not an unknown threshold
  validFrom?: string;
  validTo?: string;
}
type InputLine = QuotedLine | { id: FeeId; state: "included" | "excluded" | "pending" };
export interface ApprovedQuote {
  scope: QuoteScope;
  lines: readonly InputLine[];
}
export interface PricingOptions {
  historical?: boolean;
  /** Explicit same-quote exercise only. Never alters the saved quote. */
  cancelPickup?: boolean;
}

const scopeKeys: (keyof QuoteScope)[] = [
  "shipmentId", "route", "cargo", "mode", "term", "version", "date", "conditionKey",
];
const nonempty = (value: unknown): value is string => typeof value === "string" && !!value.trim();
function validDate(input: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) return false;
  const date = new Date(input + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === input;
}

// Keep exact decimal precision, including fractional weights and unit prices. Never infer FX or rounding.
const scale = BigInt(100000000);
const zero = BigInt(0);
function decimal(input: string): bigint | null {
  if (typeof input !== "string" || !/^\d{1,18}(?:\.\d{1,8})?$/.test(input)) return null;
  const [whole, fraction = ""] = input.split(".");
  return BigInt(whole) * scale + BigInt(fraction.padEnd(8, "0"));
}
function display(value: bigint, digits: number) {
  const raw = value.toString().padStart(digits + 1, "0");
  const tail = raw.slice(-digits).replace(/0+$/, "").padEnd(2, "0");
  return raw.slice(0, -digits) + "." + tail;
}

function priceLine(line: QuotedLine, date: string, historical: boolean) {
  if (![line.sourceId, line.sourceText, line.conditions, line.unit, line.currency].every(nonempty)
    || line.eligibility !== "verified" || !/^[A-Z]{3}$/.test(line.currency)) return null;
  const { validFrom: start, validTo: end } = line;
  if ((start !== undefined && (!validDate(start) || date < start))
    || (end !== undefined && (!validDate(end) || date > end))) return null;
  if ((!start || !end) && !historical) return null;
  const rate = decimal(line.rate);
  const quantity = decimal(line.quantity);
  const minimum = line.minimum === null ? zero : decimal(line.minimum);
  if (rate === null || rate <= zero || quantity === null || quantity <= zero || minimum === null) return null;
  const charged = quantity < minimum ? minimum : quantity;
  const amount = rate * charged;
  const basis = minimum > zero ? "max(" + line.quantity + ", " + line.minimum + ")" : line.quantity;
  return {
    amount,
    detail: { ...line, charged: display(charged, 8), amount: display(amount, 16),
      formula: basis + " × " + line.rate + " = " + display(amount, 16) + " " + line.currency,
      validity: start && end ? start + " 至 " + end : "有效期待核" },
  };
}

/**
 * No input for proposed/model-generated money. Recompute amounts from the matching approved record.
 * Keep returned private evidence in local review only; public exercises call without an approved record.
 */
export function evaluateQuote(scope: QuoteScope, approved?: ApprovedQuote, options: PricingOptions = {}) {
  const details: NonNullable<ReturnType<typeof priceLine>>["detail"][] = [];
  const totals = new Map<string, bigint>();
  const pending: FeeId[] = [];
  const omitted: { id: FeeId; reason: "included" | "excluded" | "cancelled" }[] = [];
  const historical = options.historical === true;
  const rule = getRule(scope.term, { mode: scope.mode });
  const airReview = historical && scope.mode === "air" && rule.term === "FOB";
  const allowed = getFees(scope.term, { mode: scope.mode }).map(row => row.id);
  const match = !!approved && scopeKeys.every(k => nonempty(scope[k]) && approved.scope[k] === scope[k])
    && ["sea", "air", "multimodal"].includes(scope.mode) && validDate(scope.date)
    && (rule.status === "standard" || airReview)
    && (!options.cancelPickup || (historical && rule.term === "EXW"
      && approved.lines.some(line => line.id === "pickup" && line.state === "quoted")));
  for (const id of allowed) {
    const lines = match ? approved.lines.filter(line => line.id === id) : [];
    const line = lines[0];
    // Conflicting/duplicate records are held for review instead of charging the first occurrence.
    if (lines.length !== 1 || !line || (airReview && id !== "freight")) {
      pending.push(id);
    } else if (options.cancelPickup && id === "pickup") {
      omitted.push({ id, reason: "cancelled" });
    } else if (line.state === "included" || line.state === "excluded") {
      omitted.push({ id, reason: line.state });
    } else {
      const result = line.state === "quoted" && priceLine(line, scope.date, historical);
      if (!result) { pending.push(id); continue; }
      const { detail, amount } = result;
      details.push(detail);
      totals.set(detail.currency, (totals.get(detail.currency) ?? zero) + amount);
    }
  }
  return {
    status: !details.length ? "待询" : historical ? "历史条件试算" : "已核项目小计",
    details, omitted, pending,
    subtotals: Array.from(totals, ([currency, amount]) => ({ currency, amount: display(amount, 16) })),
  } as const;
}
