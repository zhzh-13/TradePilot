import { z } from "zod";
import { callAiJson } from "@/lib/ai-client";
import { customerForbiddenTerms, safeCustomerText } from "@/lib/llm";
import { createAirSnapshot } from "@/lib/air-fulfillment";
import { airCustomerDraft, airReview, privateOrderIds, publicReferencePrefix, renderTimelineFacts, timelineFacts } from "@/lib/timeline-facts";
import { DemoOrderSchema } from "@/shared/schema";

const requestSchema = z.object({ action: z.enum(["progress", "review"]), order: DemoOrderSchema }).strict();
const styleSchema = z.object({ style: z.enum(["brief", "standard", "follow_up"]) });
const reviewSchema = z.object({
  title: z.string().trim().min(1).max(80),
  points: z.array(z.string().trim().min(1).max(120)).min(1).max(3),
  english: z.string().trim().min(1).max(500),
  zhihu: z.string().trim().min(1).max(1600),
});
export type TimelineReview = z.infer<typeof reviewSchema>;

const styles = {
  brief: {
    en: ["Shipment status update", ""],
    zh: ["运输进度更新", ""],
  },
  standard: {
    en: ["Hello, here is the latest recorded status for your shipment.", "Thank you."],
    zh: ["您好，以下是本票运输的最新登记进度。", "谢谢。"],
  },
  follow_up: {
    en: ["Hello, a quick update on your shipment.", "We will share further updates as confirmed information becomes available."],
    zh: ["您好，向您同步本票运输进度。", "如有进一步确认的信息，我们会及时同步。"],
  },
} as const;

export async function POST(request: Request) {
  const body = await request.text().catch(() => "");
  let payload: unknown;
  try { payload = body.length <= 40_000 ? JSON.parse(body) : null; } catch { payload = null; }
  const parsed = requestSchema.safeParse(payload);
  const respond = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  const fail = (error: string, status?: number) => respond({ ok: false, error }, status);
  if (!parsed.success) return fail("订单资料无效，请重新选择订单。", 400);
  const { action, order } = parsed.data;
  if (order.product.transport_mode === "air") {
    const air = order.air ?? createAirSnapshot(order);
    if (action === "progress") return respond({ ok: true, progress: airCustomerDraft(order, air) });
    const { title, points, english, zhihu, recorded } = airReview(order, air);
    return recorded.length ? respond({ ok: true, review: { title, points, english, zhihu } }) : fail("请先登记至少一项带凭据的空运子项。");
  }
  const facts = timelineFacts(order);
  const publicNodes = facts.nodes.map(({ reference: _reference, ...node }) => node);
  if (action === "progress") {
    const result = await callAiJson({
      request,
      system: 'Select the bilingual customer update style that best suits these shipment facts. Reply only with JSON {"style":"brief"|"standard"|"follow_up"}. Use follow_up if an important actual date is pending, brief for routine updates, and standard for confirmed changes. Dates, deviation days and evidence are inserted by the application.',
      user: JSON.stringify({ ...facts, nodes: publicNodes }), maxTokens: 80,
    });
    if (!result.ok) return fail(result.error);
    const style = styleSchema.safeParse(result.data).data?.style;
    if (!style) return fail("AI 播报格式无效。");
    const draft = (language: "en" | "zh") => {
      const [opening, closing] = styles[style][language];
      return [opening, renderTimelineFacts(facts, language).join("\n"), closing].filter(Boolean).join("\n\n");
    };
    return respond({ ok: true, progress: { en: draft("en"), zh: draft("zh") } });
  }

  if (!publicNodes.some(({ actual }) => actual)) return fail("请先登记至少一项带凭据的实际节点。");
  const forbiddenTerms = [
    ...customerForbiddenTerms, "成本价", "供应商编号", "单号", "booking number", "tracking number", "container number", "reference number",
    ...privateOrderIds(order),
    ...order.nodes.flatMap((node) => [node.evidence_reference, ...Object.values(node.parts ?? {}).map((part) => part.evidence_reference)])
      .flatMap((reference) => reference ? [reference.replace(publicReferencePrefix, "")] : []),
  ];
  const result = await callAiJson({
    request, maxTokens: 1200, forbiddenTerms,
    system: 'Return JSON {"title":"Chinese review title","points":["Chinese lesson"],"english":"one reusable English customer message","zhihu":"an anonymized Chinese Zhihu draft"}. Ground the lessons in the supplied shipment milestones and calendar-day deviations. Treat null as unconfirmed and mention only documented outcomes. Suggest concrete verification steps. Do not guess causes, future dates or statuses. Omit exact dates, routes, amounts, names, links, and all identifying references.',
    user: JSON.stringify({ mode: facts.mode, nodes: publicNodes.map(({ key, planned, actual, dayDifference }) => ({
      key, hasPlan: Boolean(planned), recorded: Boolean(actual), dayDifference,
    })) }),
  });
  if (!result.ok) return fail(result.error);
  const review = reviewSchema.safeParse(result.data).data;
  const text = review && [review.title, ...review.points, review.english, review.zhihu].join("\n").normalize("NFKC");
  if (!review || !text || !safeCustomerText(text, "")
    || /https?:|www\.|@|[$€£¥]|\b[A-Z]{2,}[-_]?[A-Z]*\d{3,}|\b\d{6,}\b/.test(text)) {
    return fail("AI 复盘格式或公开内容未通过校验。");
  }
  return respond({ ok: true, review });
}
