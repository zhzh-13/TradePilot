import "server-only";

import { getDocumentProxy } from "unpdf";
import { callAiVisionText } from "./ai-client";
import { attachmentExtension, isImageUpload, isVisionImage, maxImageBytes, sniffImageKind, type ImageKind } from "./image-format";

const MAX_FILES = 3;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_BINARY_BYTES = maxImageBytes;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARS = 12_000;

export type AttachmentKind = "txt" | "eml" | "pdf" | ImageKind | "jpg" | "heif" | "unknown";
export type AttachmentStatus = "parsed" | "partial" | "needs_manual_text" | "rejected";
export type AttachmentResult = {
  name: string;
  kind: AttachmentKind;
  status: AttachmentStatus;
  pages?: number;
  extracted_chars: number;
  source: "text" | "pdf" | "byok" | "server" | "manual" | "none";
  extracted_preview?: string;
  note?: string;
};

export class AttachmentValidationError extends Error {}

type Extracted = { result: AttachmentResult; text: string };

function kindFor(name: string): AttachmentKind {
  const extension = attachmentExtension(name);
  return ["txt", "eml", "pdf", "png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif", "avif"].includes(extension)
    ? extension as AttachmentKind : "unknown";
}

function safeName(name: string) {
  return name.normalize("NFKC").replace(/[^\w.()\-\u4e00-\u9fff ]/g, "_").slice(0, 120) || "attachment";
}

function preview(text: string) {
  return text.replace(/\s+/g, " ").trim().slice(0, 600);
}

function textBytes(bytes: Buffer) {
  if (bytes.includes(0)) throw new AttachmentValidationError("文本附件含有无效的 NUL 字节。");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    throw new AttachmentValidationError("文本附件不是合法的 UTF-8。");
  }
}

function hasPrefix(bytes: Uint8Array, prefix: number[]) {
  return prefix.every((value, index) => bytes[index] === value);
}

function validMime(kind: AttachmentKind, mime: string, image: boolean) {
  if (!mime || mime === "application/octet-stream") return true;
  if (image) return mime.startsWith("image/");
  if (kind === "txt") return mime === "text/plain";
  if (kind === "eml") return mime === "message/rfc822" || mime === "text/plain";
  if (kind === "pdf") return mime === "application/pdf";
  return false;
}

async function extractPdf(bytes: Buffer, name: string): Promise<Extracted> {
  const document = await getDocumentProxy(bytes, { verbosity: 0, useWasm: false });
  const totalPages = document.numPages;
  const pageCount = Math.min(totalPages, 8);
  const pages: string[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) {
        if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
        if (text.length >= MAX_TEXT_CHARS) break;
      }
      pages.push(text.slice(0, MAX_TEXT_CHARS).trim());
    }
  } finally {
    await document.loadingTask.destroy();
  }
  const count = pages.join("").replace(/\s/g, "").length;
  const partial = pages.some((page) => !page) || totalPages > pageCount;
  const status = count < 20 ? "needs_manual_text" : partial ? "partial" : "parsed";
  const text = status === "needs_manual_text" ? "" : pages.flatMap((value, index) => value
    ? [`[附件: ${name} · 第 ${index + 1} 页]\n${value}`] : []).join("\n\n").slice(0, MAX_TEXT_CHARS);
  return {
    text,
    result: {
      name, kind: "pdf", status, pages: pageCount, extracted_chars: count < 20 ? 0 : count, source: count < 20 ? "none" : "pdf",
      ...(text && { extracted_preview: preview(text) }),
      ...(status !== "parsed" && { note: status === "partial" ? "部分页面无文字层或超过前 8 页范围，请补录缺失内容。" : "PDF 文字层过少，可能是扫描件，请手动补录。" }),
    },
  };
}

