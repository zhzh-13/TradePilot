import type { AttachmentResult } from "./attachment-extract";
import { matchesJfkDemoMail, normalizeJfkMail } from "./jfk-demo-mail";

export const jfkOriginalMailSha256 = "0ad27b3b307eb2fea79be55b3cf126b87104f62fba24a3f5ba3d48bb25149cb8";
export const jfkOriginalPdfSha256 = "30b6f7c547eabc74cc3f2597c55c41fd8acaf63aedb82deef2783945e146b1b6";
const originalPdfNames = ["02_JFK_Packing_装箱单_修订版(1).pdf", "02_JFK_Packing_装箱单.pdf"];
export const isJfkOriginalPdfName = (name: string) => originalPdfNames.includes(name);

// The shipped, reviewed demo assets use separate fingerprints from the originals.
const demoMailSha256 = "71ae65d07897a04224b723f3249b583463015d087aa3b12cf279d94965bb2be7";
const demoPdfSha256 = "98f8773461738815232ed684f9ad3fdb3fa66323d88115a16c040013a2e8b457";
const packingTextSha256 = "ef00d4e2db2a4a0decabc034f32235fa51cdd73999ed53787bce19360468738f";
const demoPdfTextSha256 = "aa88bb3ed13af78896ea284a8402ebdbfd45a4acfbe9c60c635c26c4b0b3c845";

async function sha256(content: string | ArrayBuffer) {
  const input = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function matchesJfkExperienceMail(text: string) {
  if (matchesJfkDemoMail(text)) return true;
  const hash = await sha256(normalizeJfkMail(text.replace(/^\uFEFF/, "")));
  return hash === jfkOriginalMailSha256 || hash === demoMailSha256;
}

export async function matchesJfkExperiencePacking({ file, result, complianceText, manualText, restored, verifiedOriginalPdf }: {
  file: File; result?: AttachmentResult; complianceText?: string; manualText: string; restored?: boolean; verifiedOriginalPdf?: boolean;
}) {
  if (result?.status !== "parsed" || !complianceText || manualText.trim() || result.source === "manual") return false;
  if (!restored && result.source === "pdf") {
    const hash = await sha256(await file.arrayBuffer());
    return (hash === jfkOriginalPdfSha256 && isJfkOriginalPdfName(file.name)) || hash === demoPdfSha256;
  }
  if (result.source !== "text" && !restored) return false;
  // A restored session has only the full extracted text. Ignore the parser's page label, which contains the upload filename.
  const content = restored ? complianceText.replace(/^\[附件: [^\r\n]+\r?\n/, "") : complianceText;
  const hash = await sha256(content.normalize("NFKC").replace(/\s+/g, " ").trim());
  if (restored && hash === demoPdfTextSha256) return true;
  // The original PDF must have passed server verification before its bytes were discarded.
  return hash === packingTextSha256 && (result.source !== "pdf" || (verifiedOriginalPdf === true && isJfkOriginalPdfName(file.name)));
}
