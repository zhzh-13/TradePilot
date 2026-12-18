import "server-only";

import { deflateSync } from "node:zlib";
import { extractImages, getDocumentProxy } from "unpdf";
import { callAiVisionText, hasAiVisionConfig } from "./ai-client";
import { attachmentExtension, isImageUpload, isVisionImage, maxImageBytes, sniffImageKind, type ImageKind } from "./image-format";

const MAX_FILES = 3;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_BINARY_BYTES = maxImageBytes;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARS = 12_000;
const truncatedNote = "提取内容超过 12,000 字符，请精简后重新上传或补录完整货况。";
const MAX_PDF_PAGES = 8;
const MAX_SCAN_PAGES = 3;
const MIN_PAGE_CHARS = 20;
const scanUnconfigured = "PDF 文字层过少，可能是扫描件。请在 API 设置中配置视觉模型（可点「一键填智谱免费视觉」）后重试，或直接手动补录。";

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

function pngChunk(type: string, data: Uint8Array) {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4, "ascii");
  chunk.set(data, 8);
  let crc = -1;
  for (const byte of chunk.subarray(4, 8 + data.length)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((~crc) >>> 0, 8 + data.length);
  return chunk;
}

function scanPng({ data, width, height }: Awaited<ReturnType<typeof extractImages>>[number], maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.max(1, Math.floor(width * scale));
  const h = Math.max(1, Math.floor(height * scale));
  const stride = 1 + w * 3;
  const rows = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const sourceRow = Math.floor(y * height / h) * width;
    for (let x = 0; x < w; x++) {
      const from = (sourceRow + Math.floor(x * width / w)) * 4;
      const to = y * stride + 1 + x * 3;
      const alpha = data[from + 3] / 255;
      for (let channel = 0; channel < 3; channel++) rows[to + channel] = Math.round(255 + (data[from + channel] - 255) * alpha);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(rows)), pngChunk("IEND", Buffer.alloc(0))]);
}

async function extractPdf(bytes: Buffer, name: string, request: Request): Promise<Extracted> {
  const document = await getDocumentProxy(new Uint8Array(bytes), {
    verbosity: 0, useWasm: false, isOffscreenCanvasSupported: false, isImageDecoderSupported: false, maxImageSize: 16_000_000,
  });
  const totalPages = document.numPages;
  const pageCount = Math.min(totalPages, MAX_PDF_PAGES);
  const pages: string[] = [];
  const scans: number[] = [];
  const recognized = new Set<number>();
  const notes = new Set<string>();
  let source: AttachmentResult["source"] = "pdf";
  try {
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) {
        if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
        if (text.length >= MAX_TEXT_CHARS) break;
      }
      text = text.slice(0, MAX_TEXT_CHARS).trim();
      if (text.replace(/\s/g, "").length < MIN_PAGE_CHARS) scans.push(pageNumber);
      pages.push(text);
    }
    if (scans.length && !hasAiVisionConfig(request)) notes.add(scanUnconfigured);
    else if (scans.length) {
      for (const pageNumber of scans.slice(0, MAX_SCAN_PAGES)) {
        try {
          const images = await extractImages(document, pageNumber, { format: "rgba" });
          const main = images.filter(({ width, height }) => width >= 120 && height >= 120 && width * height >= 40_000)
            .sort((a, b) => b.width * b.height - a.width * a.height)[0];
          if (!main) {
            notes.add("部分扫描页没有可提取的主图，请手动补录。");
            continue;
          }
          let image = scanPng(main, 1800);
          if (image.length > 4.5 * 1024 * 1024) image = scanPng(main, 1200);
          const vision = await callAiVisionText({ request, mimeType: "image/png", image });
          if (!vision.ok) {
            if ("reason" in vision && vision.reason === "vision_unconfigured") {
              notes.add(scanUnconfigured);
              break;
            }
            notes.add("扫描页视觉识别未完成。" + vision.error + " 请重试或手动补录。");
            continue;
          }
          const textLayer = pages[pageNumber - 1];
          const combined = vision.text.includes(textLayer) ? vision.text : textLayer + "\n" + vision.text;
          pages[pageNumber - 1] = combined.slice(0, MAX_TEXT_CHARS);
          recognized.add(pageNumber);
          source = vision.source;
        } catch {
          notes.add("部分扫描页图片无法提取，请手动补录或重新上传。");
        }
      }
      if (scans.length > MAX_SCAN_PAGES) notes.add("每份 PDF 最多识别前 3 个扫描页，请补录其余页。");
    }
  } finally {
    await document.loadingTask.destroy();
  }
  if (totalPages > pageCount) notes.add("只读取前 8 页，请补录其余页。");
  if (recognized.size) notes.add("已自动通过视觉模型识别扫描 PDF 内容，请核对关键货况数字。");
  const count = pages.join("").replace(/\s/g, "").length;
  const insufficient = count < MIN_PAGE_CHARS && !recognized.size;
  const combined = insufficient ? "" : pages.flatMap((value, index) => {
    const pageNumber = index + 1;
    const scan = recognized.has(pageNumber) ? "（扫描件视觉识别）" : "";
    return value ? [`[附件: ${name} · 第 ${pageNumber} 页${scan}]\n${value}`] : [];
  }).join("\n\n");
  const text = combined.slice(0, MAX_TEXT_CHARS);
  if (combined.length > text.length) notes.add(truncatedNote);
  const incomplete = scans.some(page => !recognized.has(page)) || totalPages > pageCount || combined.length > text.length;
  const status = insufficient ? "needs_manual_text" : incomplete ? "partial" : "parsed";
  return {
    text,
    result: {
      name, kind: "pdf", status, pages: pageCount, extracted_chars: insufficient ? 0 : count, source: insufficient ? "none" : source,
      ...(text && { extracted_preview: preview(text) }),
      ...(notes.size > 0 && { note: [...notes].join(" ") }),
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
    const content = value.trim();
    if (!content) return manualNeeded("未提取到文字，请手动补录或重新上传。");
    const text = content.slice(0, MAX_TEXT_CHARS);
    const truncated = text.length < content.length;
    return { text, result: { name, kind, status: truncated ? "partial" : "parsed", extracted_chars: text.length,
      source, extracted_preview: preview(text), note: truncated ? truncatedNote : note } };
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
    try {
      const text = textBytes(bytes);
      return manualText?.trim() ? manual() : parsed(text, "text");
    }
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
    try { return await extractPdf(bytes, name, request); }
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
