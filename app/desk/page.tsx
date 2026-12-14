import { publicCompliance } from "@/lib/compliance-kb";
import { WorkspaceFooter, WorkspaceHeading } from "@/components/workspace-heading";
import { inquiries, products, zhihuAnchors } from "@/lib/seed-data";
import { DeskWorkspace } from "./workspace";

export const metadata = { title: "询盘工作台" };

export default function DeskPage() {
  return (
    <>
      <WorkspaceHeading english="Inquiry desk" title="询盘工作台" />
      <DeskWorkspace inquiries={inquiries} products={products} anchors={zhihuAnchors} complianceEntries={publicCompliance} />
      <WorkspaceFooter />
    </>
  );
}
