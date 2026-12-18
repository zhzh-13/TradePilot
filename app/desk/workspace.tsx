"use client";

import Link from "next/link";
import { ArrowRight, BookOpen, ChevronDown, ChevronRight, CircleAlert, Copy, Eraser, FileSearch, Inbox, PackageSearch, Paperclip, Route, ScanLine, Send, ShieldCheck, Ship } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Badge, Button, Card, Dialog, Tabs, Textarea } from "@/components/ui";
import { MascotBadge } from "@/components/mascot-badge";
import { ReviewCards } from "@/components/review-card";
import { resolveZhihuSnippetZh, ZhihuResults } from "@/components/zhihu-results";
import { getUserAiHeaders } from "@/lib/client-ai";
import { customerCopyIssue, deskStrategies, matchingApproval, routeOptions, type FirstShipmentApproval } from "@/lib/desk-business";
import { insertChineseSnippet, insertEnglishSnippet, readDeskSession, restoreDeskAttachments, writeDeskSession, type AnalysisResult, type DraftSource, type ReplyDraft } from "@/lib/desk-draft";
import { createOrder, inquiryScenes, matchingReviews } from "@/lib/fulfillment";
import { addOrder, listExternalRoutes, listOrders, useLocalAssets } from "@/lib/local-store";
import type { ReplyTone } from "@/lib/llm";
import type { AttachmentResult } from "@/lib/attachment-extract";
import { prepareAttachmentImage } from "@/lib/client-image";
import { imageAccept } from "@/lib/image-format";
import { evaluateRouteStrategy } from "@/lib/rules/route-strategy";
import { reportMode } from "@/lib/run-mode";
import type { ZhihuAnchor } from "@/lib/seed-data";
import type { InquiryAnalysis, InquirySample, RouteProduct, ZhihuRef } from "@/shared/schema";
import { RouteLine, StrategyCard } from "./strategy-cards";
import { TopicIndex } from "./topic-index";
import { ShipmentSummary, pickupLabel, routingLabel } from "./shipment-summary";
import { topicTitle } from "@/lib/knowledge-index";
import { RouteMap } from "./route-map";
import { CompliancePanel } from "./compliance-panel";
import type { PublicCompliance } from "@/lib/compliance-kb";
import { JFK_CASE_ID, jfkTrainingHref } from "@/lib/jfk-training";
import { jfkExperienceByTopic, removePackingExperienceReplies } from "@/lib/jfk-experiences";
import { matchesJfkExperienceMail, matchesJfkExperiencePacking } from "@/lib/jfk-experience-evidence";
import { adoptPrecheck, buildPrecheck, currentInput, findingFingerprint, type Precheck, type ReviewRecord, type Stage } from "@/lib/rules/compliance-precheck";
import { analyzeLocally } from "@/lib/rules/inquiry-check";
import { checkRisk } from "@/lib/rules/risk-check";
import styles from "./workspace.module.css";
import layout from "./layout.module.css";

const fieldNames = {
  pol: "起运港／机场", pod: "目的港／机场", transport_mode: "运输方式", ocean_load: "海运装载方式",
  commodity: "品名", container: "箱型与箱量", pieces: "件数", gross_weight: "总毛重", volume: "总体积",
  incoterm: "贸易条款", cargo_ready_date: "货好日", chargeable_weight_kg: "预估计费重 CW",
  dimensions: "单件尺寸", stackable: "堆叠属性", hs6_candidates: "HS6 候选", service_options: "服务选项",
  pickup_location: "提货地", destination_location: "目的地线索", customer: "发件人", urgency: "时效诉求", isf_filer: "ISF 申报方", special_cargo: "特殊货属性",
  quote_requests: "客户询价关注项", additional_requirements: "附加要求",
} satisfies Partial<Record<keyof InquiryAnalysis, string>>;

function HsField({ analysis }: { analysis: InquiryAnalysis }) {
  const { hs_assessment: hs, hs6_candidates: field, commodity_clarity: clarity } = analysis;
  if (!hs || !field && !hs.codes.length && clarity?.status !== "vague") return null;
  const labels = { explicit: "原文提供", local_reference: "规则参考·待核", ai_reference: "AI 参考·待核定", missing: "待核对" };
  return <div><dt>HS6 候选</dt><dd>
    {field ? <details><summary>{field.value.join(" / ")}</summary><mark>{field.evidence_text}</mark></details>
      : <small>{clarity?.status === "vague" ? "待澄清品名" : "待补主商品编码"}</small>}
    {field && <Badge tone={hs.source === "explicit" ? "accent" : "warning"}>{labels[hs.source]}</Badge>}
    {hs.codes.map((code, index) => (code.issue || code.digits.length > 6) &&
      <div key={index}><small>原文 {code.raw} {code.issue}</small></div>)}
    {hs.cross_border_note && <small className="muted">{hs.cross_border_note}</small>}
    {field && hs.source !== "explicit" && <div><small className="muted">参考 HS6 · 待报关行/IOR 核定</small></div>}
    {hs.source === "ai_reference" && hs.declaration_elements.length > 0 &&
      <small className="muted">建议核对{hs.declaration_elements.join("、")}</small>}
  </dd></div>;
}

const businessLabels: Record<string, string> = {
  air: "空运", ocean: "海运", courier: "快递", fcl: "整柜（FCL）", lcl: "拼箱（LCL）",
  transit_time: "运输时效", routing: "路线", vessel: "船舶", rate_match: "比价", space: "舱位", direct_flight: "直飞",
};

const warningNames = {
  vague_commodity: "模糊品名预警", hs_code_review: "HS 编码复核",
  pickup_transfer: "提货接驳待确认", destination_conflict: "运输目的地待核", importer_address: "收件与进口主体待核",
  ambiguous_date: "货好日歧义", imperial_units: "英制单位", fcc: "FCC 无线核验",
  air_chargeable_weight: "空运计费重", battery_magnetism: "UN38.3 与磁检", isf: "ISF 10+2",
  transport_conflict: "运输方式冲突", origin_options: "多个起运机场", destination_area: "目的机场待确认",
  packing_confirmation: "件重尺待复核", packing_mismatch: "抬头与装箱明细不一致", past_schedule: "拟订船期已过期", stackability_conflict: "堆叠属性待确认",
};
const warningPrompts: Record<keyof typeof warningNames, string> = {
  vague_commodity: "请客户补充具体品名、材质和用途",
  hs_code_review: "请报关行或进口方复核商品编码",
  pickup_transfer: "确认提货地至起飞机场的接驳安排",
  destination_conflict: "核对邮件和装箱单中的目的机场",
  importer_address: "确认收件方与美国实际进口方的关系",
  ambiguous_date: "用 YYYY-MM-DD 确认货好日",
  imperial_units: "核实原始单位后再换算",
  fcc: "按产品型号核对 FCC ID 或适用的设备授权",
  air_chargeable_weight: "核对重量和体积是单件值还是整票合计",
  battery_magnetism: "确认货物是否含锂电池或磁性部件",
  isf: "确认 ISF 申报责任方和申报时间",
  transport_conflict: "先确认运输方式和适用班次",
  origin_options: "按不同起运机场分别核价",
  destination_area: "确认客户指定的到达机场",
  packing_confirmation: "核对件数、整票重量、体积和单位",
  packing_mismatch: "逐项核对邮件抬头与装箱明细",
  past_schedule: "确认新的货好日和目标船期",
  stackability_conflict: "确认货物能否堆叠及实际装载限制",
};
const mailRisks = {
  payment_change_pressure: { title: "收款账户变更", priority: 1 },
  suspicious_link: { title: "可疑外链", priority: 2 },
  reply_to_mismatch: { title: "Reply-To 域名不同", priority: 3 },
  free_mail_impersonation: { title: "免费邮箱身份核验", priority: 4 },
};
const warningAnchors: Partial<Record<keyof typeof warningNames, string>> = {
  vague_commodity: "ams-manifest-24h", hs_code_review: "section-301-hts",
  transport_conflict: "terminals", origin_options: "terminals", destination_area: "terminals",
  stackability_conflict: "imperial_units", packing_confirmation: "imperial_units", packing_mismatch: "imperial_units", past_schedule: "ocean-cutoff-vgm-si-cy",
};
const toneLabels: Record<ReplyTone, string> = { standard: "专业标准", proactive: "积极促单", strict: "严谨风控" };
type AttachmentStatus = "selected" | "failed" | "reading" | AttachmentResult["status"];
type AttachmentItem = {
  id: string; file: File; result?: AttachmentResult; complianceText?: string; manualText: string; manualOnly?: boolean; restored?: boolean; failed?: boolean;
};
const attachmentAccept = ".pdf," + imageAccept + ",.txt,.eml";
const oversizedImageNote = "此图片超过 5 MB，当前浏览器未能压缩。请转为较小的 JPG 或 PNG 后重传，或直接手动补录。";
const attachmentStatusLabels: Record<AttachmentStatus, string> = {
  selected: "待解析", reading: "解析中", failed: "解析失败", parsed: "已解析", partial: "部分解析", needs_manual_text: "待补读", rejected: "解析失败",
};
const scoreLabels = { completeness: "货况完整度", timing: "时效可行性", intent: "客户意向", compliance: "合规准备度" };

function DraftLanguageBadge({ source, reason }: { source?: DraftSource; reason?: string }) {
  if (source === "ai") return <Badge tone="accent">AI 生成</Badge>;
  if (source === "rule_fallback") {
    return <>
      <Badge tone="warning" title={reason}>规则回退</Badge>
      {reason && <span className={styles.draftReason}>回退原因：{reason}</span>}
    </>;
  }
  return <Badge tone="neutral">本地规则</Badge>;
}

