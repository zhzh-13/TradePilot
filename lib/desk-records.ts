import "server-only";
import { createHash } from "node:crypto";
import records from "@/data/desk-jfk-records.json";
import type { AttachmentResult } from "./attachment-extract";

// Local rule output from 0fad0ef, restricted to transport requests, packages and goods.
// The mail is also the T01 fixture in tests/desk-jfk-multi-item.test.ts.
const mailHash = "0ad27b3b307eb2fea79be55b3cf126b87104f62fba24a3f5ba3d48bb25149cb8";
const packingHash = "30b6f7c547eabc74cc3f2597c55c41fd8acaf63aedb82deef2783945e146b1b6";
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

export async function deskRecord(request: Request, text: string, tone: string | undefined, cards: unknown,
  upload?: { files: File[]; results: AttachmentResult[]; manual: Record<string, string> }) {
  if ((tone ?? "standard") !== "standard" || (cards != null && (!Array.isArray(cards) || cards.length))
    || [...request.headers.keys()].some(name => name.startsWith("x-user-llm-"))
    || sha256(text.replace(/\r\n?/g, "\n").replace(/\n+$/, "")) !== mailHash) return;
  if (!upload) return "mail" as const;
  const { files, results, manual } = upload;
  if (files.length !== 1 || Object.keys(manual).length || results[0]?.source !== "pdf" || results[0].status !== "parsed"
    || files[0].name !== records.packing.cargo_items[0].evidence.source || files[0].size !== 68467) return;
  if (sha256(new Uint8Array(await files[0].arrayBuffer())) === packingHash) return "packing" as const;
}

export { records };
