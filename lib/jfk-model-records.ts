import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { z } from "zod";
import reviewedRecords from "@/data/desk-jfk-model-records.json";
import { packingText } from "@/app/desk/demo-packing";
import type { InquiryAnalysis } from "@/shared/schema";
import { mailHash, packingHash } from "./desk-records";

export const mailExcerpts = [
  "air rates to JFK",
  "ex HKG",
  "direct and indirect rates with flight schedules",
  "KJ and D0",
  "Express rate with dedicated pickup",
  "General rate with standard pickup",
  "Terms: Ex-Works (EXW)",
  "POD: JFK, New York, USA",
  "Nantong City, Jiangsu",
  "Commodity: Industrial frame parts and accessories",
  "127 x 55 x 115 CM - 147 kgs",
  "201 x 64 x 69 CM - 165 kgs",
  "Total: 2 packages / 312 kgs gross",
];
export const pdfExcerpts = packingText.split("\n");
export function verifiedExcerpts(text: string, excerpts: string[]) {
  const normalized = text.normalize("NFKC").replace(/\s+/g, " ");
  const folded = normalized.toLowerCase();
  const matches = excerpts.map(line => {
    const start = folded.indexOf(line.toLowerCase());
    return start < 0 ? "" : normalized.slice(start, start + line.length);
  });
  return matches.every(Boolean) ? matches : undefined;
}
export function jfkModelEvidence(mail: string[], pdf?: string[]) {
  return "MAIL (redacted evidence)\n" + mail.join("\n") +
    (pdf ? "\n\nPACKING LIST (redacted PDF evidence)\n" + pdf.join("\n") : "");
}

const category = z.enum(["金属结构与紧固件", "塑料与橡胶配件", "机电驱动", "电子控制", "其他待确认"]);
const numeric = (value: unknown) => typeof value === "string" && /^\s*\d+(?:\.\d+)?\s*$/.test(value) ? Number(value) : value;
const positive = z.preprocess(numeric, z.number().positive());
const upper = (value: string) => value.trim().toUpperCase();
const airMode = z.string().transform(value => value.trim().toLowerCase()).pipe(z.literal("air"));
const code = <T extends string>(expected: T) => z.string().transform(upper).pipe(z.literal(expected));
const commodityName = "Industrial frame parts and accessories";
const modelFields = z.strictObject({
  mode: airMode, destination: code("JFK"), incoterm: code("EXW"),
  origin: code("SZX").nullable(), alternateOrigin: code("HKG"),
  carriers: z.array(z.string().transform(upper)).length(2).refine(items => items.includes("KJ") && items.includes("D0")),
  commodity: z.string().trim().refine(name => name.toLowerCase() === commodityName.toLowerCase()),
  pieces: z.preprocess(numeric, z.literal(2)), grossKg: z.preprocess(numeric, z.literal(312)), volumeCbm: positive.nullable(),
  packages: z.array(z.strictObject({ lengthCm: positive, widthCm: positive, heightCm: positive, grossKg: positive })).length(2),
  goods: z.array(z.strictObject({
    line: z.string().transform(upper), name: z.string().trim(), quantity: positive, unit: z.string().trim().toLowerCase(), category,
  })).max(6),
});
type Fields = z.infer<typeof modelFields>;

export function checkJfkFields(stage: "mail" | "packing", data: unknown) {
  const parsed = modelFields.safeParse(data);
  if (!parsed.success) {
    const paths = [...new Set(parsed.error.issues.map(issue => issue.path[0])
      .filter(field => typeof field === "string" && Object.hasOwn(modelFields.shape, field)))];
    return { issue: paths.length ? paths.join("、") : "JSON 对象或额外字段" } as const;
  }
  const fields = parsed.data;
  const packages = [[127, 55, 115, 147], [201, 64, 69, 165]];
  if (!fields.packages.every(({ lengthCm, widthCm, heightCm, grossKg }, index) =>
    [lengthCm, widthCm, heightCm, grossKg].every((value, i) => value === packages[index][i]))) return { issue: "两件外包装的尺寸或分件毛重" } as const;
  if (stage === "mail") return fields.origin === null && fields.volumeCbm === null && !fields.goods.length
    ? { fields } : { issue: "仅邮件阶段的起飞机场、明确总方数或分项货品" } as const;
  if (fields.origin !== "SZX") return { issue: "箱单起飞机场" } as const;
  if (fields.volumeCbm !== 1.691) return { issue: "箱单明示的总方数" } as const;
  if (fields.goods.length !== 6) return { issue: "箱单商品行数" } as const;
  const names = [
    ["Aluminum extrusion profiles", 40, "pcs"], ["Stainless steel socket head screws", 100, "pcs"],
    ["Nylon end caps", 60, "pcs"], ["EPDM rubber sealing strips", 20, "rolls"],
    ["DC motors", 4, "pcs"], ["Wireless remote controllers", 6, "pcs"],
  ];
  const badRow = fields.goods.findIndex(({ line, name, quantity, unit }, index) => {
    const [expectedName, expectedQuantity, expectedUnit] = names[index];
    const normalizedUnit = unit.replace(/^(?:pc|piece|pieces)$/, "pcs").replace(/^roll$/, "rolls");
    return line !== "A" + (index + 1) || name.toLowerCase() !== String(expectedName).toLowerCase() ||
      quantity !== expectedQuantity || normalizedUnit !== expectedUnit;
  });
  return badRow < 0 ? { fields } : { issue: "箱单第 " + (badRow + 1) + " 行的货号、品名、数量或单位" } as const;
}

