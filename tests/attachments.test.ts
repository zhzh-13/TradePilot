import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import https from "node:https";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import test, { beforeEach } from "node:test";
import { deflateSync, inflateSync } from "node:zlib";
import { createJiti } from "jiti";
import type { AnalysisResult } from "../lib/desk-draft";

const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
});
const { POST } = await jiti.import<typeof import("../app/api/analyze/attachment/route")>("../app/api/analyze/attachment/route");
const { callAiVisionText } = await jiti.import<typeof import("../lib/ai-client")>("../lib/ai-client");
const { prepareAttachmentImage } = await jiti.import<typeof import("../lib/client-image")>("../lib/client-image");
const { applyZhipuVisionPresetConfig, emptyUserAiConfig, getUserAiHeaders, updateTextBaseUrlConfig, updateVisionBaseUrlConfig } =
  await jiti.import<typeof import("../lib/client-ai")>("../lib/client-ai");

beforeEach(() => {
  for (const name of ["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL", "OPENAI_VISION_MODEL", "VISION_MODEL",
    "OPENAI_VISION_API_KEY", "VISION_API_KEY", "OPENAI_VISION_BASE_URL", "VISION_BASE_URL"]) {
    delete process.env[name];
  }
});

function fixturePdf(pages: (string | null)[]) {
  const pageIds = pages.map((_, index) => 4 + index * 2);
  const imageId = 4 + pages.length * 2;
  const width = 2100, height = 300;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  pages.forEach((text, index) => {
    const scanned = text === null;
    const stream = scanned ? "q 600 0 0 300 0 0 cm /Scan Do Q" : `BT /F1 12 Tf 18 220 Td (${text}) Tj ET`;
    const resources = scanned ? `/XObject << /Scan ${imageId} 0 R >>` : "/Font << /F1 3 0 R >>";
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 300] /Contents ${pageIds[index] + 1} 0 R /Resources << ${resources} >> >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    );
  });
  if (pages.includes(null)) {
    const pixels = Buffer.alloc(width * height, 220);
    pixels.fill(30, 40 * width, 60 * width);
    const stream = deflateSync(pixels).toString("hex") + ">";
    objects.push(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/ASCIIHexDecode /FlateDecode] /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let output = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(output));
    output += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n `).join("\n")}\n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(output);
}

const endpoint = "http://localhost/api/analyze/attachment";
const cargo = "10 cartons, 1000 kg gross, 40 x 30 x 20 cm each.";
const txt = (text: string, name = "packing.txt") => new File([text], name, { type: "text/plain" });
const pdf = (pages: (string | null)[], name = "packing.pdf") => new File([fixturePdf(pages)], name, { type: "application/pdf" });
const image = (name = "packing.png") => new File([Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0a8AAAAASUVORK5CYII=", "base64",
)], name, { type: "image/png" });

function post(files: File[], text = "", manual?: Record<string, string>, headers?: HeadersInit) {
  const form = new FormData();
  form.append("text", text);
  for (const file of files) form.append("files", file);
  if (manual) form.append("manual_texts", JSON.stringify(manual));
  return POST(new Request(endpoint, { method: "POST", body: form, headers }));
}

async function analyze(files: File[], text?: string, manual?: Record<string, string>, headers?: HeadersInit) {
  const response = await post(files, text, manual, headers);
  assert.equal(response.status, 200);
  const result = await response.json() as AnalysisResult;
  assert.ok(result.attachment_results);
  return { ...result, attachment_results: result.attachment_results };
}

for (const [name, createFile] of [
  ["invalid magic", () => new File(["not an image"], "invalid.png", { type: "image/png" })],
  ["mismatched MIME", () => new File(["receipt"], "invalid.txt", { type: "image/png" })],
  ["binary file over 5 MiB", () => new File([Buffer.alloc(5 * 1024 * 1024 + 1)], "oversized.jpg", { type: "image/jpeg" })],
  ["text file over 2 MiB", () => new File([Buffer.alloc(2 * 1024 * 1024 + 1)], "oversized.txt")],
  ["NUL byte", () => txt("line\x00line")],
  ["invalid UTF-8", () => new File([new Uint8Array([0xc3, 0x28])], "invalid.txt")],
] as const) {
  test("rejects attachment with " + name, async () => {
    const { attachment_results } = await analyze([createFile()]);
    assert.equal(attachment_results[0].status, "rejected");
  });
}

test("blocks a fourth attachment", async () => {
  assert.equal((await post([txt("1"), txt("2"), txt("3"), txt("4")])).status, 400);
});

test("WeChat JPG aliases reach vision with the sniffed WebP or PNG MIME", async t => {
  process.env.OPENAI_VISION_MODEL = "synthetic-vision-model";
  process.env.OPENAI_VISION_API_KEY = "synthetic-vision-key";
  process.env.OPENAI_VISION_BASE_URL = "https://vision.example/v1";
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body));
    sent.push(payload.messages[0].content[1].image_url.url.split(";")[0]);
    return Response.json({ choices: [{ message: { content: cargo } }] });
  });
  const fixtures = [
    [new File([Buffer.from("RIFF\u001a\u0000\u0000\u0000WEBP")], "mmexport123.jpg", { type: "image/webp" }), "webp"],
    [new File([image()], "mmexport456.jpg", { type: "image/jpeg" }), "png"],
    [new File([image()], "mmexport789.jpg", { type: "application/octet-stream" }), "png"],
    [new File([image()], "photo", { type: "image/png" }), "png"],
  ] as const;
  for (const [file, format] of fixtures) {
    const { attachment_results: [result], analysis } = await analyze([file]);
    assert.equal(result.status, "parsed", result.note);
    assert.equal(result.kind, format);
    assert.match(result.note ?? "", /实际为/);
    assert.equal(analysis.pieces?.value, 10);
  }
  assert.deepEqual(sent, fixtures.map(([, format]) => "data:image/" + format));
});

test("empty WeChat files and detected phone formats can be completed manually", async t => {
  const upstream = t.mock.method(globalThis, "fetch");
  const empty = new File([], "mmexport-empty.jpg", { type: "image/jpeg" });
  const { attachment_results: [result] } = await analyze([empty]);
  assert.equal(result.status, "needs_manual_text");
  assert.match(result.note ?? "", /微信.*查看原图.*手动补录/);
  const { analysis, attachment_results: [manual] } = await analyze([empty], "", { "0": cargo });
  assert.equal(manual.source, "manual");
  assert.equal(analysis.pieces?.value, 10);
  for (const [format, bytes] of [
    ["gif", Buffer.from("GIF89a")],
    ["bmp", Buffer.from("BM")],
    ["heic", Buffer.from("\u0000\u0000\u0000\u0014ftypmif1\u0000\u0000\u0000\u0000heix")],
    ["avif", Buffer.from("\u0000\u0000\u0000\u0014ftypmif1\u0000\u0000\u0000\u0000avis")],
  ] as const) {
    const { attachment_results: [detected] } = await analyze([new File([bytes], "phone.jpg")]);
    assert.equal(detected.kind, format);
    assert.equal(detected.status, "needs_manual_text");
    assert.match(detected.note ?? "", /JPG 或 PNG.*手动补录/);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test("image MIME and filename cannot bypass signature validation", async () => {
  const files = [
    new File(["<html><script></script></html>"], "mmexport.jpg", { type: "image/jpeg" }),
    new File([Buffer.from([0, 1, 2, 3])], "photo.jpg", { type: "image/png" }),
    new File([pdf([cargo])], "document.jpg", { type: "application/octet-stream" }),
  ];
  const { attachment_results } = await analyze(files, "", { "0": cargo });
  assert.ok(attachment_results.every(file => file.status === "rejected" && /签名校验失败/.test(file.note ?? "")));
});

test("image content with a PDF extension is rejected with a rename hint", async t => {
  const upstream = t.mock.method(globalThis, "fetch");
  const files = [
    new File([image()], "wechat.pdf", { type: "image/png" }),
    new File([image()], "album.pdf", { type: "application/pdf" }),
    new File(["invalid content"], "broken.pdf", { type: "application/pdf" }),
  ];
  const { attachment_results: results } = await analyze(files, "", { "0": cargo });
  assert.ok(results.every(file => file.status === "rejected" && file.kind === "pdf"));
  for (const file of results.slice(0, 2)) {
    assert.equal(file.note, "该文件扩展名为 .pdf，但实际内容为图片，请改回 .jpg/.png 后重新上传。");
  }
  assert.equal(results[2].note, "文件内容签名校验失败。");
  assert.equal(upstream.mock.callCount(), 0);
});

test("browser prepares WebP as JPEG even when WeChat names it .jpg", async t => {
  const decoded: string[] = [];
  const encoded: { width: number; height: number; type: string; quality: number }[] = [];
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff]);
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toBlob(callback: (blob: Blob) => void, type: string, quality: number) {
      encoded.push({ width: this.width, height: this.height, type, quality });
      callback(new Blob([jpeg], { type }));
    },
  };
  for (const [name, value] of Object.entries({
    createImageBitmap: async (blob: Blob) => {
      decoded.push(blob.type);
      return { width: 4096, height: 2048, close() {} };
    },
    document: { createElement: () => canvas },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : Reflect.deleteProperty(globalThis, name));
  }
  const webp = Buffer.from("RIFF\u001a\u0000\u0000\u0000WEBP");
  for (const [name, type] of [["album.webp", "image/webp"], ["mmexport.jpg", "image/jpeg"]]) {
    const { file } = await prepareAttachmentImage(new File([webp], name, { type }));
    assert.equal(file.name, name.replace(/\.[^.]+$/, ".jpg"));
    assert.equal(file.type, "image/jpeg");
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), jpeg);
  }
  for (const file of [image(), new File([jpeg], "photo.jpg", { type: "image/jpeg" })]) {
    assert.equal((await prepareAttachmentImage(file)).file, file);
  }
  assert.deepEqual(decoded, ["image/webp", "image/webp"]);
  assert.deepEqual(encoded, Array(2).fill({ width: 2048, height: 1024, type: "image/jpeg", quality: 0.88 }));
});

test("blocks more than 10 MiB of attachments in one request", async () => {
  const size = 5 * 1024 * 1024;
  const binary = new File([Buffer.alloc(size)], "packing.pdf", { type: "application/pdf" });
  const response = await post([binary, binary, txt("extra")]);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /10 MB/);
});

test("extracts piece count, gross weight and dimensions from a text PDF with all APIs off", async () => {
  const { mode, analysis, attachment_results: [file] } = await analyze([pdf([cargo])]);
  assert.equal(mode, "demo");
  assert.equal(file.status, "parsed");
  assert.match(file.extracted_preview!, /第 1 页/);
  assert.equal(analysis.pieces?.value, 10);
  assert.deepEqual(analysis.gross_weight?.value, { amount: 1000, unit: "kg" });
  assert.deepEqual(analysis.dimensions?.value, { length: 40, width: 30, height: 20, unit: "cm" });
});

test("extracts and resizes an embedded scanned PDF image, then uses isolated BYOK vision", async t => {
  const sent: { endpoint: string; model: string; authorization: unknown; png: Buffer }[] = [];
  const upstream = t.mock.method(https, "request", (url: URL, options: https.RequestOptions,
    reply: (response: IncomingMessage) => void) => {
    const request = new EventEmitter();
    return Object.assign(request, { end(body: string) {
      const payload = JSON.parse(body);
      const dataUrl = payload.messages[0].content[1].image_url.url as string;
      assert.match(dataUrl, /^data:image\/png;base64,/);
      sent.push({ endpoint: url.href, model: payload.model, authorization: new Headers(options.headers as Record<string, string>).get("authorization"),
        png: Buffer.from(dataUrl.split(",")[1], "base64") });
      const response = Readable.from([Buffer.from(JSON.stringify({ choices: [{ message: { content: cargo } }] }))]);
      queueMicrotask(() => reply(Object.assign(response, { statusCode: 200 }) as IncomingMessage));
    } }) as unknown as ClientRequest;
  });
  syncBuiltinESMExports();
  t.after(() => { upstream.mock.restore(); syncBuiltinESMExports(); });
  const scan = pdf([null], "scan.pdf");
  const headers = {
    "X-User-LLM-Vision-Model": "glm-4v-flash", "X-User-LLM-Vision-Key": "synthetic-vision-key",
    "X-User-LLM-Vision-Base-URL": "https://vision.invalid/v1",
    "X-Real-IP": "192.0.2.217",
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const { attachment_results: [file], analysis } = await analyze([scan], "", undefined, headers);
    assert.equal(file.status, "parsed", file.note);
    assert.equal(file.source, "byok");
    assert.match(file.extracted_preview!, /第 1 页（扫描件视觉识别）/);
    assert.match(file.note!, /核对关键货况数字/);
    assert.equal(analysis.pieces?.value, 10);
    assert.equal(analysis.gross_weight?.value.amount, 1000);
    assert.deepEqual(analysis.dimensions?.value, { length: 40, width: 30, height: 20, unit: "cm" });
  }
  assert.equal(upstream.mock.callCount(), 2);
  const [{ endpoint, model, authorization, png }] = sent;
  assert.equal(endpoint, "https://vision.invalid/v1/chat/completions");
  assert.equal(model, "glm-4v-flash");
  assert.equal(authorization, "Bearer synthetic-vision-key");
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  assert.deepEqual([w, h], [1800, 257]);
  assert.ok(png.length <= 4.5 * 1024 * 1024);
  const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  assert.equal(rows.length, h * (1 + w * 3));
  assert.deepEqual([...rows.subarray(1, 4)], [220, 220, 220]);
});

test("embedded scans prompt for vision or manual entry when vision is missing, preserving mixed text pages", async t => {
  const outbound = t.mock.method(https, "request");
  const fetch = t.mock.method(globalThis, "fetch");
  const pure = await analyze([pdf([null])]);
  assert.equal(pure.attachment_results[0].status, "needs_manual_text");
  assert.equal(pure.attachment_results[0].source, "none");
  assert.match(pure.attachment_results[0].note!, /配置视觉模型.*一键填智谱免费视觉.*手动补录/);
  assert.equal(pure.analysis.pieces, null);
  const mixed = await analyze([pdf([cargo, null])]);
  assert.equal(mixed.attachment_results[0].status, "partial");
  assert.equal(mixed.attachment_results[0].source, "pdf");
  assert.equal(mixed.analysis.pieces?.value, 10);
  const manual = await analyze([pdf([null])], "", { "0": cargo });
  assert.equal(manual.attachment_results[0].source, "manual");
  assert.equal(manual.analysis.pieces?.value, 10);
  assert.equal(outbound.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("PDF vision only visits three scan pages and retains text when vision fails", async t => {
  process.env.OPENAI_VISION_BASE_URL = "https://vision.invalid/v1";
  process.env.OPENAI_VISION_MODEL = "glm-4v-flash";
  process.env.OPENAI_VISION_API_KEY = "synthetic-vision-key";
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message: { content: "Scanned packing details verified." } }] }));
  const extract = (...pages: (string | null)[]) => analyze([pdf(pages)], "", undefined, { "X-Real-IP": "192.0.2.218" });
  const electronic = await extract(cargo);
  assert.equal(electronic.attachment_results[0].source, "pdf");
  assert.equal(electronic.attachment_results[0].status, "parsed");
  assert.equal(fetch.mock.callCount(), 0);
  const long = await extract(null, null, null, null, cargo);
  assert.equal(long.attachment_results[0].status, "partial");
  assert.equal(long.attachment_results[0].source, "server");
  assert.match(long.attachment_results[0].note!, /前 3 个扫描页.*补录/);
  assert.match(long.attachment_results[0].extracted_preview!, /第 5 页/);
  assert.equal(fetch.mock.callCount(), 3);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  const mixed = await extract(cargo, null);
  assert.equal(mixed.attachment_results[0].status, "partial");
  assert.equal(mixed.attachment_results[0].source, "pdf");
  assert.match(mixed.attachment_results[0].note!, /HTTP 503.*补录/);
  assert.equal(mixed.analysis.pieces?.value, 10);
  const pure = await extract(null);
  assert.equal(pure.attachment_results[0].status, "needs_manual_text");
  assert.match(pure.attachment_results[0].note!, /HTTP 503.*补录/);
  const noImage = await extract("");
  assert.equal(noImage.attachment_results[0].status, "needs_manual_text");
  assert.match(noImage.attachment_results[0].note!, /没有可提取.*补录/);
  assert.equal(fetch.mock.callCount(), 5);
});

test("returns HTTP 200 with manual entry guidance for an image-only PDF with no usable text layer", async () => {
  const { attachment_results: [file], analysis } = await analyze([pdf([""])]);
  assert.equal(file.status, "needs_manual_text");
  assert.equal(file.source, "none");
  assert.equal(file.extracted_chars, 0);
  assert.ok(file.note);
  assert.equal(analysis.pieces, null);
});

test("marks a PDF with fewer than 20 non-whitespace characters for manual entry", async () => {
  const { attachment_results: [file] } = await analyze([pdf(["   Scan 123   "])]);
  assert.equal(file.status, "needs_manual_text");
});

test("retains a short electronic PDF page as evidence alongside longer text", async () => {
  const { attachment_results: [file], analysis } = await analyze([
    pdf(["The cartons are non-stackable for air freight.", "96 kg gross"]),
  ]);
  assert.equal(file.source, "pdf");
  assert.match(file.extracted_preview ?? "", /96 kg gross/);
  assert.deepEqual(analysis.gross_weight?.value, { amount: 96, unit: "kg" });
  assert.match(analysis.gross_weight?.evidence_text ?? "", /96 kg/);
});

test("retains readable PDF pages when some are blank, reading at most eight", async () => {
  const { attachment_results: [file], analysis } = await analyze([pdf([cargo, "", "", "", "", "", "", "", "SZX to JFK"])]);
  assert.equal(file.status, "partial");
  assert.equal(file.pages, 8);
  assert.equal(analysis.pieces?.value, 10);
  assert.equal(analysis.pod, null);
});

test("parses the message when the only configured model is text-only DeepSeek", async (t) => {
  process.env.OPENAI_API_KEY = "synthetic-text-key";
  process.env.OPENAI_MODEL = "deepseek-chat";
  const mock = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    assert.equal(typeof JSON.parse(String(init.body)).messages[1].content, "string");
    return new Response(null, { status: 503 });
  });
  const { attachment_results: [file], analysis } = await analyze([image()], cargo);
  assert.match(file.note!, /未配置视觉模型/);
  assert.equal(file.status, "needs_manual_text");
  assert.equal(analysis.pieces?.value, 10);
  assert.equal(mock.mock.callCount(), 1);
});

test("attachment-only TXT returns cargo and follow-up questions without treating its filename as a route", async () => {
  const { analysis, draft } = await analyze([txt(cargo, "Shanghai to LAX.txt")]);
  assert.equal(analysis.pieces?.value, 10);
  assert.equal(analysis.pol, null);
  assert.equal(analysis.pod, null);
  assert.match(draft.en, /origin port|pickup/i);
  assert.match(draft.en, /destination/i);
});

test("retrying the same attachment uses the same pieces, weight, dimensions and volume", async () => {
  const packing = txt(cargo + "\nTotal volume: 2 CBM.");
  const first = await analyze([packing]);
  const second = await analyze([packing]);
  assert.deepEqual(first.analysis, second.analysis);
  assert.equal(second.analysis.pieces?.value, 10);
  assert.equal(second.analysis.volume?.value.amount, 2);
});

for (const [request, service] of [["Please quote air freight from SZX to LAX.", "air"], ["Please quote courier to Chicago.", "courier"]] as const) {
  test("flags ocean packing-list conflict while retaining the " + service + " request", async () => {
    const { analysis } = await analyze([pdf(["Shipping by sea freight. " + cargo])], request);
    assert.equal(analysis.transport_mode, null);
    assert.deepEqual(analysis.service_options?.value, [service]);
    assert.match(analysis.warnings.find(({ code }) => code === "transport_conflict")?.evidence_text ?? "", /Shipping by sea/);
  });
}

test("applies manual text per file even when filenames match", async () => {
  const { attachment_results: files, analysis } = await analyze([image(), image()], "", { 1: cargo });
  assert.deepEqual(files.map(({ source }) => source), ["none", "manual"]);
  assert.equal(analysis.pieces?.value, 10);
});

test("keeps an uploaded same-PO packing list after quoted mail and ignores a different PO", async () => {
  const body = "Please quote air freight from SZX to DXB for PO TP-761.\n-----Original Message-----\n2 boxes, 28 kg.";
  const foreign = txt("PO TP-999\n--- Packing List ---\n15 cartons, GW 300 kg.", "unrelated.txt");
  const packing = txt("PO TP-761\n--- Packing List ---\nShipping by sea freight.\n4 cartons, NW 80 kg, GW 96 kg.");
  const { analysis } = await analyze([foreign, packing], body);
  assert.equal(analysis.transport_mode, null);
  assert.equal(analysis.pieces?.value, 4);
  assert.equal(analysis.gross_weight?.value.amount, 96);
  assert.ok(analysis.warnings.some(({ code }) => code === "transport_conflict"));
});

test("PDF page labels do not treat the filename as cargo size or mode", async () => {
  const { analysis } = await analyze([pdf([cargo], "55 cartons by sea.pdf")]);
  assert.equal(analysis.pieces?.value, 10);
  assert.equal(analysis.transport_mode, null);
});

test("reports attachment text omitted by the combined input limit", async () => {
  const { analysis, attachment_results: [file] } = await analyze([txt(cargo)], "x".repeat(20_000));
  assert.equal(file.status, "partial");
  assert.match(file.note ?? "", /20,000/);
  assert.equal(analysis.pieces, null);
});

test("desk keeps previews but excludes incomplete files until a manual correction", async () => {
  const long = txt(cargo + "\n" + "x".repeat(12_000));
  const submit = async (files: File[], manual?: string) => {
    const form = new FormData();
    form.set("text", "Please quote air freight to JFK.");
    form.set("compliance", "true");
    for (const file of files) form.append("files", file);
    if (manual) form.set("manual_texts", JSON.stringify({ 0: manual }));
    const response = await POST(new Request(endpoint, { method: "POST", body: form }));
    assert.equal(response.status, 200);
    return await response.json() as AnalysisResult;
  };
  const incomplete = await submit([long, pdf([cargo, null])]);
  assert.deepEqual(incomplete.attachment_results?.map(item => item.status), ["partial", "partial"]);
  for (const item of incomplete.attachment_results!) assert.match(item.extracted_preview!, /10 cartons/);
  assert.deepEqual(incomplete.compliance_texts, ["", ""]);
  assert.equal(incomplete.analysis.pieces, null);
  const fixed = await submit([long], "3 cartons, 12 kg gross.");
  assert.equal(fixed.attachment_results?.[0].source, "manual");
  assert.equal(fixed.analysis.pieces?.value, 3);
});

test("uses the server vision tuple for text-only BYOK and sends a canonical image data URL", async (t) => {
  process.env.OPENAI_VISION_MODEL = "synthetic-vision-model";
  process.env.OPENAI_VISION_API_KEY = "synthetic-vision-key";
  process.env.OPENAI_VISION_BASE_URL = "https://vision.example/v1";
  const sent: { url: string; key: string | null; format: unknown }[] = [];
  const timeout = t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    sent.push({ url, key: new Headers(init.headers).get("authorization"), format: payload.response_format });
    assert.equal(payload.model, "synthetic-vision-model");
    assert.equal(payload.max_tokens, 1024);
    assert.match(payload.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
    return Response.json({ choices: [{ message: { content: cargo } }] });
  });
  const request = new Request(endpoint, { headers: {
    "X-User-LLM-Key": "synthetic-user-key", "X-User-LLM-Base-URL": "https://byok.example/v1", "X-User-LLM-Model": "deepseek-chat",
  } });
  const result = await callAiVisionText({ request, mimeType: "image/png", image: Buffer.from([1]) });
  assert.deepEqual(timeout.mock.calls.map(call => call.arguments), [[25_000]]);
  assert.deepEqual(result, { ok: true, source: "server", text: cargo });
  assert.deepEqual(sent, [{ url: "https://vision.example/v1/chat/completions", key: "Bearer synthetic-vision-key", format: undefined }]);
});

test("requires a separate server vision key when the endpoint uses a different origin", async (t) => {
  process.env.OPENAI_API_KEY = "synthetic-text-key";
  process.env.OPENAI_BASE_URL = "https://text.example/v1";
  process.env.OPENAI_VISION_MODEL = "synthetic-vision-model";
  process.env.OPENAI_VISION_BASE_URL = "https://vision.example/v1";
  const fetch = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer synthetic-text-key");
    return Response.json({ choices: [{ message: { content: cargo } }] });
  });
  const imageRequest = { request: new Request(endpoint), mimeType: "image/png", image: Buffer.from([1]) };
  const crossProvider = await callAiVisionText(imageRequest);
  assert.equal(crossProvider.ok, false);
  assert.equal(fetch.mock.callCount(), 0);
  process.env.OPENAI_VISION_BASE_URL = "https://text.example/vision";
  const sameProvider = await callAiVisionText(imageRequest);
  assert.equal(sameProvider.ok, true);
  assert.equal(fetch.mock.callCount(), 1);
});

test("explicit custom BYOK vision model selects BYOK and preserves URL safety checks", async (t) => {
  process.env.OPENAI_VISION_MODEL = "server-vision";
  process.env.OPENAI_VISION_BASE_URL = "https://vision.example/v1";
  process.env.OPENAI_VISION_API_KEY = "synthetic-server-key";
  const serverFetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const request = new Request(endpoint, { headers: {
    "X-User-LLM-Key": "synthetic-user-key", "X-User-LLM-Base-URL": "http://127.0.0.1/v1",
    "X-User-LLM-Model": "deepseek-chat", "X-User-LLM-Vision-Model": "custom-vision",
  } });
  const result = await callAiVisionText({ request, mimeType: "image/png", image: Buffer.from([1]) });
  assert.equal(result.ok, false);
  assert.equal(result.source, "byok");
  assert.match(JSON.stringify(result), /HTTPS 公网/);
  assert.equal(serverFetch.mock.callCount(), 0);
});

test("rejects a vision response that echoes the synthetic credential", async (t) => {
  process.env.OPENAI_VISION_MODEL = "synthetic-vision-model";
  process.env.OPENAI_VISION_BASE_URL = "https://vision.example/v1";
  const key = "synthetic-vision-key";
  process.env.OPENAI_VISION_API_KEY = key;
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ message: { content: key } }] }));
  const { attachment_results: [file] } = await analyze([image()]);
  assert.equal(file.status, "needs_manual_text");
  assert.ok(!JSON.stringify(file).includes(key));
});

test("uses separate BYOK vision endpoint and key while main text provider stays DeepSeek", async (t) => {
  const sent: { url: string; key: string | null; model: string }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    sent.push({ url, key: new Headers(init.headers).get("authorization"), model: payload.model });
    return Response.json({ choices: [{ message: { content: cargo } }] });
  });
  const crossOriginWithoutKey = await callAiVisionText({
    request: new Request(endpoint, { headers: {
      "X-User-LLM-Key": "deepseek-key", "X-User-LLM-Base-URL": "https://api.deepseek.com/v1",
      "X-User-LLM-Model": "deepseek-flash", "X-User-LLM-Vision-Model": "glm-4v-flash",
      "X-User-LLM-Vision-Base-URL": "https://open.bigmodel.cn/api/paas/v4",
    } }),
    mimeType: "image/png", image: Buffer.from([1]),
  });
  assert.equal(crossOriginWithoutKey.ok, false);
  assert.equal(sent.length, 0);

  const separateVision = await callAiVisionText({
    request: new Request(endpoint, { headers: {
      "X-User-LLM-Key": "deepseek-key", "X-User-LLM-Base-URL": "https://api.deepseek.com/v1",
      "X-User-LLM-Model": "deepseek-flash", "X-User-LLM-Vision-Model": "glm-4v-flash",
      "X-User-LLM-Vision-Base-URL": "http://127.0.0.1/v1",
      "X-User-LLM-Vision-Key": "zhipu-free-key",
    } }),
    mimeType: "image/png", image: Buffer.from([1]),
  });
  assert.equal(separateVision.ok, false);
  assert.equal(separateVision.source, "byok");
  assert.match(JSON.stringify(separateVision), /HTTPS 公网/);
  assert.equal(sent.length, 0);
});

test("switching vision provider domain clears old synthetic key and sends only new key", async (t) => {
  const vendorA = {
    ...emptyUserAiConfig,
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    apiKey: "synthetic-deepseek-key",
    visionModel: "vendor-a-vl",
    visionBaseUrl: "https://vendor-a.example/v1",
    visionApiKey: "synthetic-vendor-a-key",
  };
  const preset = applyZhipuVisionPresetConfig(vendorA);
  assert.equal(preset.clearedKey, true);
  assert.equal(preset.config.visionBaseUrl, "https://open.bigmodel.cn/api/paas/v4");
  assert.equal(preset.config.visionModel, "glm-4v-flash");
  assert.equal(preset.config.visionApiKey, "");

  const seenAuth: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    seenAuth.push(new Headers(init.headers).get("authorization") ?? "");
    return Response.json({ choices: [{ message: { content: cargo } }] });
  });

  const beforeNewKey = await callAiVisionText({
    request: new Request(endpoint, { headers: getUserAiHeaders(preset.config) }),
    mimeType: "image/png", image: Buffer.from([1]),
  });
  assert.equal(beforeNewKey.ok, false);
  assert.equal(seenAuth.length, 0);

  const partial = updateVisionBaseUrlConfig({ ...preset.config, visionApiKey: "synthetic-zhipu-key" }, "https://", preset.boundOrigin);
  assert.equal(partial.clearedKey, false);
  assert.equal(partial.config.visionApiKey, "synthetic-zhipu-key");
  const manualSwitch = updateVisionBaseUrlConfig(partial.config, "https://vendor-b.example/v1", partial.boundOrigin);
  assert.equal(manualSwitch.clearedKey, true);
  assert.equal(manualSwitch.config.visionApiKey, "");

  const sameOrigin = updateVisionBaseUrlConfig(
    { ...manualSwitch.config, visionApiKey: "synthetic-vendor-b-key" },
    "https://vendor-b.example/v2",
    manualSwitch.boundOrigin,
  );
  assert.equal(sameOrigin.clearedKey, false);
  assert.equal(sameOrigin.config.visionApiKey, "synthetic-vendor-b-key");

  const clearedToMain = updateVisionBaseUrlConfig(sameOrigin.config, "", sameOrigin.boundOrigin);
  assert.equal(clearedToMain.clearedKey, true);
  assert.equal(clearedToMain.config.visionApiKey, "");

  const zhipuWithNewKey = { ...preset.config, visionApiKey: "synthetic-zhipu-key" };
  const headersForZhipu = getUserAiHeaders(zhipuWithNewKey);
  assert.equal(headersForZhipu["X-User-LLM-Vision-Base-URL"], "https://open.bigmodel.cn/api/paas/v4");
  assert.equal(headersForZhipu["X-User-LLM-Vision-Key"], "synthetic-zhipu-key");
  assert.ok(!JSON.stringify(headersForZhipu).includes("synthetic-vendor-a-key"));

  const vendorBLocalCheck = updateVisionBaseUrlConfig(zhipuWithNewKey, "https://vendor-b.example/v1", preset.boundOrigin);
  assert.equal(vendorBLocalCheck.clearedKey, true);
  const withoutVendorBKey = await callAiVisionText({
    request: new Request(endpoint, { headers: getUserAiHeaders(vendorBLocalCheck.config) }),
    mimeType: "image/png", image: Buffer.from([1]),
  });
  assert.equal(withoutVendorBKey.ok, false);
  assert.equal("reason" in withoutVendorBKey && withoutVendorBKey.reason, "vision_unconfigured");
  assert.equal(seenAuth.length, 0);
});

test("switching text provider clears only the text key bound to the previous origin", () => {
  const saved = {
    ...emptyUserAiConfig,
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-flash",
    apiKey: "synthetic-old-text-key",
    visionBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    visionModel: "glm-4v-flash",
    visionApiKey: "synthetic-independent-vision-key",
  };
  const sameOrigin = updateTextBaseUrlConfig(saved, "https://api.deepseek.com/other");
  assert.equal(sameOrigin.config.apiKey, saved.apiKey);
  const partial = updateTextBaseUrlConfig(sameOrigin.config, "https://", sameOrigin.boundOrigin);
  assert.equal(partial.boundOrigin, "https://api.deepseek.com");
  const switched = updateTextBaseUrlConfig(partial.config, "https://api.openai.com/v1", partial.boundOrigin);
  assert.equal(switched.clearedKey, true);
  assert.equal(switched.config.apiKey, "");
  assert.equal(switched.config.visionApiKey, saved.visionApiKey);
  assert.equal(getUserAiHeaders(switched.config)["X-User-LLM-Key"], undefined);

  const newConfig = { ...switched.config, model: "gpt-4o-mini", apiKey: "synthetic-new-text-key" };
  assert.equal(getUserAiHeaders(newConfig)["X-User-LLM-Base-URL"], "https://api.openai.com/v1");
  assert.equal(getUserAiHeaders(newConfig)["X-User-LLM-Key"], "synthetic-new-text-key");
});