function Diagnosis({ result, followUp, detailed = false }: { result: AnalysisResult; followUp?: string; detailed?: boolean }) {
  const { ai_insights: insights, analysis } = result;
  const missing = analysis.missing_fields;
  return <section id={detailed ? "desk-diagnosis" : undefined} className={detailed ? layout.diagnosisDetail : layout.diagnosis}
    aria-label={detailed ? "业务明细成单诊断" : "询盘成单诊断卡"}>
    <div className={styles.diagnosisHeading}>
      <h2 data-tour-target={detailed ? undefined : "desk-analysis"}><PackageSearch size={18} />成单诊断</h2>
      {insights ? <p className={detailed ? layout.scoreRing : undefined} style={detailed ? { "--score": insights.score + "%" } as CSSProperties : undefined}>
        {!detailed && insights.score >= 80 && <MascotBadge pose="cheer" />} <strong>{insights.score}</strong> / 100</p>
        : <Badge tone="info">本地规则 · 未评分</Badge>}
    </div>
    <p className={insights && !followUp ? layout.tip : undefined}>{followUp ?? insights?.strategy_tip ?? (missing.length
      ? "先向客户核实待确认项，再核对运价和舱位。"
      : "核对货况、运价有效期和舱位后再回复客户。")}</p>
    {missing.length > 0 && <div className={styles.badgeRow}>
      <strong>待确认</strong>{missing.map(field => <Badge key={field} tone="info">{field}</Badge>)}
    </div>}
    {insights ? <details className={!detailed ? styles.scoreDetails : undefined} open={detailed || undefined}>
      <summary>评分明细</summary>
      <strong>{insights.profile_label}</strong>
      <dl className={styles.dimensions}>
        {(Object.keys(scoreLabels) as (keyof typeof scoreLabels)[]).map((key) => <div key={key}>
          <dt>{scoreLabels[key]}</dt><dd>{insights.dimensions[key]} / 25</dd>
          {insights.basis && <small className="w-full muted">{insights.basis[key]}</small>}
        </div>)}
      </dl>
    </details> : <small className="muted">{result.draft_fallback_reason === "AI 服务返回 HTTP 401。"
      ? "AI 鉴权失败，请检查 API 设置后重新解析。"
      : result.mode === "demo" && result.draft_source === "local"
        ? "证据已更新，请重新解析以计算评分。"
        : "请重新解析以更新评分。"}</small>}
    <a className="inline-action" href="#desk-review">歧义与风险 {result.risk.findings.length + analysis.warnings.length} 项 <ChevronRight size={14} /></a>
    {!!insights?.customer_questions.length && <details>
      <summary>回信待确认问题（{insights.customer_questions.length}）</summary>
      {followUp && <p>{insights.strategy_tip}</p>}
      <ul className={styles.checks}>{insights.customer_questions.map((question, index) => <li key={index}>{question}</li>)}</ul>
    </details>}
  </section>;
}

function InquiryReview({ result, onOpen }: { result: AnalysisResult; onOpen: (id: string) => void }) {
  const { analysis, risk } = result;
  const mail = [...risk.findings].sort((a, b) => mailRisks[a.code].priority - mailRisks[b.code].priority);
  const items = [
    ...mail.map(item => ({
      ...item, title: mailRisks[item.code].title, prompt: item.verification_action, message: item.verification_action,
      anchor: item.code, level: risk.level,
    })),
    ...analysis.warnings.map(item => ({
      ...item, title: warningNames[item.code], prompt: warningPrompts[item.code],
      anchor: warningAnchors[item.code] ?? item.code, level: undefined,
    })),
  ];
  return <details open id="desk-review" className={layout.risks} data-has-items={items.length > 0} aria-label="歧义与风险">
      <summary className={styles.diagnosisHeading}>
        <h2><CircleAlert size={18} />歧义与风险 {items.length > 0 && <small>{items.length} 项待核对</small>}<ChevronDown size={15} /></h2>
        <Badge className={layout.mailSafety} tone={risk.level === "high" ? "danger" : risk.level === "medium" ? "warning" : "info"}>
          {risk.level === "high" && <MascotBadge pose="alert" />}
          邮件安全 · {{ high: "高风险", medium: "待人工核验", low: "低风险" }[risk.level]}
        </Badge>
      </summary>
      {!items.length && <p className="muted">本次未发现邮件风险或业务歧义。</p>}
      {items.map(item => <article key={item.code} data-risk={item.level}>
        <details open={item.level === "high"}>
          <summary>
            <CircleAlert className={layout.riskIcon} size={16} aria-hidden="true" />
            <span className={layout.riskCopy}>
              <span className={layout.riskTitle}>
                <strong>{item.title}</strong>
                {item.level === "high" && <Badge tone="danger">高风险</Badge>}
                <ChevronDown className={layout.riskChevron} size={15} aria-hidden="true" />
              </span>
              <span className={layout.riskPrompt}>{item.prompt}</span>
            </span>
          </summary>
          {item.message !== item.prompt && <p>{item.message}</p>}
          {item.evidence_text && <mark lang="en">{item.evidence_text}</mark>}
          {item.code === "destination_area" && <Link href="/hub?card=nyc-arrival-airport" className="inline-action">查看纽约机场核对卡</Link>}
        </details>
        <button className="inline-action" onClick={() => onOpen(item.anchor)}>查相关经验<ChevronRight size={14} /></button>
      </article>)}
    </details>;
}

function emailText(sample?: InquirySample) {
  return sample ? [
    `From: ${sample.from}`, sample.reply_to ? `Reply-To: ${sample.reply_to}` : null,
    `Subject: ${sample.subject}`, "", sample.body,
  ].filter((line) => line !== null).join("\n") : "";
}

function displayValue(value: NonNullable<InquiryAnalysis[keyof typeof fieldNames]>["value"], key: keyof typeof fieldNames) {
  if (Array.isArray(value)) return value.map((item) => businessLabels[item] ?? item).join(" / ");
  if (typeof value === "boolean") return value ? "可堆叠" : "不可堆叠";
  if (typeof value === "number") return key === "chargeable_weight_kg" ? `${value} kg` : String(value);
  if (typeof value === "string") return Object.hasOwn(businessLabels, value) ? businessLabels[value] : value;
  if ("quantity" in value) return `${value.quantity} × ${value.unit_type}`;
  if ("amount" in value) return `${value.amount.toLocaleString("en-US")} ${value.unit}`;
  return `${value.length} × ${value.width} × ${value.height} ${value.unit}`;
}

function FlightBadges({ alternate_pols, requested_carriers }: Pick<InquiryAnalysis, "alternate_pols" | "requested_carriers">) {
  if (!alternate_pols?.length && !requested_carriers?.length) return null;
  return <div className="mt-2 flex flex-wrap gap-1">
    {alternate_pols?.map(item => <Badge key={item.value} title={item.evidence_text}>{item.value} 备选</Badge>)}
    {requested_carriers?.map(item => <Badge key={item.code} tone="accent" title={item.evidence_text}>{item.code} · 客户询价，待查</Badge>)}
  </div>;
}

function ShipmentDetails({ analysis }: { analysis: InquiryAnalysis }) {
  const { alternate_pols, pol, pod, requested_carriers, pickup_options, routing_options, packages, weight_reconciliation: totals } = analysis;
  if (!packages && !requested_carriers && !pickup_options && !alternate_pols && !routing_options) return null;
  const airports = alternate_pols?.map(p => p.value).join(" / ");
  const pickup = pickupLabel(analysis);
  return <section className={`${styles.part} space-y-1 text-[13px] [&_summary]:cursor-pointer`}>
    {analysis.transport_mode?.value === "air" && <strong>
      {analysis.incoterm?.value} {pickup && "· " + pickup + " → "}{pol?.value === "SZX" ? "深圳宝安 SZX → " : pol && pol.value + " → "}
      {pod?.value.join(" / ") ?? "目的地待确认"} · 空运
      {(!pol || airports) && "（" + [!pol && "默认起飞机场待确认", airports && airports + " 为备选"].filter(Boolean).join("，") + "）"}
    </strong>}
    {analysis.warnings.filter(w => ["pickup_transfer", "destination_conflict", "importer_address"].includes(w.code)).map(w => <p key={w.code}>{w.message}</p>)}
    <FlightBadges alternate_pols={alternate_pols} requested_carriers={requested_carriers} />
    {routing_options && <p>{routingLabel(analysis)}</p>}
    {pickup_options && <p>{pickup_options.map(p => p.label).join(" / ")}{pickup_options.some(p => p.kind === "standard") && "（常规提货不做普货鉴定）"}</p>}
    {packages && totals && <details>
      <summary>{totals.rows.pieces} 件外包装 · {totals.rows.gross_weight_kg} kg 毛重 · {totals.rows.volume_cbm} m³</summary>
      <table className="mt-2 w-full text-left text-xs [&_td]:py-1 [&_tr]:border-b [&_tr]:border-[var(--line)]"><thead><tr><th>包装</th><th>尺寸</th><th>毛重</th></tr></thead>
        <tbody>{packages.map((p, i) => <tr key={i}><td>PKG {p.package_no ?? String(i + 1).padStart(2, "0")}</td>
          <td>{p.length} × {p.width} × {p.height} {p.unit}<br />{p.reference_note}</td><td>{p.gross_weight_kg} kg</td></tr>)}</tbody></table>
    </details>}
    {totals?.conflict && <div role="alert"><strong>包装数据不一致，待核对</strong>
      {([["邮件", totals.mail], ["分项", totals.rows], ["附件总计", totals.attachment]] as const).map(([label, value]) =>
        value && <p key={label}>{label} · {value.pieces ?? "—"} 件 / {value.gross_weight_kg ?? "—"} kg / {value.volume_cbm ?? "—"} m³</p>)}
    </div>}
  </section>;
}