export function validatedJfkFields(stage: "mail" | "packing", data: unknown) {
  return checkJfkFields(stage, data).fields;
}

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const receipt = z.strictObject({
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9./:_-]{0,119}$/),
  receivedAt: z.iso.datetime(), inputSha256: digest, resultSha256: digest,
  providerReceiptSha256: digest,
});
const snapshot = z.strictObject({ receipt, fields: modelFields });
const pairSchema = z.strictObject({
  version: z.literal(1), source: z.literal("byok"), mailSha256: z.literal(mailHash), pdfSha256: z.literal(packingHash),
  mail: snapshot, packing: snapshot,
});
export type JfkModelRecord = { receipt: z.infer<typeof receipt>; fields: Fields };
export type JfkModelPair = z.infer<typeof pairSchema>;
export const modelRecordPath = () => process.env.TRADEPILOT_JFK_MODEL_RECORDS;

function validatePair(data: unknown) {
  const parsed = pairSchema.safeParse(data);
  if (!parsed.success) return;
  const pair = parsed.data;
  for (const stage of ["mail", "packing"] as const) {
    const { fields, receipt } = pair[stage];
    if (!validatedJfkFields(stage, fields) || sha256(JSON.stringify(fields)) !== receipt.resultSha256) return;
  }
  if (pair.mail.receipt.providerReceiptSha256 === pair.packing.receipt.providerReceiptSha256) return;
  return pair;
}

const reviewedPair = validatePair(reviewedRecords);

export async function readJfkModelPair() {
  const path = modelRecordPath();
  if (!path) return;
  try { return validatePair(JSON.parse(await readFile(path, "utf8"))); }
  catch { return; }
}

// Callers establish the full input and attachment match before looking up a receipt.
export async function findJfkModelRecord(stage: "mail" | "packing", mail: string, packing?: string, preferLocal = false) {
  const mailLines = verifiedExcerpts(mail, mailExcerpts);
  const packingLines = packing && verifiedExcerpts(packing, pdfExcerpts);
  if (!mailLines || (stage === "packing" && !packingLines)) return;
  const hash = sha256(jfkModelEvidence(mailLines, stage === "packing" ? packingLines || undefined : undefined));
  const local = preferLocal ? (await readJfkModelPair())?.[stage] : undefined;
  if (local?.receipt.inputSha256 === hash) return local;
  const reviewed = reviewedPair?.[stage];
  if (reviewed?.receipt.inputSha256 === hash) return reviewed;
}

export async function saveJfkModelPair(pair: JfkModelPair) {
  const path = modelRecordPath();
  if (!path) throw new Error("Missing local record path");
  const pending = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(pending, JSON.stringify(pair, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await rename(pending, path);
  } finally { await unlink(pending).catch(() => {}); }
}

export function applyJfkModelFields(local: InquiryAnalysis, stage: "mail" | "packing", record: JfkModelRecord) {
  const { fields } = record;
  const [air, hkg, , carriers, , , terms, destination, , commodity, row1, row2, totals] = mailExcerpts;
  const [pdfRow1, pdfRow2, pdfRoute, pdfTotals] = pdfExcerpts.slice(-4);
  const packing = stage === "packing";
  const localGoods = local.cargo_items ?? [];
  if (fields.goods.length !== localGoods.length) return;
  const cargoItems = fields.goods.map(row => {
    const source = localGoods.find(item => item.line_id === row.line && item.raw_name.toLowerCase() === row.name.toLowerCase());
    if (!source) return undefined;
    return { ...source, raw_name: row.name, quantity: row.quantity, unit: row.unit, category: row.category,
      classification_source: "ai" as const };
  });
  if (cargoItems.some(item => !item)) return;
  const evidence = <T>(value: T, evidence_text: string) => ({ value, evidence_text });
  return {
    ...local,
    transport_mode: evidence(fields.mode, air),
    pol: fields.origin ? evidence(fields.origin, pdfRoute) : null,
    pod: evidence([fields.destination], destination),
    incoterm: evidence(fields.incoterm, terms),
    alternate_pols: [evidence(fields.alternateOrigin, hkg)],
    requested_carriers: fields.carriers.map(code => ({ code, evidence_text: carriers, status: "requested" as const })),
    commodity: packing ? local.commodity : evidence(fields.commodity, commodity),
    pieces: evidence(fields.pieces, packing ? pdfTotals : totals),
    gross_weight: evidence({ amount: fields.grossKg, unit: "kg" as const }, packing ? pdfTotals : totals),
    volume: fields.volumeCbm ? evidence({ amount: fields.volumeCbm, unit: "cbm" as const }, pdfTotals) : local.volume,
    packages: fields.packages.map(({ lengthCm, widthCm, heightCm, grossKg }, i) => ({
      ...local.packages?.[i], length: lengthCm, width: widthCm, height: heightCm, unit: "cm" as const,
      gross_weight_kg: grossKg, volume_cbm: lengthCm * widthCm * heightCm / 1_000_000,
      evidence_text: (packing ? [pdfRow1, pdfRow2] : [row1, row2])[i],
    })),
    ...(packing && { cargo_items: cargoItems.filter(item => item !== undefined) }),
  } satisfies InquiryAnalysis;
}
