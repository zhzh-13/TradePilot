import { WorkspaceFooter, WorkspaceHeading } from "@/components/workspace-heading";
import { publicCompliance } from "@/lib/compliance-kb";
import type { AnalysisResult } from "@/lib/desk-draft";
import { JFK_CASE_ID } from "@/lib/jfk-training";
import { buildPrecheck } from "@/lib/rules/compliance-precheck";
import { deskDiagnosis } from "@/lib/rules/desk-diagnosis";
import { analyzeLocally } from "@/lib/rules/inquiry-check";
import { draftInquiryReply } from "@/lib/rules/inquiry-reply";
import { checkRisk } from "@/lib/rules/risk-check";
import { products, zhihuAnchors } from "@/lib/seed-data";
import { packingText } from "../demo-packing";
import layout from "../layout.module.css";
import { DeskWorkspace } from "../workspace";

export const metadata = { title: "询盘工作台 · 离线演示" };

const text = `Subject: Air freight rates to JFK / EXW Nantong / TP-JFK-01

Dear Team,

Please quote air freight rates to JFK and check options ex HKG also.
We need direct and indirect rates with flight schedules.
Please quote KJ and D0 separately if available.

1. Express rate with dedicated pickup
2. General rate with standard pickup

Terms: Ex-Works (EXW)
POD: JFK, New York, USA
Collection address: Nantong, Jiangsu, China
Commodity: Industrial frame parts and accessories
Packing List Ref: TP-JFK-01

Dimensions / Gross Weight:
127 x 55 x 115 CM - 147 kgs
201 x 64 x 69 CM - 165 kgs
Total: 2 packages / 312 kgs gross

Best regards,
Overseas Desk`;

// Build both sanitized snapshots with the same local rules as the desk.
function snapshot(record: "mail" | "packing"): AnalysisResult {
  const name = "TP-JFK-01_演示装箱单.txt";
  const packed = record === "packing";
  const input = { body: packed ? text + "\n\n--- Attachment: " + name + " ---\n" + packingText : text };
  const analysis = analyzeLocally(input);
  const check = buildPrecheck({ text, attachments: packed ? [{ id: "saved-0", name, text: packingText }] : [] });
  return {
    record, mode: "demo", analysis, risk: checkRisk(input), draft: draftInquiryReply(analysis), draft_source: "local",
    ai_insights: {
      ...deskDiagnosis(analysis, check), profile_label: "初询 · 规则评分", strategy_tip: check.next, customer_questions: [],
    },
    ...(packed && {
      training_case: JFK_CASE_ID,
      compliance_texts: [packingText],
      attachment_results: [{
        name, kind: "txt", status: "parsed", source: "text",
        extracted_chars: packingText.length, extracted_preview: packingText,
      }],
    }),
  };
}

export default function OfflineDeskPage() {
  const offline = { text, mail: snapshot("mail"), packing: snapshot("packing") };
  return (
    <div className={layout.page}>
      <WorkspaceHeading title="询盘工作台 · 离线演示" showTour={false} />
      <DeskWorkspace inquiries={[]} products={products} anchors={zhihuAnchors} complianceEntries={publicCompliance}
        offline={offline} />
      <WorkspaceFooter />
    </div>
  );
}