function CargoDetails({ analysis, check, open }: { analysis: InquiryAnalysis; check: Precheck; open: (key: string) => void }) {
  const items = analysis.cargo_items;
  if (!items?.length) return null;
  const categories = [...new Set(items.map(item => item.category))];
  const ai = items.filter(item => item.classification_source === "ai").length;
  return <section id="desk-cargo" className={`${styles.part} space-y-2 text-[13px] [&_summary]:cursor-pointer`}>
    <div className={styles.diagnosisHeading}>
      <h3>货物明细 · {categories.length} 类 {items.length} 行</h3>
      <small className="muted"><Badge tone="info">AI 提取与分类</Badge> {ai < items.length ? "本地规则 · 分类待核" : "待复核"}</small>
    </div>
    {categories.map(category => <details open key={category} className="rounded-md bg-[#f3f8fd] px-3 py-2">
      <summary><strong>{category}</strong></summary>
      <table className="mt-1 w-full table-fixed [&_td]:py-2 [&_tr]:border-t [&_tr]:border-[var(--rule)]" aria-label={category + "明细"}><tbody>
      {items.filter(item => item.category === category).map(item => {
        const key = item.item_key ?? item.line_id;
        const findings = check.findings.filter(f => f.item_ids?.includes(key));
        return <tr key={key}><td><details className="space-y-1">
          <summary>{item.line_id} · {item.raw_name} · <span className="whitespace-nowrap">{item.quantity} {item.unit}</span>
            <br /><small className={findings.length ? "text-[var(--warning)]" : "muted"}>{findings.some(f => f.priority === "high") ? "重点待核" : findings.length || category === "其他待确认" ? "待确认" : "常规核对（未见专项线索）"}</small>
          </summary>
          <p>{item.subcategory} · {item.classification_source === "ai" ? "AI 分类" : "本地规则 · 分类待核"}</p>
          <p>{item.evidence.source}{item.evidence.page && " · 第 " + item.evidence.page + " 页"}</p>
          <mark>{item.evidence.quote}</mark>
          {findings.map(f => <div key={findingFingerprint(check.inquiryId, f)} className="space-y-1 pt-2">
            <strong>{f.title}</strong><p>{f.reason}</p>
            <p>首轮问什么 · {f.staged_docs?.first_round.join("、")}</p>
            <p>什么情况下再要 · {f.staged_docs?.when_updated} · {f.staged_docs?.conditional.join("、")}</p>
            <p>向谁要 · {f.owner}</p>
            <div className={styles.badgeRow}>{f.refs.map(ref => <Button key={ref} size="sm" variant="secondary"
              onClick={() => open(findingFingerprint(check.inquiryId, f) + "|" + ref)}>{ref.startsWith("US-C") ? "查看真实裁定" : "查看政策"} · {ref}</Button>)}</div>
          </div>)}
        </details></td></tr>;
      })}
      </tbody></table>
    </details>)}
  </section>;
}

const jfkDemoInquiry = "local-jfk-demo";