async function extractOne(file: File, request: Request, manualText: string | undefined): Promise<Extracted> {
  const name = safeName(file.name);
  let kind = kindFor(file.name);
  const image = isImageUpload(file);
  const isText = kind === "txt" || kind === "eml";
  const limit = isText ? MAX_TEXT_BYTES : MAX_BINARY_BYTES;
  const rejected = (note: string): Extracted => ({
    text: "", result: { name, kind, status: "rejected", extracted_chars: 0, source: "none", note },
  });
  const manualNeeded = (note: string): Extracted => ({
    text: "", result: { name, kind, status: "needs_manual_text", extracted_chars: 0, source: "none", note },
  });
  const parsed = (value: string, source: AttachmentResult["source"], note?: string): Extracted => {
    const text = value.trim().slice(0, MAX_TEXT_CHARS);
    return { text, result: { name, kind, status: "parsed", extracted_chars: text.length, source, extracted_preview: preview(text), note } };
  };
  if (kind === "unknown" && !image) return rejected("仅支持 PDF、常见图片、TXT 和 EML。");
  if (file.size > limit) return rejected(`单文件超过 ${limit / 1024 / 1024} MB 限制。`);
  const mime = file.type.split(";")[0].trim().toLowerCase();
  if (kind !== "pdf" && !validMime(kind, mime, image)) return rejected("文件类型与扩展名不匹配。");
  const manual = () => parsed(manualText!, "manual", "已采用本次手动补录文本。");
  if (image && !file.size) return manualText?.trim() ? manual()
    : manualNeeded("图片为空。请在微信中点「查看原图」后重新保存上传，或直接手动补录。");
  const bytes = Buffer.from(await file.arrayBuffer());
  if (isText) {
    try { return parsed(textBytes(bytes), "text"); }
    catch (error) {
      if (error instanceof AttachmentValidationError) return rejected(error.message);
      throw error;
    }
  }
  if (!image) {
    if (!hasPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
      return rejected(sniffImageKind(bytes)
        ? "该文件扩展名为 .pdf，但实际内容为图片，请改回 .jpg/.png 后重新上传。"
        : "文件内容签名校验失败。");
    }
    if (!validMime(kind, mime, image)) return rejected("文件类型与扩展名不匹配。");
    if (manualText?.trim()) return manual();
    try { return await extractPdf(bytes, name); }
    catch { return manualNeeded("无法读取 PDF 文字层，请检查文件或手动补录。"); }
  }
  const actual = sniffImageKind(bytes);
  if (!actual) return rejected("文件内容签名校验失败。");
  const renamed = kind !== actual && !(kind === "jpg" && actual === "jpeg");
  kind = actual;
  if (manualText?.trim()) return manual();
  if (!isVisionImage(actual)) return manualNeeded("检测到 " + actual.toUpperCase() + " 图片。请转成 JPG 或 PNG 后重传，或直接手动补录。");
  const vision = await callAiVisionText({ request, mimeType: "image/" + actual, image: bytes });
  if (!vision.ok) return manualNeeded("reason" in vision
    ? "当前未配置视觉模型，请在 API 设置中填写视觉模型或手动补录。" : vision.error + " 请重试或手动补录。");
  return parsed(vision.text, vision.source, renamed ? "检测到实际为 " + actual.toUpperCase() + " 图片，已自动按真实格式解析。" : undefined);
}

export async function extractAttachments(files: File[], request: Request, manualTexts: Record<string, string> = {}) {
  if (files.length > MAX_FILES) throw new AttachmentValidationError("单次最多 3 个附件。");
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > MAX_TOTAL_BYTES) throw new AttachmentValidationError("附件总大小不能超过 10 MB。");
  return Promise.all(files.map((file, index) => extractOne(file, request,
    Object.hasOwn(manualTexts, index) ? manualTexts[index] : Object.hasOwn(manualTexts, file.name) ? manualTexts[file.name] : undefined)));
}

export const attachmentLimits = { MAX_FILES, MAX_TEXT_BYTES, MAX_BINARY_BYTES, MAX_TOTAL_BYTES, MAX_TEXT_CHARS } as const;
