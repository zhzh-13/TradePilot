import type { Metadata } from "next";
import { WorkspaceFooter, WorkspaceHeading } from "@/components/workspace-heading";
import { OrderTimeline } from "./order-timeline";
import { createAirSnapshot } from "@/lib/air-fulfillment";
import { products } from "@/lib/seed-data";
import { arrivalDate } from "@/lib/desk-business";
import { confirmOrderNode, sceneTags } from "@/lib/fulfillment";
import { buildOceanDemoOrder } from "@/lib/rules/ocean-milestones";
import { scenario } from "@/lib/state-machine";
import type { KnowledgeCard } from "@/shared/schema";

export const metadata: Metadata = {
  title: "履约时间线",
  icons: { icon: "/assets/tradepilot.png" },
};

const demoId = "A2-DEMO-06";
const sailing = scenario.server_only;
const confirmedAt = "2026-12-03T09:00:00+08:00";
const tags = sceneTags("ocean", "CNYTN", "USLAX", "851762");
const demoOrder = confirmOrderNode(buildOceanDemoOrder({
  id: sailing.fixture_product_id, transport_mode: "ocean", pol: "CNYTN", pod: "USLAX", unit_type: "40HQ",
  carrier_service: "盐田至洛杉矶 · 首票路由器演练", etd: sailing.etd, eta: arrivalDate(sailing.etd, 13),
  cut_off: sailing.cutoff, valid_until: sailing.valid_until, transit_days: 13, resource_tier: "own_advantage",
  supplier_code: null, cost_floor_usd: 0, guide_quote_usd: 0, advantage_tags: [], remarks: "",
}, { orderId: demoId, confirmedAt }), "booking", confirmedAt, demoId, new Date(confirmedAt));

const airDemoBase = buildOceanDemoOrder({
  ...products.find(({ id }) => id === "szx-lax-bsa")!, id: "sim-air-01",
  carrier_service: "深圳至洛杉矶 · 合成演示", cost_floor_usd: 0, guide_quote_usd: 0,
  etd: "2026-12-06", eta: "2026-12-06", cut_off: "2026-12-05", valid_until: "2026-12-05",
}, { orderId: "AIR-01", confirmedAt: "2026-12-03T10:00:00+08:00" });
const airDemo = { ...airDemoBase, air: createAirSnapshot(airDemoBase, undefined, "", true) };

const demoReview: KnowledgeCard = {
  id: "review-demo-booking-confirmation", title: "船公司已受理订舱，能否告诉客户舱位已确认？",
  summary: "首次订舱或改期时，核对本次船期的书面回执。暂未确认时先告知下次更新时间。",
  content: "盐田至洛杉矶的首票路由器合成演示。", tags,
  source_type: "user_review", official_url: null, zhihu_url: null,
  review_details: {
    scenario: "盐田至洛杉矶首票路由器，合成演示订单。",
    evidence: "初次操作回执显示申请已受理。对应当前船期的演示书面回执为 A2-DEMO-06。",
    actions: "受理阶段先约定下一次进度更新。核对书面回执与本次船期一致后，再确认订舱。",
    outcome: "演示订舱已确认。实际离港和到港待各自回执。",
    english: "Your booking request is with the carrier. I’ll update you by 4 p.m. Los Angeles time today, even if written confirmation is still pending.",
    topics: ["订舱确认", "客户跟进", "演示案例"],
  },
};

export default async function TimelinePage({ searchParams }: { searchParams: Promise<{ order?: string | string[] }> }) {
  const { order } = await searchParams;
  const initialOrder = typeof order === "string" ? order : undefined;
  return (
    <>
      <WorkspaceHeading english="Milestones" title="履约时间线"><p>查看已确认订单的运输节点与到港复盘</p></WorkspaceHeading>
      <OrderTimeline key={initialOrder} initialOrder={initialOrder} demoOrder={{ ...demoOrder, review_tags: tags }} demoReview={demoReview} airDemo={airDemo} />
      <WorkspaceFooter />
    </>
  );
}
