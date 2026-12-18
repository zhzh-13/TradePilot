import { matchJfkPacking, matchesJfkMail } from "@/lib/desk-records";
import { matchesJfkDemoMail, normalizeJfkMail } from "@/lib/jfk-demo-mail";
import { findJfkModelRecord, jfkModelEvidence, mailExcerpts, pdfExcerpts, verifiedExcerpts } from "@/lib/jfk-model-records";
import { JFK_CASE_ID } from "@/lib/jfk-training";
import { z } from "zod";
import { extractAttachments, attachmentLimits, AttachmentValidationError } from "@/lib/attachment-extract";
import { parseCustomKnowledgeCards } from "@/lib/knowledge-rag";
import { analyzeInquiry, replyToneSchema } from "@/lib/llm";
import { analyzeLocally } from "@/lib/rules/inquiry-check";
import { draftInquiryReply } from "@/lib/rules/inquiry-reply";
import { buildPrecheck } from "@/lib/rules/compliance-precheck";
import { InquiryInputSchema } from "@/shared/schema";

const MAX_INPUT = 20_000;
const MAX_REQUEST_BYTES = attachmentLimits.MAX_TOTAL_BYTES + 512 * 1024;
const fields = z.tuple([z.string().max(MAX_INPUT), replyToneSchema, z.string().optional()]);
const manualSchema = z.record(z.string(), z.string().max(attachmentLimits.MAX_TEXT_CHARS));

function parseManual(value: string) {
  try { return manualSchema.safeParse(JSON.parse(value)).data; } catch { return undefined; }
}

export async function POST(request: Request) {
  const respond = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  const tooLarge = () => respond({ error: "附件表单超过大小限制。" }, 413);
  const contentType = request.headers.get("content-type") ?? "";
  if (!request.body || !/^multipart\/form-data\s*;/i.test(contentType)) return respond({ error: "附件表单无效。" }, 400);
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) return tooLarge();
  let received = 0;
  let exceeded = false;
  const body = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > MAX_REQUEST_BYTES) {
        exceeded = true;
        controller.error(new Error("Attachment request too large"));
      } else controller.enqueue(chunk);
    },
  }));
  let form: FormData;
  try { form = await new Response(body, { headers: { "Content-Type": contentType } }).formData(); }
  catch { return exceeded ? tooLarge() : respond({ error: "附件表单无效。" }, 400); }
  const parsed = fields.safeParse([form.get("text") ?? "", form.get("tone") ?? "standard", form.get("manual_texts") ?? undefined]);
  const files = form.getAll("files");
  if (!parsed.success || !files.every((file) => typeof file !== "string")) {
    return respond({ error: "请检查正文长度（最多 20,000 字符）、回复语气及附件表单。" }, 400);
  }
  const [text, tone, manual = "{}"] = parsed.data;
  const manualTexts = parseManual(manual);
  if (!manualTexts) return respond({ error: "手动补录格式无效或超过 12,000 字符。" }, 400);
  if (!text.trim() && !files.length) return respond({ error: "请填写询盘或选择附件。" }, 400);

  try {
    const extracted = await extractAttachments(files, request, manualTexts);
    const compliance = form.get("compliance") === "true";
    let assembled = text.trim();
    const attachment_results = extracted.map(({ text: value, result }) => {
      if (!value || (compliance && result.status !== "parsed")) return result;
      const heading = `${assembled ? "\n\n" : ""}--- Attachment: ${result.name} ---\n`;
      const available = MAX_INPUT - assembled.length - heading.length;
      if (value.length <= available) {
        assembled += heading + value;
        return result;
      }
      const lastFullLine = available > 0 ? value.lastIndexOf("\n", available) : -1;
      if (!compliance && lastFullLine > 0) assembled += heading + value.slice(0, lastFullLine);
      return { ...result, status: "partial" as const, note: "正文与提取文字合计超过 20,000 字符。请缩短正文或附件后重新解析。" };
    });
    // Partial extracts are available for review, not as verified cargo evidence.
    const complianceTexts = extracted.map(({ text: value }, index) => attachment_results[index].status === "parsed" ? value : "");
    if (!assembled) {
      const analysis = analyzeLocally({ body: "" });
      return respond({ mode: "demo", analysis, risk: { level: "low", findings: [] },
        draft: draftInquiryReply(analysis), draft_source: "local", draft_sources: { en: "local", zh: "local" }, ai_insights: null, attachment_results, ...(compliance && { compliance_texts: complianceTexts }) });
    }
    // Read mail headers only from the user's message. Attachment headers remain cargo evidence.
    const heading = /^(From|Reply-To|Subject):([^\r\n]*)\r?\n?/i;
    const mail: Record<string, string> = {};
    let message = assembled;
    for (let line = message.match(heading); line; line = message.match(heading)) {
      mail[line[1].toLowerCase()] ??= line[2].trim();
      message = message.slice(line[0].length);
    }
    const input = InquiryInputSchema.parse({
      body: message.trim() ? message.replace(/^\r?\n/, "") : assembled,
      from: mail.from || undefined, reply_to: mail["reply-to"] || undefined, subject: mail.subject || undefined,
    });
    const customCardsRaw = form.get("knowledge_cards");
    let customCards: ReturnType<typeof parseCustomKnowledgeCards> = [];
    if (typeof customCardsRaw === "string" && customCardsRaw.trim()) {
      try { customCards = parseCustomKnowledgeCards(JSON.parse(customCardsRaw)); } catch {}
    }
    const precheck = compliance ? buildPrecheck({
      text, attachments: extracted.flatMap(({ result }, index) => complianceTexts[index]
        ? [{ id: String(index), name: result.name, text: complianceTexts[index] }] : []),
    }) : undefined;
    const scopedBody = precheck?.separate.length ? precheck.sources.map((source, index) => index
      ? "--- Attachment: " + source.label + " ---\n" + source.text : source.text).join("\n\n").slice(0, MAX_INPUT) : null;
    const jfkPacking = precheck && !scopedBody
      ? await matchJfkPacking(text, { files, results: attachment_results, manual: manualTexts }) : undefined;
    const publicJfk = compliance && matchesJfkDemoMail(text);
    const originalJfk = compliance && matchesJfkMail(text);
    const jfk = publicJfk || originalJfk;
    const reuse = jfkPacking && tone === "standard" && form.get("use_model") !== "true";
    const modelRecord = reuse ? await findJfkModelRecord("packing", text, complianceTexts[0], originalJfk) : undefined;
    const record = reuse && (jfkPacking === "pdf" || modelRecord) ? "packing" : undefined;
    const safeMail = jfk && !record ? (publicJfk ? [normalizeJfkMail(text)] : verifiedExcerpts(text, mailExcerpts)) : undefined;
    const safePacking = jfkPacking && !record ? verifiedExcerpts(complianceTexts[0], pdfExcerpts) : undefined;
    return respond({ ...await analyzeInquiry(scopedBody ? { ...input, body: scopedBody } : input, {
      request, tone, customCards, precheck, record, modelRecord,
      safeModelEvidence: jfk && !record ? jfkModelEvidence(safeMail ?? [], safePacking || undefined) : undefined,
    }), attachment_results,
      ...(jfkPacking && { training_case: JFK_CASE_ID }),
      ...(jfk && { jfk_mail: true }),
      ...(compliance && { compliance_texts: complianceTexts }) });
  } catch (error) {
    if (error instanceof AttachmentValidationError) return respond({ error: error.message }, 400);
    return respond({ error: "附件解析未完成，请改为手动补录或重试。" }, 500);
  }
}
