import { deskRecord, matchesJfkMail } from "@/lib/desk-records";
import { matchesJfkDemoMail, normalizeJfkMail } from "@/lib/jfk-demo-mail";
import { findJfkModelRecord, jfkModelEvidence, mailExcerpts, verifiedExcerpts } from "@/lib/jfk-model-records";
import { z } from "zod";
import { parseCustomKnowledgeCards } from "@/lib/knowledge-rag";
import { analyzeInquiry, replyToneSchema } from "@/lib/llm";
import { buildPrecheck } from "@/lib/rules/compliance-precheck";
import { InquiryInputSchema } from "@/shared/schema";

const requestSchema = z.object({
  text: z.string().min(1).max(20_000),
  tone: replyToneSchema.optional(),
  knowledge_cards: z.unknown().optional(),
  compliance: z.boolean().optional(),
  use_model: z.boolean().optional(),
});

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !parsed.data.text.trim()) {
    return Response.json({ error: "请检查询盘内容（不超过 20,000 字符）与回复语气。" }, { status: 400 });
  }
  const { text, tone, knowledge_cards } = parsed.data;
  const customCards = parseCustomKnowledgeCards(knowledge_cards);
  const headerField = /^(?:From|Reply-To|Subject):[^\r\n]*\r?\n?/i;
  const headers: string[] = [];
  let body = text;
  for (let header = body.match(headerField); header; header = body.match(headerField)) {
    headers.push(header[0]);
    body = body.slice(header[0].length);
  }
  const header = (name: string) => headers.find((line) => line.toLowerCase().startsWith(name + ":"))
    ?.slice(name.length + 1).trim() || undefined;
  const input = InquiryInputSchema.parse({
    body: body.trim() ? body.replace(/^\r?\n/, "") : text,
    from: header("from"),
    reply_to: header("reply-to"),
    subject: header("subject"),
  });
  const precheck = parsed.data.compliance ? buildPrecheck({ text: input.body }) : undefined;
  const record = precheck && !parsed.data.use_model ? await deskRecord(text, tone) : undefined;
  const publicJfk = !!precheck && matchesJfkDemoMail(text);
  const originalJfk = !!precheck && matchesJfkMail(text);
  const jfk = publicJfk || originalJfk;
  const modelRecord = record ? await findJfkModelRecord("mail", text, undefined, originalJfk) : undefined;
  const safeMail = jfk && !record ? (publicJfk ? [normalizeJfkMail(text)] : verifiedExcerpts(text, mailExcerpts)) : undefined;
  return Response.json({
    ...await analyzeInquiry(input, { request, tone, customCards, precheck, record, modelRecord,
      safeModelEvidence: jfk && !record ? jfkModelEvidence(safeMail ?? []) : undefined }),
    ...(jfk && { jfk_mail: true }),
  }, { headers: { "Cache-Control": "no-store" } });
}
