import { publicCompliance } from "@/lib/compliance-kb";
import { WorkspaceFooter, WorkspaceHeading } from "@/components/workspace-heading";
import { inquiries, products, zhihuAnchors } from "@/lib/seed-data";
import { DeskWorkspace } from "./workspace";

export const metadata = { title: "询盘工作台" };

export default function DeskPage() {
  return (
    <>
      <WorkspaceHeading english="Inquiry desk" title="询盘工作台"><p>处理中国至美国的海外询盘，核对货运资料与可用运力。</p></WorkspaceHeading>
      <DeskWorkspace inquiries={inquiries} products={products} anchors={zhihuAnchors} complianceEntries={publicCompliance} />
      <WorkspaceFooter />
    </>
  );
}
