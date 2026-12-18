import { publicCompliance } from "@/lib/compliance-kb";
import Link from "next/link";
import { WorkspaceFooter, WorkspaceHeading } from "@/components/workspace-heading";
import { inquiries, products, zhihuAnchors } from "@/lib/seed-data";
import { DeskWorkspace } from "./workspace";
import layout from "./layout.module.css";

export const metadata = { title: "询盘工作台" };

export default function DeskPage() {
  return (
    <div className={layout.page}>
      <WorkspaceHeading title="询盘工作台" />
      <DeskWorkspace inquiries={inquiries} products={products} anchors={zhihuAnchors} complianceEntries={publicCompliance} />
      <Link className="inline-action mt-4" href="/desk/offline" prefetch={false}>打开 JFK 离线演示</Link>
      <WorkspaceFooter />
    </div>
  );
}
