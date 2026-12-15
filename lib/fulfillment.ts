import { DemoOrderSchema, type DemoOrder, type InquiryAnalysis, type KnowledgeCard, type MilestonePart, type RouteProduct } from "../shared/schema";
import { createAirSnapshot } from "./air-fulfillment";
import { buildOceanDemoOrder } from "./rules/ocean-milestones";

export function sceneTags(mode?: string, pol?: string, pod?: string, hs?: string) {
  return mode && pol && pod ? [mode, pol, pod, ...(hs ? [`HS ${hs}`] : [])] : [];
}

export function inquiryScenes(analysis?: InquiryAnalysis) {
  return analysis?.pod?.value.map((pod) => sceneTags(analysis.transport_mode?.value, analysis.pol?.value, pod,
    analysis.hs6_candidates?.value.length === 1 ? analysis.hs6_candidates.value[0] : undefined)) ?? [];
}

export function matchingReviews(cards: KnowledgeCard[], scenes: string[][]) {
  return cards.filter((card) => card.source_type === "user_review" && card.tags.length >= 3
    && scenes.some((scene) => card.tags.every((tag) => scene.includes(tag)))).reverse();
}

export const milestoneParts = new Map<string, { key: MilestonePart; label: string }[]>([
  ["isf_ams", [{ key: "isf", label: "ISF 10+2 申报" }, { key: "ams", label: "AMS 舱单申报" }]],
  ["delivery_empty_return", [{ key: "pickup", label: "清关提柜" }, { key: "empty_return", label: "还空柜" }]],
]);

export function confirmOrderNode(order: DemoOrder, key: string, actual: string, reference: string, now = new Date(), part?: MilestonePart) {
  const node = order.nodes.find((entry) => entry.key === key);
  if (!node) return order;
  const options = milestoneParts.get(key);
  if (options ? !options.some(({ key }) => key === part) : part !== undefined) throw new RangeError("请选择本节点需要登记的具体事项。");
  if (part ? node.parts?.[part] : node.confirmed_at) return order;
  const withSeconds = actual.trim().replace(/(T\d{2}:\d{2})(?=Z$|[+-]\d{2}:\d{2}$)/, "$1:00");
  const timestamp = DemoOrderSchema.shape.confirmed_at.safeParse(withSeconds);
  if (!timestamp.success) throw new RangeError("请输入附带时区的实际时间，例如 2026-12-06T13:15+08:00。");
  if (Date.parse(timestamp.data) > now.getTime()) throw new RangeError("实际时间还未到，请保留为计划状态。");
  const evidence = reference.trim();
  if (!evidence || evidence.length > 160) throw new RangeError("请填写 160 字以内的凭据编号或来源摘要。");
  const receipt = { confirmed_at: timestamp.data, evidence_reference: evidence };
  const updated = part ? { ...node, parts: { ...node.parts, [part]: receipt } } : { ...node, ...receipt };
  return { ...order, nodes: order.nodes.map((entry) => entry === node ? updated : entry) };
}

export function createOrder(id: string, inquiryId: string, product: RouteProduct, analysis: InquiryAnalysis, confirmedAt: string, inquiryText = ""): DemoOrder {
  const order: DemoOrder = {
    ...buildOceanDemoOrder(product, { orderId: id, confirmedAt }), inquiry_id: inquiryId,
    review_tags: sceneTags(product.transport_mode, product.pol, product.pod,
      analysis.hs6_candidates?.value.length === 1 ? analysis.hs6_candidates.value[0] : undefined),
  };
  return product.transport_mode === "air" ? { ...order, air: createAirSnapshot(order, analysis, inquiryText) } : order;
}