export function DeskWorkspace({ inquiries, products, anchors, complianceEntries, offline }: {
  inquiries: InquirySample[];
  products: RouteProduct[];
  anchors: ZhihuAnchor[];
  complianceEntries: PublicCompliance[];
  offline?: { text: string; mail: AnalysisResult; packing: AnalysisResult };
}) {
  const [sampleId, setSampleId] = useState(inquiries[0]?.id ?? "");
  const [text, setText] = useState(offline?.text ?? emailText(inquiries[0]));
  const [tone, setTone] = useState<ReplyTone>("standard");
  const [parsedResult, setResult] = useState<AnalysisResult | null>(offline?.mail ?? null);
  const [draft, setDraft] = useState<ReplyDraft | null>(offline?.mail.draft ?? null);
  const [modelDraftAvailable, setModelDraftAvailable] = useState(false);
  const draftHeading = useRef<HTMLHeadingElement>(null);
  const replyBody = useRef<HTMLDivElement>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const chineseDraft = useRef<HTMLTextAreaElement>(null);
  const englishDraft = useRef<HTMLTextAreaElement>(null);
  const inquiryEditor = useRef<HTMLTextAreaElement>(null);
  const draftVersion = useRef(0);
  const [precheckStarted, setPrecheckStarted] = useState(false);
  const [stage, setStage] = useState<Stage>("初询");
  const [reviews, setReviews] = useState<Record<string, ReviewRecord>>({});
  const [reviewDraft, setReviewDraft] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const input = useRef({ inquiryId: "", inputVersion: 0, evidenceVersion: 0 });
  const pending = useRef<AbortController | null>(null);
  const parsedInput = useRef<typeof input.current | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState("");
  const [showOriginal, setShowOriginal] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [language, setLanguage] = useState<"en" | "zh">("zh");
  const [inlineAnchorId, setInlineAnchorId] = useState("");
  const [topicSelection, setTopicSelection] = useState<{ id: string; ref?: ZhihuRef } | null>(null);
  const topicPost = useRef<HTMLDivElement>(null);
  const topicIndex = useRef<HTMLDetailsElement>(null);
  const [restored, setRestored] = useState(false);
  const [inquiryId, setInquiryId] = useState("");
  const [approvals, setApprovals] = useState<FirstShipmentApproval[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [experienceEvidence, setExperienceEvidence] = useState<{ text: string; attachment?: AttachmentItem }>();
  const [preparingAttachments, setPreparingAttachments] = useState(false);
  const [draggingAttachments, setDraggingAttachments] = useState(false);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<RouteProduct | null>(null);
  const [orderError, setOrderError] = useState("");
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (offline) return;
    const saved = readDeskSession();
    if (saved) {
      setSampleId(saved.sampleId);
      setText(saved.text);
      const parsedResult = saved.result;
      setResult(parsedResult);
      setAttachments(restoreDeskAttachments(parsedResult?.compliance_texts, parsedResult?.attachment_results));
      setDraft(saved.draft);
      setTone(saved.tone ?? "standard");
      const id = saved.inquiryId ?? (saved.result ? crypto.randomUUID() : "");
      input.current = { ...input.current, inquiryId: id };
      setInquiryId(id);
      setApprovals(saved.approvals ?? []);
    }
    setRestored(true);
  }, [offline]);
  const assets = useLocalAssets();
  const { externalRoutes, knowledgeCards, orders } = offline ? { externalRoutes: [], knowledgeCards: [], orders: [] } : assets;
  const order = orders.find((item) => item.inquiry_id === inquiryId);
  const sample = inquiries.find((item) => item.id === sampleId);
  const untouched = !draft || (draft.en === parsedResult?.draft.en && draft.zh === parsedResult?.draft.zh);
  const activeInput = input.current;
  const evidenceChanged = !!parsedResult && (parsedInput.current?.evidenceVersion ?? 0) !== activeInput.evidenceVersion;
  const evidenceAttachments = useMemo(() => attachments.flatMap(item =>
    item.result?.status === "parsed" && item.complianceText
      ? [{ id: item.id, name: item.file.name, text: item.complianceText }] : []), [attachments]);
  const needsReading = attachments.some(item => item.result?.status !== "parsed" || item.failed);
  const trainingEligible = parsedResult?.training_case === JFK_CASE_ID && attachments.length === 1
    && !attachments[0].manualText && !needsReading && !evidenceChanged && !analyzing && !preparingAttachments;
  const needsCheck = !!parsedResult || precheckStarted;
  const precheck = useMemo(() => needsCheck ? buildPrecheck({
    ...activeInput, text, stage, reviews,
    attachments: evidenceAttachments,
  }) : null, [needsCheck, activeInput, text, stage, reviews, evidenceAttachments]);
  const result = useMemo(() => {
    if (!parsedResult || !evidenceChanged || !precheck) {
      return parsedResult?.training_case && (needsReading || attachments.length !== 1)
        ? { ...parsedResult, training_case: undefined } : parsedResult;
    }
    const previous = parsedResult.analysis;
    const updated = {
      ...parsedResult, record: undefined, model_record: undefined, training_case: undefined, ai_insights: null, compliance_texts: evidenceAttachments.map(item => item.text),
      attachment_results: attachments.flatMap(item => item.result?.status === "parsed" && item.complianceText ? [item.result] : []),
    };
    if (parsedResult.record || previous.cargo_items?.length || precheck.cargo_items.length || attachments.some(item => item.restored)) {
      const body = precheck.sources.map((item, i) => i ? "--- Attachment: " + item.label + " ---\n" + item.text : item.text).join("\n");
      const current = { body, from: text.match(/^From:[ \t]*(.+)$/im)?.[1], reply_to: text.match(/^Reply-To:[ \t]*(.+)$/im)?.[1] };
      return { ...updated, mode: "demo" as const, analysis: analyzeLocally(current), risk: checkRisk(current) };
    }
    const review = precheck.commodityReview;
    const otherWarnings = previous.warnings.filter(item => item.code !== "vague_commodity" && item.code !== "hs_code_review");
    return { ...updated, analysis: {
      ...previous, ...review, commodity: review.commodity ?? (previous.commodity && text.includes(previous.commodity.evidence_text) ? previous.commodity : null),
      warnings: [...review.warnings, ...otherWarnings],
    } };
  }, [parsedResult, evidenceChanged, precheck, text, attachments, evidenceAttachments, needsReading]);
  useEffect(() => {
    if (restored) writeDeskSession({ sampleId, text, result, draft, inquiryId, approvals, tone });
  }, [restored, sampleId, text, result, draft, inquiryId, approvals, tone]);
  const analysis = result?.analysis;
  const recordTitle = result?.model_record
    ? "复用已核验模型记录 · " + result.model_record.model + " · " + result.model_record.receivedAt
    : "复用已解析记录，已重新执行本地规则与合规预审";
  const routeNeedsConfirmation = analysis?.warnings.some(({ code }) => code === "transport_conflict" || code === "destination_conflict" || code === "origin_options");
  const missingContainer = analysis?.missing_fields.includes("箱型与箱量");
  const ready = analysis && !analysis.missing_fields.includes("明确的货好日") ? analysis.cargo_ready_date?.value : undefined;
  const strategies = analysis && !routeNeedsConfirmation ? deskStrategies(analysis, text, externalRoutes) : [];
  const strategyAnchors = strategies.map(({ mode }) => ({
    优势直配模式: "own_advantage", 外部合作资源命中模式: "external_partner",
    外部供应商整合模式: "external_sourcing", 成本价维护评估与特批模式: "cost_approval",
  })[mode]);
  const air = analysis?.transport_mode?.value === "air";
  const verifiedJfk = !!(parsedResult?.jfk_mail || parsedResult?.record || parsedResult?.training_case);
  const jfkMailOnly = verifiedJfk && !evidenceAttachments.length && !analysis?.cargo_items?.length;
  const currentPacking = attachments.length === 1 && !needsReading && !evidenceChanged ? attachments[0] : undefined;
  useEffect(() => {
    if (offline || !analysis) return;
    let active = true;
    async function verify() {
      if (!await matchesJfkExperienceMail(text)) return;
      const attachment = currentPacking && await matchesJfkExperiencePacking(currentPacking) ? currentPacking : undefined;
      if (active) setExperienceEvidence({ text, attachment });
    }
    void verify().catch(() => {});
    return () => { active = false; };
  }, [offline, analysis, text, currentPacking]);
  const matchingExperienceMail = experienceEvidence?.text === text;
  const packingExperience = offline ? trainingEligible : matchingExperienceMail && !!currentPacking
    && experienceEvidence?.attachment === currentPacking;
  const mailExperience = offline ? jfkMailOnly : matchingExperienceMail && !evidenceAttachments.length && !analysis?.cargo_items?.length;
  const availableAnchors = packingExperience ? anchors : anchors.filter(({ id }) => id !== "jfk_motor" && id !== "jfk_remote");
  const ticketTopics = air ? [
    ["air_chargeable_weight", "计费重"], ["first_reply", "第一封回信"],
    ...(packingExperience ? [["jfk_motor", "A5 直流电机"], ["jfk_remote", "A6 无线遥控器"]] : []),
  ] : [];
  const suggested = [...new Set([
    ...ticketTopics.map(([id]) => id),
    ...(analysis?.warnings.map(({ code }) => warningAnchors[code] ?? code) ?? []),
    ...(result?.risk.findings.map(({ code }) => code) ?? []),
    ...(analysis?.missing_fields.flatMap((field) => anchors.find(({ aliases }) => aliases.includes(field))?.id ?? []) ?? []),
    ...(analysis?.incoterm ? ["incoterm"] : []),
    ...strategyAnchors,
  ])].flatMap((id) => availableAnchors.find((anchor) => anchor.id === id) ?? []);
  const activeAnchor = availableAnchors.find(({ id }) => id === topicSelection?.id);
  const inlineAnchor = availableAnchors.find(({ id }) => id === inlineAnchorId);
  const compactQuestions = [...new Set([
    ...suggested.filter(anchor => ["air_chargeable_weight", "incoterm", ...strategyAnchors].includes(anchor.id)),
    ...suggested,
  ])].slice(0, 3);
  const detailTopics = ticketTopics.length
    ? [...ticketTopics.slice(2), ...ticketTopics.slice(0, 2)]
    : suggested.slice(0, 4).map(anchor => [anchor.id, anchor.aliases[0]]);
  useEffect(() => {
    if (!topicSelection || !topicPost.current) return;
    topicPost.current.scrollIntoView({ block: "start" });
    topicPost.current.focus({ preventScroll: true });
  }, [topicSelection]);
  const confirmedAir = !routeNeedsConfirmation && analysis?.transport_mode?.value === "air";
  const oceanBackup = confirmedAir && /\bocean option\b/i.test(text)
    ? evaluateRouteStrategy({ transport_mode: "ocean", pol: "CNYTN", pod: "USLAX", cargo_ready_date: ready }).flatMap(routeOptions)
      .filter(({ resource_tier, pod }) => resource_tier === "own_advantage" && pod === "USLAX").slice(0, 2) : [];
  const alternateAir = confirmedAir && /\bHKG as an alternative\b/i.test(text)
    ? deskStrategies({ ...analysis, pol: { value: "HKG", evidence_text: "HKG" } }, text, externalRoutes).flatMap(routeOptions) : [];

  function reviseInput(newInquiry = false, clearReviews = true, pendingOnly = false) {
    input.current = {
      inquiryId: newInquiry || !input.current.inquiryId ? crypto.randomUUID() : input.current.inquiryId,
      inputVersion: input.current.inputVersion + 1,
      evidenceVersion: input.current.evidenceVersion + (clearReviews ? 1 : 0),
    };
    pending.current?.abort();
    pending.current = null;
    setAnalyzing(false);
    setSelection(null);
    if (clearReviews) {
      setModelDraftAvailable(false);
      setReviews({});
      draftVersion.current++;
      setCopyStatus("");
      if (untouched) setDraft(null);
    }
    if (draft && !newInquiry && !pendingOnly) setReviewDraft(true);
  }

  function changeText(next: string, id = "", clearAttachments = false) {
    const newInquiry = clearAttachments || (!next.trim() && !attachments.length);
    reviseInput(newInquiry);
    if (newInquiry) {
      setPrecheckStarted(false);
      setReviewDraft(false);
    }
    setSampleId(id);
    setText(next);
    if (newInquiry || !parsedResult?.analysis.cargo_items?.length && !attachments.some(item => item.restored)) {
      setResult(null);
      setInquiryId("");
      if (newInquiry || untouched) setDraft(null);
    } else if (text !== next) {
      if (verifiedJfk) setResult(current => current && { ...current, jfk_mail: undefined, record: undefined, model_record: undefined, training_case: undefined });
      if (verifiedJfk || packingExperience) setDraft(current => current && removePackingExperienceReplies(current));
    }
    setApprovals([]);
    if (clearAttachments) setAttachments([]);
    setCopyStatus("");
    setError("");
    setTopicSelection(null);
    setInlineAnchorId("");
    setEditing(false);
    setLanguage("zh");
    setExpanded(false);
  }

  async function selectSample(id: string) {
    if (id !== jfkDemoInquiry) {
      changeText(emailText(inquiries.find(item => item.id === id)), id, true);
      return;
    }
    changeText("", id, true);
    const started = input.current;
    try {
      const response = await fetch("/api/desk/jfk-demo", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const mail = await response.text();
      if (currentInput(started, input.current)) {
        setTone("standard");
        changeText(mail, id, true);
      }
    } catch {
      if (currentInput(started, input.current)) {
        changeText("", "", true);
        setError("本机 JFK 路演询盘未配置或原件校验失败。可手动粘贴原邮件。");
      }
    }
  }

  async function addAttachments(files: File[]) {
    if (preparingAttachments || !files.length) return;
    if (attachments.length + files.length > 3) { setError("单次最多选择 3 个附件。"); return; }
    const started = input.current;
    draftVersion.current++;
    setPreparingAttachments(true);
    setError("");
    try {
      const prepared: AttachmentItem[] = [];
      for (const file of files) {
        const preparedImage = await prepareAttachmentImage(file);
        prepared.push({ ...preparedImage, id: crypto.randomUUID(), manualText: "" });
      }
      const next = [...attachments, ...prepared];
      if (next.reduce((sum, { file, manualOnly }) => sum + (manualOnly ? 0 : file.size), 0) > 10 * 1024 * 1024) {
        setError("附件总大小不能超过 10 MB。");
        return;
      }
      if (!currentInput(started, input.current)) return;
      reviseInput(false, false, true);
      setAttachments(next);
    } catch {
      if (currentInput(started, input.current)) setError("附件准备失败，请重试。");
    } finally {
      setPreparingAttachments(false);
    }
  }

  function updateAttachment(id: string, patch: Partial<AttachmentItem>) {
    const verified = attachments.some(item => item.id === id && item.result?.status === "parsed");
    reviseInput(false, verified, !verified);
    if (packingExperience && currentPacking?.id === id) {
      setInlineAnchorId("");
      setTopicSelection(null);
      setDraft(current => current && removePackingExperienceReplies(current));
    }
    setError("");
    setAttachments(current => current.map(item => item.id === id
      ? { ...item, ...patch, failed: false, result: undefined, complianceText: undefined } : item));
  }

  async function addDemoPacking() {
    const started = input.current;
    try {
      const { packingText } = await import("./demo-packing");
      if (currentInput(started, input.current)) {
        await addAttachments([new File([packingText], "TP-JFK-01_演示装箱单.txt", { type: "text/plain" })]);
      }
    } catch {
      if (currentInput(started, input.current)) setError("演示箱单加载失败，可上传原始 PDF。");
    }
  }

  async function analyze(event?: React.FormEvent<HTMLFormElement>, useModel = false) {
    event?.preventDefault();
    if (offline || pending.current || preparingAttachments || (!text.trim() && !attachments.length)) return;
    if (!input.current.inquiryId) input.current = { ...input.current, inquiryId: crypto.randomUUID() };
    const started = input.current;
    const controller = new AbortController();
    pending.current = controller;
    const version = ++draftVersion.current;
    const active = () => !controller.signal.aborted && currentInput(started, input.current);
    const failed = (message: string) => {
      if (!active()) return;
      setError(message);
      if (attachments.length && !useModel) setAttachments(current => current.map(item => ({ ...item, failed: true })));
    };
    setAnalyzing(true);
    setError("");
    try {
      const hasAttachments = attachments.length > 0;
      const customCards = knowledgeCards.slice(0, 50).map(({ id, title, summary, content, tags }) => ({ id, title, summary, content, tags }));
      let body: BodyInit;
      const headers = hasAttachments ? getUserAiHeaders() : { "Content-Type": "application/json", ...getUserAiHeaders() };
      if (hasAttachments) {
        const form = new FormData();
        form.append("text", text);
        form.append("tone", tone);
        form.append("compliance", "true");
        if (useModel) form.append("use_model", "true");
        if (customCards.length) form.append("knowledge_cards", JSON.stringify(customCards));
        attachments.forEach(({ file, manualOnly, manualText, restored }) => {
          // A restored attachment has extracted text only. Submit it through the text reader.
          if (restored) form.append("files", new Blob([manualText.trim() || file], { type: "text/plain" }), file.name + ".txt");
          else form.append("files", manualOnly ? new File([], file.name, { type: "image/jpeg" }) : file, file.name);
        });
        form.append("manual_texts", JSON.stringify(Object.fromEntries(attachments.flatMap(({ manualText }, index) =>
          manualText.trim() ? [[index, manualText]] : []))));
        body = form;
      } else {
        body = JSON.stringify({ text, tone, compliance: true, ...(useModel && { use_model: true }), ...(customCards.length && { knowledge_cards: customCards }) });
      }
      const response = await fetch(hasAttachments ? "/api/analyze/attachment" : "/api/analyze", { method: "POST", headers, body, signal: controller.signal });
      if (!active()) return;
      if (!response.ok) {
        const problem = hasAttachments ? await response.json().catch(() => null) : null;
        failed(problem?.error || "解析未完成，请重试。");
        return;
      }
      const data: AnalysisResult = await response.json();
      if (!active()) return;
      if (!data.record) reportMode("llm", data.mode);
      if (useModel && data.mode !== "live") {
        setError(data.draft_fallback_reason ?? "未配置 AI 服务。请检查 API 设置。");
        return;
      }
      if (hasAttachments && data.attachment_results?.length !== attachments.length) {
        failed("未收到完整的附件结果，请重试。");
        return;
      }
      if (data.attachment_results) {
        // A session-restored document has only extracted text. Carry forward the verified identity only for the same evidence.
        if (!evidenceChanged && parsedResult?.training_case === JFK_CASE_ID && attachments.length === 1
          && attachments[0].restored && !attachments[0].manualText && data.attachment_results[0]?.status === "parsed"
          && attachments[0].complianceText && attachments[0].complianceText === data.compliance_texts?.[0]) {
          data.training_case = JFK_CASE_ID;
        }
        data.attachment_results = data.attachment_results.map((result, index) =>
          attachments[index]?.restored ? { ...result, name: attachments[index].file.name } : result);
        setAttachments(attachments.map((item, index) => ({
          ...item, failed: false, result: data.attachment_results?.[index], complianceText: data.compliance_texts?.[index],
        })));
        if (!data.attachment_results.some(item => item.status === "parsed") && (parsedResult || !text.trim())) {
          setError(parsedResult ? "附件未核，保留原有解析结果与草稿。" : "请补录附件内容或重试。");
          return;
        }
        if (evidenceChanged || needsReading) setReviews({});
      }
      setInquiryId((current) => current || started.inquiryId);
      parsedInput.current = started;
      setTopicSelection(null);
      setInlineAnchorId("");
      setResult(data);
      setSelection(null);
      setShowOriginal(false);
      setEditing(false);
      setExpanded(false);
      setPrecheckStarted(true);
      const canReplaceDraft = draftVersion.current === version && untouched;
      setModelDraftAvailable(!canReplaceDraft && (useModel || needsReading || evidenceChanged));
      if (!canReplaceDraft && needsReading) setReviewDraft(true);
      if (canReplaceDraft) {
        setDraft(data.draft);
        setReviewDraft(false);
      }
      setCopyStatus("");
      requestAnimationFrame(() => {
        const board = workspace.current;
        if (inquiryEditor.current) inquiryEditor.current.scrollTop = 0;
        const inbox = board?.firstElementChild?.getBoundingClientRect();
        if (board && (board.getBoundingClientRect().top < 0 || (inbox?.bottom ?? 0) > innerHeight ||
          (draftHeading.current?.parentElement?.getBoundingClientRect().bottom ?? 0) > innerHeight)) {
          board.scrollIntoView({ block: "start" });
        }
      });
    } catch {
      failed("解析未完成，请重试。");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setAnalyzing(false);
      }
    }
  }

  async function mergeZhihu(ref: ZhihuRef, signal: AbortSignal, application?: string) {
    const anchor = availableAnchors.find(item => item.id === ref.anchor);
    if (!analysis || !draft || !anchor) throw new Error("请先解析询盘并保留双语草稿。");
    if (Math.max(draft.en.trim().length, draft.zh.trim().length) > 6000) throw new Error("请将每份草稿缩短至 6,000 字符后重试。");
    const checkDraft = (text: string) => customerCopyIssue(text, strategies, externalRoutes, inquiryId, ready, approvals);
    const issue = checkDraft(draft.en) || checkDraft(draft.zh);
    if (issue) throw new Error(issue + " 原草稿已保留。");
    const version = draftVersion.current;
    const started = input.current;
    const inquirySummary = JSON.stringify({
      ...Object.fromEntries((Object.keys(fieldNames) as (keyof typeof fieldNames)[]).flatMap((key) => {
        const field = analysis[key];
        return field && key !== "customer" && key !== "pickup_location" && key !== "destination_location"
          ? [[fieldNames[key], field.value]] : [];
      })),
      待确认: analysis.missing_fields,
      回信待确认问题: result?.ai_insights?.customer_questions,
    }).slice(0, 4000);
    const response = await fetch("/api/ai/assist", {
      method: "POST", signal, headers: { "Content-Type": "application/json", ...getUserAiHeaders() },
      body: JSON.stringify({
        action: "zhihu_merge", inquirySummary, anchorTitle: anchor.aliases[0],
        zhihuSummary: (application ? ref.summary + "\n本票应用：" + application : ref.summary).slice(0, 3000),
        currentDraftEn: draft.en, currentDraftZh: draft.zh,
      }),
    });
    const data = await response.json();
    if (!data.ok) {
      if (data.error === "AI 服务返回 HTTP 401。" || data.error === "未配置 AI 服务。") {
        throw new Error(`${data.error}请在 API 设置中检查 Key，或直接采纳话术。原草稿已保留。`);
      }
      throw new Error(data.error ?? "AI 融稿失败，原草稿已保留。");
    }
    if (signal.aborted || version !== draftVersion.current || !currentInput(started, input.current)) {
      throw new Error("询盘或草稿已更新，请重新融稿。");
    }
    if (typeof data.mergedEn !== "string" || !data.mergedEn.trim() || typeof data.mergedZh !== "string"
        || !data.mergedZh.trim() || typeof data.tip !== "string" || checkDraft(data.mergedEn) || checkDraft(data.mergedZh)) {
      throw new Error("AI 融稿未通过内容校验，原草稿已保留。");
    }
    draftVersion.current++;
    setDraft({ en: data.mergedEn, zh: data.mergedZh });
    setCopyStatus("");
    return data.tip;
  }

  async function copyReply(lang: "en" | "zh") {
    const content = draft?.[lang];
    if (!content?.trim()) return;
    const issue = customerCopyIssue(content, strategies, externalRoutes, inquiryId, ready, approvals);
    if (issue) { setCopyStatus(issue); return; }
    const label = lang === "en" ? "英文回复" : "中文回复";
    const editor = lang === "en" ? englishDraft : chineseDraft;
    const version = draftVersion.current;
    try {
      await navigator.clipboard.writeText(content);
      if (version === draftVersion.current) setCopyStatus("已复制" + label + "。");
    } catch {
      if (version !== draftVersion.current) return;
      editor.current?.focus();
      editor.current?.select();
      setCopyStatus("无法访问剪贴板，请手动复制已选中的" + label + "。");
    }
  }

  function guardManualCopy(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const { selectionStart, selectionEnd, value } = event.currentTarget;
    if (selectionStart === selectionEnd) return;
    const check = (part: string) => customerCopyIssue(part, strategies, externalRoutes, inquiryId, ready, approvals);
    const selection = value.slice(selectionStart, selectionEnd);
    const issue = check(value) || (selection !== value ? check(selection) : "");
    if (issue) { event.preventDefault(); setCopyStatus(issue); }
  }

  function adoptStrategy(en: string, zh: string) {
    draftVersion.current++;
    setDraft((current) => current && {
      en: insertEnglishSnippet(current.en, en),
      zh: insertChineseSnippet(current.zh, zh),
    });
    setCopyStatus("");
  }

  function viewDraft() {
    setEditing(true);
    setExpanded(true);
    requestAnimationFrame(() => {
      draftHeading.current?.focus({ preventScroll: true });
      draftHeading.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    });
  }

  function confirmOrder() {
    if (!selected || !analysis || !inquiryId) return;
    const matching = deskStrategies(analysis, text, listExternalRoutes()).flatMap(routeOptions)
      .some(({ id, etd }) => id === selected.id && etd === selected.etd);
    if (!matching) { setOrderError("该方案已失效，请重新查找航线后再确认。"); return; }
    try {
      if (!listOrders().some((item) => item.inquiry_id === inquiryId)) {
        addOrder(createOrder(`TP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, inquiryId, selected, analysis, new Date().toISOString(), text));
      }
      setSelected(null);
    } catch (error) {
      setOrderError(error instanceof RangeError ? error.message : "订单未保存，请检查浏览器存储权限后重试。");
    }
  }

  function openKnowledge(id: string, ref?: ZhihuRef) {
    const anchor = availableAnchors.find(item => item.id === id);
    if (anchor) setTopicSelection({ id: anchor.id, ref });
  }

  function openCheck(key: string | null = null, documents = false) {
    setSelection(key);
    requestAnimationFrame(() => document.getElementById(documents ? "desk-documents" : "desk-compliance")?.scrollIntoView());
  }

  function selectOfflineStage(stage: "mail" | "packing") {
    if (!offline || parsedResult?.record === stage) return;
    const next = offline[stage];
    setResult(next);
    setAttachments(restoreDeskAttachments(next.compliance_texts, next.attachment_results));
    if (untouched) setDraft(next.draft);
    else if (stage === "mail") setDraft(current => current && removePackingExperienceReplies(current));
    setReviewDraft(!untouched);
    setModelDraftAvailable(!untouched);
    setInlineAnchorId("");
    setTopicSelection(null);
    setReviews({});
    setSelection(null);
    setCopyStatus("");
  }

  function experience(anchor: ZhihuAnchor, inReply = false) {
    const article = (mailExperience || packingExperience) ? jfkExperienceByTopic[anchor.id] : undefined;
    const selectedReference = !article && !inReply ? topicSelection?.ref : undefined;
    return <div className={inReply ? layout.inlineExperience : layout.detailExperience}
      ref={inReply ? undefined : topicPost} tabIndex={inReply ? undefined : -1}
      aria-label={inReply ? undefined : article?.title ?? topicTitle(anchor)}>
      <ZhihuResults key={inquiryId + anchor.id + (article ? "-jfk" : "") + (selectedReference ? selectedReference.url + selectedReference.author : "")}
        anchor={anchor} analysis={analysis} offline={!!offline} article={article} selectedReference={selectedReference}
        onViewInTopics={inReply ? ref => openKnowledge(anchor.id, !offline && article ? undefined : ref) : undefined}
        onBack={inReply ? undefined : () => {
          setTopicSelection(null);
          if (topicIndex.current) topicIndex.current.open = true;
          requestAnimationFrame(() => {
            topicIndex.current?.scrollIntoView({ block: "start" });
            topicIndex.current?.querySelector("summary")?.focus({ preventScroll: true });
          });
        }}
        canAdopt={!!draft && !analyzing && !needsReading && !evidenceChanged}
        canMerge={!!draft?.en.trim() && !!draft.zh.trim() && !analyzing && !preparingAttachments && !needsReading && !evidenceChanged}
        draft={draft} onMerge={offline ? undefined : (ref, signal) => mergeZhihu(ref, signal, article?.application)}
        onAdopt={(en, zh) => {
          adoptStrategy(en, resolveZhihuSnippetZh(anchor, zh));
          setCopyStatus("已加入当前双语草稿");
          return "已加入当前双语草稿";
        }} />
    </div>;
  }

  const routes = (
    <div className={layout.routes} id="desk-routes">
      <div className={layout.routeHeading}>
        <h2 data-tour-target={!analysis ? "desk-routes" : undefined}><Ship size={18} />{analysis ? "航线资源" : "示例航线"}</h2>
        <Link href="/hub" className="inline-action">查看资源库 <ArrowRight size={13} /></Link>
      </div>
      <RouteMap origin={analysis ? analysis.pol?.value : products[0]?.pol}
        destinations={analysis ? analysis.pod?.value : products.slice(0, 2).map(product => product.pod)} pending={routeNeedsConfirmation} />
      {!analysis && <ul className={layout.samples}>{products.slice(0, 2).map((product, i) => <RouteLine key={product.id} product={product} main={!i} />)}</ul>}
      {analysis && !routeNeedsConfirmation && !missingContainer && !strategies.length && <p className="section-body muted">确认运输方式和起讫地后可查询航线。</p>}
      {routeNeedsConfirmation && <p className="section-body muted">请先核对运输方式、起运地和目的地。</p>}
      {missingContainer && <p className="section-body muted">请先确认箱型与箱量。</p>}
      {order && <div className="section-body"><Link href={`/timeline?order=${order.id}`} className="inline-action">查看已成交订单 {order.id} <ArrowRight size={14} /></Link></div>}
      {strategies.map((strategy) => {
        const product = strategy.mode === "成本价维护评估与特批模式" ? strategy.evaluated_product : undefined;
        const approval = product && approvals.find((item) => matchingApproval(item, inquiryId, product, ready));
        return <StrategyCard key={`${inquiryId}-${strategy.mode}-${strategy.pod}-${product?.id ?? ""}`} {...{ strategy, inquiryId, ready, approval }}
          onDraft={adoptStrategy} onViewDraft={viewDraft} onSelect={!offline && !order ? (route) => { setOrderError(""); setSelected(route); } : undefined}
          onApproval={(record) => setApprovals((current) => [...current.filter((item) => item.product_id !== record.product_id), record])} />;
      })}
      {alternateAir.length > 0 && <section className={styles.lane}><h3 className={styles.laneTitle}>HKG 备选</h3><ul className={styles.routeList}>{alternateAir.map((product) => <RouteLine key={product.id} product={product} />)}</ul></section>}
      {oceanBackup.length > 0 && <section className={styles.lane}><h3 className={styles.laneTitle}>海运备选 · 待核箱型</h3><ul className={styles.routeList}>{oceanBackup.map((product) => <RouteLine key={product.id} product={product} />)}</ul></section>}
    </div>
  );

  const routeSummary = routeNeedsConfirmation ? "请先核对起讫地和运输方式" : missingContainer ? "请先确认箱型与箱量"
    : strategies.length > 1 ? `${new Set(strategies.map(s => s.pod)).size} 个目的地 · ${new Set(strategies.map(s => s.mode)).size} 种策略`
    : strategies[0]?.mode === "外部供应商整合模式" ? "暂无本地报价 · 脱敏外采" : strategies[0]?.mode ?? "起讫地与运输方式待确认";

  return (
    <div className={`${styles.grid} ${layout.board}`} id="desk-top" data-parsed={!!analysis}>
      <div className={layout.summaryGrid} ref={workspace}>
      <Card className={layout.inbox} data-folded={!!result && !showOriginal}>
        <div className="panel-heading" data-tour-target="desk-inquiry">
          <h2><Inbox size={17} />询盘原文</h2>
          {result && <Button className={layout.fold} size="sm" variant="ghost" aria-expanded={showOriginal}
            onClick={() => setShowOriginal(!showOriginal)}>{showOriginal ? "收起原文" : "查看原文"}<ChevronDown size={15} /></Button>}
          {!offline && <label className={styles.samplePicker}>
            <span>测试询盘</span>
            <select aria-label="测试询盘" value={sampleId} disabled={preparingAttachments}
              onChange={(event) => void selectSample(event.target.value)}>
              <option value="">手动输入</option>
              <option value={jfkDemoInquiry}>JFK 路演询盘（本机原件）</option>
              {inquiries.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>}
        </div>
        {offline ? <div className={layout.offlineInput}>
          <Badge tone="info">脱敏预置记录 · 本地规则</Badge>
          <Textarea id="inquiry-text" aria-label="只读询盘原文" lang="en" value={text} readOnly />
          {parsedResult?.record === "packing" && <details><summary>查看预置箱单</summary>
            <pre>{parsedResult.compliance_texts?.[0]}</pre>
          </details>}
          <div className={layout.stageButtons}>
            <Button size="sm" variant={parsedResult?.record === "mail" ? "primary" : "secondary"} aria-pressed={parsedResult?.record === "mail"} onClick={() => selectOfflineStage("mail")}>1. 仅邮件</Button>
            <Button size="sm" variant={parsedResult?.record === "packing" ? "primary" : "secondary"} aria-pressed={parsedResult?.record === "packing"} onClick={() => selectOfflineStage("packing")}>2. 补箱单</Button>
          </div>
        </div> : <form className={styles.editor} onSubmit={analyze}>
          <div className={styles.inquiryActions}>
            {result ? <Badge tone="info" title={result.record ? recordTitle : undefined}>
              {result.model_record ? "大模型解析" : result.record ? "复用已解析记录 · 本地规则" : result.mode === "live" ? "实时 AI" : "本地规则"}
            </Badge>
              : <Badge tone={sample ? "accent" : "info"} title={sample?.source_note}>{sample?.source_label ?? "实时输入"}</Badge>}
            <Button variant="ghost" size="sm" disabled={(!text && !attachments.length) || analyzing || preparingAttachments}
              onClick={() => { changeText("", "", true); inquiryEditor.current?.focus(); }}><Eraser size={14} />清空重填</Button>
          </div>
          <Textarea id="inquiry-text" aria-label="英文邮件" ref={inquiryEditor} lang="en" rows={6} maxLength={20_000} value={text}
            placeholder="Paste an inquiry email…" onChange={(event) => changeText(event.target.value)}
            onPaste={event => {
              const { value, selectionStart, selectionEnd, maxLength } = event.currentTarget;
              if (!value || selectionStart !== 0 || selectionEnd !== value.length || !(parsedResult || draft || analyzing)) return;
              const next = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").slice(0, maxLength);
              if (!next.trim() || next.trim() === value.trim()) return;
              event.preventDefault();
              changeText(next, "", true);
            }}
            spellCheck={false} />
          <div className={`${styles.attachments} ${draggingAttachments ? styles.attachmentsDragging : ""}`}
            onDragOver={(event) => { event.preventDefault(); setDraggingAttachments(true); }}
            onDragLeave={() => setDraggingAttachments(false)}
            onDrop={(event) => { event.preventDefault(); setDraggingAttachments(false); addAttachments([...event.dataTransfer.files]); }}>
            <input ref={attachmentInput} hidden type="file" accept={attachmentAccept} multiple disabled={preparingAttachments}
              onChange={(event) => { addAttachments([...event.target.files ?? []]); event.currentTarget.value = ""; }} />
            <div className={layout.drop}>
              <Button type="button" variant="secondary" size="sm" disabled={preparingAttachments || attachments.length >= 3}
                onClick={() => attachmentInput.current?.click()}><Paperclip size={14} aria-hidden="true" />添加附件</Button>
              <details><summary>拖入附件 · 最多 3 个 / 10 MB</summary><small className="muted">支持拖入微信或手机相册保存的常见图片、PDF（文字型离线直读，扫描件配置视觉模型后可自动识图，未配置时显示「待补读」可手工补录）、TXT 和 EML。文本每份 2 MB，其他附件上传前每份限 5 MB，大图会尝试压缩。</small></details>
            </div>
            {result?.record === "mail" && !attachments.length && <Button variant="secondary" size="sm"
              disabled={preparingAttachments || analyzing} onClick={addDemoPacking}>补入演示箱单</Button>}
            {preparingAttachments && <p role="status" className="muted">正在准备图片附件…</p>}
            {attachments.map(({ id, file, result: attachment, manualText, manualOnly, failed, restored: fromSession }) => {
              const status: AttachmentStatus = analyzing ? "reading" : failed ? "failed" : attachment?.status ?? (manualOnly ? "needs_manual_text" : "selected");
              return <article className={styles.attachmentItem} key={id}>
              <div className={styles.attachmentLine}>
                <strong title={file.name}>{file.name}</strong>
                {status === "needs_manual_text" && <MascotBadge pose="alert" />}
                <Badge tone={status === "parsed" ? "accent" : status === "rejected" || status === "failed" ? "danger" : "warning"}>{attachmentStatusLabels[status]}</Badge>
                {fromSession && <Badge tone="info">已恢复文本</Badge>}
                {(manualText.trim() || attachment?.source === "manual") && <Badge tone="neutral">人工粘贴</Badge>}
                <Button type="button" variant="ghost" size="sm" disabled={preparingAttachments} aria-label={`移除附件 ${file.name}`}
                  onClick={() => {
                    const verified = attachment?.status === "parsed";
                    reviseInput(false, verified, !verified);
                    if (verified && (parsedResult?.training_case === JFK_CASE_ID || packingExperience)) {
                      setInlineAnchorId("");
                      setTopicSelection(null);
                      setDraft(current => current && removePackingExperienceReplies(current));
                    }
                    setError("");
                    setAttachments(current => current.filter(item => item.id !== id));
                  }}>移除</Button>
              </div>
              <details>
                <summary>查看提取摘要</summary>
                {attachment?.extracted_preview && <p className={styles.attachmentPreview}>{attachment.extracted_preview}</p>}
                {manualOnly && attachment?.source !== "manual" ? <p className="muted">{oversizedImageNote}</p>
                  : attachment?.note && <p className="muted">{attachment.note}</p>}
                <label className={styles.attachmentManual}>{status === "partial" ? "手动补录完整文本（含已提取部分）" : "手动补录文本"}
                  <Textarea rows={4} maxLength={12_000} disabled={analyzing} value={manualText}
                    onChange={(event) => updateAttachment(id, { manualText: event.target.value })} />
                </label>
                <Button type="button" variant="secondary" size="sm" disabled={analyzing}
                  aria-label={`重新解析附件 ${file.name}`} onClick={() => void analyze()}>重新解析</Button>
              </details>
              </article>;
            })}
          </div>
          {needsReading && result && !analyzing && <p className={layout.unverified} role="status">
            {evidenceAttachments.length ? "仅按已核资料，其他附件未核" : "仍按邮件，附件未核"}
          </p>}
          {error && <p className="error-text" role="alert">{error}</p>}
          <div className={layout.submit}>
            <label htmlFor="reply-tone">回复语气</label>
            <select id="reply-tone" aria-label="回复语气" value={tone} disabled={analyzing} onChange={(event) => setTone(event.target.value as ReplyTone)}>
              {(Object.keys(toneLabels) as ReplyTone[]).map((value) => <option key={value} value={value}>{toneLabels[value]}</option>)}
            </select>
            <Button type="submit" disabled={(!text.trim() && !attachments.length) || analyzing || preparingAttachments}>
              {analyzing ? <MascotBadge pose="carry" animate /> : <ScanLine size={16} />}
              {analyzing ? "解析中…" : result || (attachments.length > 0 && precheckStarted) ? "重新解析" : "解析询盘"}
            </Button>
          </div>
          {(result?.record || trainingEligible) && !needsReading && <Button type="button" variant="secondary" size="sm" disabled={analyzing || preparingAttachments}
            onClick={() => void analyze(undefined, true)}>用当前模型和知识卡重新解析</Button>}
        </form>}
      </Card>
      {result && analysis && precheck ? <section className={layout.overview} key={inquiryId} aria-label="询盘处理">
        <ShipmentSummary analysis={analysis} check={precheck} pending={routeNeedsConfirmation} jfkMailOnly={jfkMailOnly}
          entries={complianceEntries} onCheck={documents => openCheck(null, documents)}
          onWeight={() => setInlineAnchorId(inlineAnchorId === "air_chargeable_weight" ? "" : "air_chargeable_weight")}>
        <div className={layout.jumps}>
        <a className={layout.jump} href="#desk-routes" data-tour-target="desk-routes">
          <Route size={18} /><strong>航线资源</strong><span>{routeSummary}</span><ChevronRight size={16} />
        </a>
        <a className={layout.jump} href="#topics" onClick={() => setTopicSelection(null)}>
          <BookOpen size={18} /><strong>前辈怎么说</strong><span>{air ? "空运计费重" : suggested.length ? topicTitle(suggested[0]) : "查看话题索引"}</span><ChevronRight size={16} />
        </a>
        </div>
        </ShipmentSummary>
      </section> : <section className={layout.initial} aria-label="业务参考">
        {routes}
        <div className={layout.hint} data-tour-target="desk-analysis"><span data-tour-target="desk-compliance">合规预审</span>
          <ShieldCheck size={19} />解析后自动显示货物明细与成单诊断
          <a className="inline-action" href="#topics">前辈怎么说 <ChevronRight size={15} /></a>
        </div>
      </section>}
      <aside className={layout.rail}>
      {result && <Diagnosis result={result} followUp={result.risk.findings[0]?.verification_action} />}
      <Card className={styles.draft}>
        <div className={`panel-heading ${styles.draftHeading}`} data-tour-target="desk-reply">
          <h2 ref={draftHeading} tabIndex={-1}><Send size={17} />双语回复草稿</h2>
          {draft && precheck && reviewDraft && <Badge tone="warning">证据已更新，请复核草稿</Badge>}
          {expanded && result && !untouched && <Badge tone="neutral">当前草稿已编辑</Badge>}
          {expanded && result && untouched && (() => {
            const enSource = result.draft_sources?.en ?? result.draft_source;
            const zhSource = result.draft_sources?.zh ?? result.draft_source;
            if (enSource === "ai" && zhSource === "ai") return <Badge tone="accent">AI 生成草稿</Badge>;
            if (enSource === "ai" || zhSource === "ai") {
              return <Badge tone="warning" title={result.draft_fallback_reasons?.en ?? result.draft_fallback_reasons?.zh}>部分规则兜底</Badge>;
            }
            if (enSource === "rule_fallback" || result.draft_source === "rule_fallback") {
              return <Badge tone="warning" title={result.draft_fallback_reason}>规则模板兜底（校验回退）</Badge>;
            }
            return <Badge tone="neutral">本地规则草稿</Badge>;
          })()}
          {modelDraftAvailable && result && !untouched && <Button variant="secondary" disabled={analyzing} onClick={() => {
            draftVersion.current++;
            setDraft(result.draft);
            setModelDraftAvailable(false);
            setReviewDraft(false);
            setCopyStatus("");
          }}>替换为本次生成的草稿</Button>}
          {!draft && <p className="muted">解析询盘后生成回复。</p>}
        </div>
        {draft && <>
          <section className={layout.replyTopics} aria-label="知乎经验">
            <div><strong className={layout.zhihuHeading}><span className={layout.zhihuMark} aria-hidden="true">知乎</span>知乎经验{ticketTopics.length > 0 && " · " + ticketTopics.length + " 项"}</strong>
              <a className="inline-action" href="#topics" aria-label="跳到前辈怎么说" onClick={() => setTopicSelection(null)}><ChevronRight size={17} /></a></div>
            {ticketTopics.length ? <div className={layout.topicTags}>
              {ticketTopics.map(([id, label]) => <button type="button" key={id} aria-expanded={inlineAnchorId === id}
                onClick={() => setInlineAnchorId(inlineAnchorId === id ? "" : id)}>{label}</button>)}
            </div> : <a className="inline-action" href="#topics">查看本票相关知乎经验</a>}
            {inlineAnchor && experience(inlineAnchor, true)}
          </section>
          <div className={layout.replyContent}>
            <Tabs label="预览语言" value={language} onChange={next => {
              setLanguage(next);
              if (replyBody.current) replyBody.current.scrollTop = 0;
            }} items={[{ value: "zh", label: "中文" }, { value: "en", label: "EN" }]} />
            <div className={layout.replyBody} id="desk-reply-body" ref={replyBody} data-expanded={expanded}
              tabIndex={expanded && !editing ? 0 : undefined} aria-label="回信正文">
              {editing ? <label className={layout.replyEditor} htmlFor={"reply-" + language}>
                <span>{language === "en" ? "英文回复" : "中文回复"} {result && untouched && <DraftLanguageBadge
                  source={result.draft_sources?.[language] ?? result.draft_source} reason={result.draft_fallback_reasons?.[language]} />}</span>
                <Textarea key={language} id={"reply-" + language} lang={language} rows={8} value={draft[language]}
                  ref={language === "en" ? englishDraft : chineseDraft} disabled={analyzing} onCopy={guardManualCopy}
                  onChange={(event) => { draftVersion.current++; setDraft({ ...draft, [language]: event.target.value }); setCopyStatus(""); }} />
              </label> : <p lang={language} onCopy={event => event.preventDefault()}>{draft[language]}</p>}
            </div>
            <div className={layout.replyActions}>
              <Button size="sm" variant="secondary" aria-expanded={expanded} aria-controls="desk-reply-body" onClick={() => {
                setExpanded(!expanded);
                if (expanded) {
                  setEditing(false);
                  if (replyBody.current) replyBody.current.scrollTop = 0;
                }
              }}>{expanded ? "收起正文" : "展开正文"}</Button>
              <Button size="sm" variant="secondary" onClick={() => { setEditing(!editing); setExpanded(!editing); }}>
                {editing ? "完成编辑" : "编辑草稿"}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => copyReply(language)} disabled={analyzing || !draft[language].trim()}
                aria-label={language === "en" ? "复制英文回复" : "复制中文回复"}>
                <Copy size={14} />复制
              </Button>
              {trainingEligible && <Link className="button button-primary button-sm" href={jfkTrainingHref} prefetch={false}>以此案例去沙盘 ↗</Link>}
            </div>
            {copyStatus && <p className="muted" role="status">{copyStatus}</p>}
          </div>
        </>}
      </Card>
      </aside>
      </div>
      <section className={layout.details} aria-label="业务明细">
        {analysis && <div className={layout.detailBar}>
          <h2>业务详情</h2>
          <a href="#desk-fields">字段与证据</a>
          {!!analysis.cargo_items?.length && <a href="#desk-cargo">货物明细</a>}
          <a href="#desk-routes">航线资源</a>
          <a href="#topics">前辈怎么说</a>
          <button onClick={() => openCheck()}>合规预审</button>
          <a href="#desk-top">返回概览 ↑</a>
        </div>}
        {result && <Diagnosis result={result} followUp={result.risk.findings[0]?.verification_action} detailed />}
        {result && <InquiryReview result={result} onOpen={openKnowledge} />}
        {analysis && result && <div className={layout.fields} key={"fields-" + inquiryId} id="desk-fields">
          <div className={styles.diagnosisHeading}><h2><FileSearch size={18} />字段与证据</h2>
            <Badge tone={result.mode === "demo" ? "warning" : "accent"}
              title={result.record ? recordTitle : result.mode === "demo" ? "未配置模型或触发离线兜底，当前由本地规则引擎解析" : "已调用大模型结合知识库解析，关键字段已过原文证据校验"}>
              {result.model_record ? "大模型解析" : result.record ? "复用已解析记录 · 本地规则" : result.mode === "demo" ? "本地规则解析" : "大模型+知识库解析"}
            </Badge>
          </div>
          <ShipmentDetails analysis={analysis} />
          <dl className={styles.fields}>
            {(Object.keys(fieldNames) as (keyof typeof fieldNames)[]).map((key) => {
              if (key === "dimensions" && analysis.dimension_groups) {
                return analysis.dimension_groups.map(({ value, evidence_text }, index) => (
                  <div key={"dimension-group-" + index}><dt>尺寸明细 {index + 1}</dt><dd>
                    <details><summary>{value.pieces} 件 · {displayValue(value, "dimensions")}</summary><mark lang="en">{evidence_text}</mark></details>
                  </dd></div>
                ));
              }
              if (key === "hs6_candidates" && analysis.hs_assessment) return <HsField key={key} analysis={analysis} />;
              const field = analysis[key];
              if (!field) return null;
              if (key === "service_options" && analysis.transport_mode && Array.isArray(field.value)
                && field.value.length === 1 && field.value[0] === analysis.transport_mode.value) {
                return null;
              }
              const pieceUnit = key === "pieces"
                ? field.evidence_text.match(/(cartons?|ctns?|pieces?|pcs|crates?|packages?|pallets?|plts?|pkgs?|box(?:es)?|colli)\b|(箱(?!型)|件|托)/i)?.[0]
                : undefined;
              const summaryText = pieceUnit ? `${field.value} ${pieceUnit}` : displayValue(field.value, key);
              const translation = key === "commodity" && result.commodity_translation?.source === field.value
                ? result.commodity_translation.zh : undefined;
              return <div key={key}><dt>{fieldNames[key]}</dt><dd>
                <details><summary>{summaryText}{translation && "（" + translation + "）"}</summary><mark lang="en">{field.evidence_text}</mark></details>
                {key === "commodity" && analysis.commodity_clarity?.status === "vague" && <Badge tone="warning">AI 询盘辅助 · 模糊品名</Badge>}
                {key === "commodity" && analysis.commodity_clarity?.status === "clarified_by_attachment" &&
                  <small className="muted">同 PO 箱单已细化，待确认</small>}
              </dd></div>;
            })}
          </dl>
          {analysis.missing_fields.length > 0 && <section className={styles.part}>
            <h3>待确认字段</h3><div className={styles.badgeRow}>
              {analysis.missing_fields.map((field) => <Badge key={field}>{field}</Badge>)}
            </div>
          </section>}
        </div>}
        {analysis && precheck && <CargoDetails analysis={analysis} check={precheck} open={openCheck} />}
        {precheck && <div className={layout.precheck} id="desk-compliance">
          <CompliancePanel key={"compliance-" + precheck.inquiryId} check={precheck} entries={complianceEntries} stage={stage}
            selection={selection} setSelection={setSelection}
            mode={parsedInput.current && currentInput(parsedInput.current, input.current) ? result?.mode ?? "demo" : "demo"}
            edited={reviewDraft} onStage={value => { reviseInput(false, false); setStage(value); }}
            onReview={(id, record) => setReviews(current => ({ ...current, [id]: record }))}
            onAdopt={draft ? () => {
              draftVersion.current++;
              setDraft(current => current && adoptPrecheck(current, precheck.questions));
              viewDraft();
              setCopyStatus("已采纳合规缺项到双语草稿。");
            } : undefined} />
        </div>}
        <div className={layout.references}>
          {analysis && routes}
          <section className={layout.topics} id="topics">
            <h2><BookOpen size={20} aria-hidden="true" />前辈怎么说</h2>
            <div className={layout.topicBanner}>
              <span className={layout.zhihuMark} aria-hidden="true">知乎</span>
              <span><strong>知乎相关经验</strong><small>也许对你有帮助</small></span>
              <small>{offline || mailExperience || packingExperience ? "离线预整理" : "知乎检索 · 知识库整理"}</small>
            </div>
            {detailTopics.length > 0 && <div className={layout.topicTags}>
              {detailTopics.map(([id, label]) => <button key={id} type="button"
                aria-expanded={activeAnchor?.id === id} onClick={() => openKnowledge(id)}>{label}</button>)}
            </div>}
            {activeAnchor && experience(activeAnchor)}
            {compactQuestions.length > 0 && <div className={layout.compactQuestions} aria-label="本票相关问题">
              {compactQuestions.map(anchor => <button key={anchor.id} type="button"
                aria-expanded={activeAnchor?.id === anchor.id} onClick={() => openKnowledge(anchor.id)}>
                <span>{topicTitle(anchor)}</span><ChevronRight size={15} aria-hidden="true" />
              </button>)}
            </div>}
            <details className={layout.moreTopics} key={inquiryId} ref={topicIndex}>
              <summary>更多话题和关联知识卡</summary>
              <TopicIndex key={inquiryId} anchors={availableAnchors} suggested={suggested} analysis={analysis} onOpen={openKnowledge}>
                <ReviewCards cards={routeNeedsConfirmation ? [] : matchingReviews(knowledgeCards, inquiryScenes(analysis))} />
              </TopicIndex>
            </details>
          </section>
        </div>
      </section>
      <Dialog open={!!selected} onClose={() => setSelected(null)} title="人工确认成交">
        {selected && <div className={styles.strategyBody}>
          <p>{selected.pol} → {selected.pod} · ETD {selected.etd} · {selected.carrier_service}</p>
          <p className="muted">请确认客户已接受此方案。承运人回执和实际履约节点在时间线单独确认。</p>
          {orderError && <p role="alert" className="error-text">{orderError}</p>}
          <Button onClick={confirmOrder}>确认成交并保存订单</Button>
        </div>}
      </Dialog>
    </div>
  );
}
