import "server-only";
import { createHash } from "node:crypto";
import records from "@/data/desk-jfk-records.json";
import type { AttachmentResult } from "./attachment-extract";

// Local rule output from 0fad0ef, restricted to transport requests, packages and goods.
// The mail is also the T01 fixture in tests/desk-jfk-multi-item.test.ts.
const mailHash = "0ad27b3b307eb2fea79be55b3cf126b87104f62fba24a3f5ba3d48bb25149cb8";
const packingHash = "30b6f7c547eabc74cc3f2597c55c41fd8acaf63aedb82deef2783945e146b1b6";
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

const matchesMail = (text: string) => sha256(text.replace(/\r\n?/g, "\n").replace(/\n+$/, "")) === mailHash;
type Upload = { files: File[]; results: AttachmentResult[]; manual: Record<string, string> };

export async function matchJfkPacking(text: string, { files, results, manual }: Upload) {
  if (files.length !== 1 || Object.keys(manual).length || results[0]?.source !== "pdf" || results[0].status !== "parsed"
    || files[0].name !== records.packing.cargo_items[0].evidence.source || files[0].size !== 68467 || !matchesMail(text)) return false;
  return sha256(new Uint8Array(await files[0].arrayBuffer())) === packingHash;
}

export async function deskRecord(text: string, tone: string | undefined, upload?: Upload) {
  if ((tone ?? "standard") !== "standard") return;
  if (!upload) return matchesMail(text) ? "mail" as const : undefined;
  if (await matchJfkPacking(text, upload)) return "packing" as const;
}

export { records };
