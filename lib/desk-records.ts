import "server-only";
import { createHash } from "node:crypto";
import records from "@/data/desk-jfk-records.json";
import { packingText } from "@/app/desk/demo-packing";
import type { AttachmentResult } from "./attachment-extract";
import { matchesJfkDemoMail, normalizeJfkMail } from "./jfk-demo-mail";
import { jfkOriginalMailSha256 as mailHash, jfkOriginalPdfSha256 as packingHash } from "./jfk-experience-evidence";

// Local rule output from 0fad0ef, restricted to transport requests, packages and goods.
// The mail is also the T01 fixture in tests/desk-jfk-multi-item.test.ts.
export { mailHash, packingHash };
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

export const matchesJfkMail = (text: string) => sha256(normalizeJfkMail(text)) === mailHash;
const matchesJfkInquiry = (text: string) => matchesJfkDemoMail(text) || matchesJfkMail(text);
export const matchesJfkPdf = (bytes: Uint8Array) => sha256(bytes) === packingHash;
type Upload = { files: File[]; results: AttachmentResult[]; manual: Record<string, string> };

export async function matchJfkPacking(text: string, { files, results, manual }: Upload) {
  if (files.length !== 1 || results[0]?.status !== "parsed" || Object.keys(manual).length || !matchesJfkInquiry(text)) return;
  const [file] = files;
  if (results[0].source === "pdf" && file.size === 68467 && file.name === records.packing.cargo_items[0].evidence.source) {
    if (matchesJfkPdf(new Uint8Array(await file.arrayBuffer()))) return "pdf" as const;
  }
  if (results[0].source === "text" && file.name === "TP-JFK-01_演示装箱单.txt"
    && file.size === Buffer.byteLength(packingText) && await file.text() === packingText) return "demo-text" as const;
}

export async function deskRecord(text: string, tone: string | undefined, upload?: Upload) {
  if ((tone ?? "standard") !== "standard" || !matchesJfkInquiry(text)) return;
  if (!upload) return "mail" as const;
  if ((await matchJfkPacking(text, upload)) === "pdf") return "packing" as const;
}

export { records };
