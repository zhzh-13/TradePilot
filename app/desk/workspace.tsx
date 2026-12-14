"use client";

import Link from "next/link";
import { ArrowRight, BookOpen, Copy, Eraser, FileSearch, Inbox, Paperclip, ScanLine, Send, ShieldCheck, Ship } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Dialog, Textarea } from "@/components/ui";
import { MascotBadge } from "@/components/mascot-badge";
import { ReviewCards } from "@/components/review-card";
import { resolveZhihuSnippetZh, ZhihuResults } from "@/components/zhihu-results";
import { getUserAiHeaders } from "@/lib/client-ai";
import { customerCopyIssue, deskStrategies, matchingApproval, routeOptions, type FirstShipmentApproval } from "@/lib/desk-business";
import { insertChineseSnippet, insertEnglishSnippet, readDeskSession, writeDeskSession, type AnalysisResult, type DraftSource, type ReplyDraft } from "@/lib/desk-draft";
import { createOrder, inquiryScenes, matchingReviews } from "@/lib/fulfillment";
import { addOrder, listExternalRoutes, listOrders, useLocalAssets } from "@/lib/local-store";
import type { AiInsights, ReplyTone } from "@/lib/llm";
import type { AttachmentResult } from "@/lib/attachment-extract";
import { prepareAttachmentImage } from "@/lib/client-image";
import { imageAccept } from "@/lib/image-format";
import { evaluateRouteStrategy } from "@/lib/rules/route-strategy";
import { reportMode } from "@/lib/run-mode";
import type { ZhihuAnchor } from "@/lib/seed-data";
import type { InquiryAnalysis, InquirySample, RouteProduct, ZhihuRef } from "@/shared/schema";
import { RouteLine, StrategyCard } from "./strategy-cards";
import { RouteMap } from "./route-map";
import { CompliancePanel } from "./compliance-panel";
import type { PublicCompliance } from "@/lib/compliance-kb";
import { adoptPrecheck, buildPrecheck, currentInput, type ReviewRecord, type Stage } from "@/lib/rules/compliance-precheck";
import styles from "./workspace.module.css";

const complianceMail = "PO TP-1213. Please quote DDP to Ontario, CA 91761, USA via Los Angeles. Pickup: Foshan, China. POL: Yantian. Commodity: Furniture parts. 2 x 40HQ. Total gross weight: 28,500 kg. Value: USD 68,000. Can you confirm a fixed all-in price today?";
const compliancePacking = "PACKING LIST / PO TP-1213. Flat-packed kitchen cabinet sets for permanent wall installation. MDF panels and solid oak doors. Supplier-declared origin: China. 2 x 40HQ. TOTAL G.W. 28,500 KG.";

const fieldNames = {
  transport_mode: "运输方式", service_options: "服务选项", ocean_load: "海运装载方式",
  pickup_location: "提货地", pol: "起运港／机场", destination_location: "目的地线索", pod: "目的港／机场",
  customer: "发件人", commodity: "品名", stackable: "堆叠属性",
  hs6_candidates: "HS6 候选", pieces: "件数", gross_weight: "总毛重", dimensions: "单件尺寸",
  volume: "总体积", container: "箱型与箱量", chargeable_weight_kg: "预估计费重 CW", cargo_ready_date: "货好日",
  incoterm: "贸易条款", urgency: "时效诉求", isf_filer: "ISF 申报方", special_cargo: "特殊货属性",
  quote_requests: "客户询价关注项", additional_requirements: "附加要求",
} satisfies Record<Exclude<keyof InquiryAnalysis, "missing_fields" | "warnings" | "dimension_groups">, string>;

const businessLabels: Record<string, string> = {
  air: "空运", ocean: "海运", courier: "快递", fcl: "整柜（FCL）", lcl: "拼箱（LCL）",
  transit_time: "运输时效", routing: "路线", vessel: "船舶", rate_match: "比价", space: "舱位", direct_flight: "直飞",
};

const warningNames = {
  ambiguous_date: "货好日歧义", imperial_units: "英制单位", fcc: "FCC 无线核验",
  air_chargeable_weight: "空运计费重", battery_magnetism: "UN38.3 与磁检", isf: "ISF 10+2",
  transport_conflict: "运输方式冲突", origin_options: "多个起运机场", destination_area: "目的机场待确认",
  packing_confirmation: "件重尺待复核", packing_mismatch: "抬头与装箱明细不一致", past_schedule: "拟订船期已过期", stackability_conflict: "堆叠属性待确认",
};
const riskNames = {
  free_mail_impersonation: "免费邮箱身份核验", reply_to_mismatch: "Reply-To 域名不同",
  suspicious_link: "可疑外链", payment_change_pressure: "收款账户变更",
};
const warningAnchors: Partial<Record<keyof typeof warningNames, string>> = {
  transport_conflict: "terminals", origin_options: "terminals", destination_area: "terminals",
  packing_confirmation: "imperial_units", packing_mismatch: "imperial_units", past_schedule: "ocean-cutoff-vgm-si-cy",
};
const toneLabels: Record<ReplyTone, string> = { standard: "专业标准", proactive: "积极促单", strict: "严谨风控" };
type AttachmentStatus = "selected" | AttachmentResult["status"];
type AttachmentItem = {
  id: string; file: File; result?: AttachmentResult; complianceText?: string; manualText: string; manualOnly?: boolean;
};
const attachmentAccept = ".pdf," + imageAccept + ",.txt,.eml";
const oversizedImageNote = "此图片超过 5 MB，当前浏览器未能压缩。请转为较小的 JPG 或 PNG 后重传，或直接手动补录。";
const attachmentStatusLabels: Record<AttachmentStatus, string> = {
  selected: "待解析", parsed: "已解析", partial: "部分解析", needs_manual_text: "待补读", rejected: "未通过",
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

function Diagnosis({ insights }: { insights: AiInsights }) {
  return <section className={styles.diagnosis} aria-label="AI 询盘成单诊断卡">
    <div className={styles.diagnosisHeading}>
      <h3>AI 询盘成单诊断卡</h3><p>{insights.score >= 80 && <MascotBadge pose="cheer" />} <strong>{insights.score}</strong> / 100</p>
    </div>
    <dl className={styles.dimensions}>
      {(Object.keys(scoreLabels) as (keyof typeof scoreLabels)[]).map((key) => <div key={key}>
        <dt>{scoreLabels[key]}</dt><dd>{insights.dimensions[key]} / 25</dd>
      </div>)}
    </dl>
    <div><Badge tone="info" className={styles.profile}>{insights.profile_label}</Badge></div>
    <p><strong>跟单建议</strong> {insights.strategy_tip}</p>
    {insights.customer_questions.length > 0 && <div><h4>回信待确认问题</h4>
      <ul className={styles.checks}>{insights.customer_questions.map((question, index) => <li key={index}>{question}</li>)}</ul>
    </div>}
  </section>;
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

export function DeskWorkspace({ inquiries, products, anchors, complianceEntries }: {
  inquiries: InquirySample[];
  products: RouteProduct[];
  anchors: ZhihuAnchor[];
  complianceEntries: PublicCompliance[];
}) {
  const [sampleId, setSampleId] = useState(inquiries[0]?.id ?? "");
  const [text, setText] = useState(emailText(inquiries[0]));
  const [tone, setTone] = useState<ReplyTone>("standard");
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [draft, setDraft] = useState<ReplyDraft | null>(null);
  const draftHeading = useRef<HTMLHeadingElement>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const englishDraft = useRef<HTMLTextAreaElement>(null);
  const inquiryEditor = useRef<HTMLTextAreaElement>(null);
  const draftVersion = useRef(0);
  const [compliance, setCompliance] = useState(true);
  const [precheckStarted, setPrecheckStarted] = useState(false);
  const [stage, setStage] = useState<Stage>("初询");
  const [reviews, setReviews] = useState<Record<string, ReviewRecord>>({});
  const [reviewDraft, setReviewDraft] = useState(false);
  const input = useRef({ inquiryId: "", inputVersion: 0 });
  const pending = useRef<AbortController | null>(null);
  const parsedInput = useRef<typeof input.current | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState("");
  const [anchorId, setAnchorId] = useState("");
  const [restored, setRestored] = useState(false);
  const [inquiryId, setInquiryId] = useState("");
  const [approvals, setApprovals] = useState<FirstShipmentApproval[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [preparingAttachments, setPreparingAttachments] = useState(false);
  const [draggingAttachments, setDraggingAttachments] = useState(false);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<RouteProduct | null>(null);
  const [orderError, setOrderError] = useState("");
  const knowledge = useRef<HTMLElement>(null);
  useEffect(() => {
    const saved = readDeskSession();
    if (saved) {
      setSampleId(saved.sampleId);
      setText(saved.text);
      setResult(saved.result);
      setDraft(saved.draft);
      setTone(saved.tone ?? "standard");
      setInquiryId(saved.inquiryId ?? (saved.result ? crypto.randomUUID() : ""));
      setApprovals(saved.approvals ?? []);
    }
    setRestored(true);
  }, []);
  useEffect(() => {
    if (restored) writeDeskSession({ sampleId, text, result, draft, inquiryId, approvals, tone });
  }, [restored, sampleId, text, result, draft, inquiryId, approvals, tone]);
  const { externalRoutes, knowledgeCards, orders } = useLocalAssets();
  const order = orders.find((item) => item.inquiry_id === inquiryId);
  const sample = inquiries.find((item) => item.id === sampleId);
  const analysis = result?.analysis;
  const routeNeedsConfirmation = analysis?.warnings.some(({ code }) => code === "transport_conflict" || code === "origin_options");
  const missingContainer = analysis?.missing_fields.includes("箱型与箱量");
  const ready = analysis && !analysis.missing_fields.includes("明确的货好日") ? analysis.cargo_ready_date?.value : undefined;
  const strategies = analysis ? deskStrategies(analysis, text, externalRoutes) : [];
  const strategyAnchors = strategies.map(({ mode }) => ({
    优势直配模式: "own_advantage", 外部合作资源命中模式: "external_partner",
    外部供应商整合模式: "external_sourcing", 成本价维护评估与特批模式: "cost_approval",
  })[mode]);
  const suggested = [...new Set([
    ...(analysis?.warnings.map(({ code }) => warningAnchors[code] ?? code) ?? []),
    ...(result?.risk.findings.map(({ code }) => code) ?? []),
    ...(analysis?.missing_fields.flatMap((field) => anchors.find(({ aliases }) => aliases.includes(field))?.id ?? []) ?? []),
    ...strategyAnchors,
    ...(result ? [] : ["ambiguous_date", "fcc", "isf"]),
  ])].flatMap((id) => anchors.find((anchor) => anchor.id === id) ?? []);
  const activeAnchor = anchors.find(({ id }) => id === anchorId);
  const oceanBackup = analysis?.transport_mode?.value === "air" && /\bocean option\b/i.test(text)
    ? evaluateRouteStrategy({ transport_mode: "ocean", pol: "CNYTN", pod: "USLAX", cargo_ready_date: ready }).flatMap(routeOptions)
      .filter(({ resource_tier, pod }) => resource_tier === "own_advantage" && pod === "USLAX").slice(0, 2) : [];
  const alternateAir = analysis?.transport_mode?.value === "air" && /\bHKG as an alternative\b/i.test(text)
    ? deskStrategies({ ...analysis, pol: { value: "HKG", evidence_text: "HKG" } }, text, externalRoutes).flatMap(routeOptions) : [];

  const precheck = compliance && (result || precheckStarted) ? buildPrecheck({
    ...input.current, text, stage, reviews,
    attachments: attachments.map(item => ({ id: item.id, name: item.file.name, text: item.manualText.trim() || item.complianceText || "" })),
  }) : null;

  function reviseInput(newInquiry = false, clearReviews = true) {
    input.current = {
      inquiryId: newInquiry || !input.current.inquiryId ? crypto.randomUUID() : input.current.inquiryId,
      inputVersion: input.current.inputVersion + 1,
    };
    pending.current?.abort();
    pending.current = null;
    setAnalyzing(false);
    if (clearReviews) setReviews({});
    if (compliance && draft && !newInquiry) setReviewDraft(true);
  }

  function changeText(next: string, id = "", clearAttachments = false) {
    draftVersion.current++;
    const newInquiry = clearAttachments || !next.trim();
    reviseInput(newInquiry);
    if (newInquiry) {
      setPrecheckStarted(false);
      setReviewDraft(false);
    }
    setSampleId(id);
    setText(next);
    setResult(null);
    if (!compliance || newInquiry) setDraft(null);
    setInquiryId("");
    setApprovals([]);
    if (clearAttachments) setAttachments([]);
    setCopyStatus("");
    setError("");
    setAnchorId("");
  }

  async function addAttachments(files: File[]) {
    if (analyzing && !compliance || preparingAttachments || !files.length) return;
    if (attachments.length + files.length > 3) { setError("单次最多选择 3 个附件。"); return; }
    const started = input.current;
    setPreparingAttachments(true);
    setError("");
    try {
      const prepared: AttachmentItem[] = [];
      for (const file of files) {
        const preparedImage = await prepareAttachmentImage(file);
        const complianceText = /\.(txt|eml)$/i.test(file.name) && file.size <= 2 * 1024 * 1024 ? (await file.text()).slice(0, 12000) : undefined;
        prepared.push({ ...preparedImage, complianceText, id: crypto.randomUUID(), manualText: "" });
      }
      const next = [...attachments, ...prepared];
      if (next.reduce((sum, { file, manualOnly }) => sum + (manualOnly ? 0 : file.size), 0) > 10 * 1024 * 1024) {
        setError("附件总大小不能超过 10 MB。");
        return;
      }
      if (!currentInput(started, input.current)) return;
      reviseInput();
      setAttachments(next);
    } finally {
      setPreparingAttachments(false);
    }
  }

  function updateAttachment(id: string, patch: Partial<AttachmentItem>) {
    reviseInput();
    setAttachments((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  async function analyze(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (pending.current || preparingAttachments || (!text.trim() && !attachments.length)) return;
    if (!input.current.inquiryId) input.current = { ...input.current, inquiryId: crypto.randomUUID() };
    const started = input.current;
    const controller = new AbortController();
    pending.current = controller;
    const version = ++draftVersion.current;
    const active = () => !controller.signal.aborted && currentInput(started, input.current);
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
        if (compliance) form.append("compliance", "true");
        if (customCards.length) form.append("knowledge_cards", JSON.stringify(customCards));
        attachments.forEach(({ file, manualOnly }) => form.append("files",
          manualOnly ? new File([], file.name, { type: "image/jpeg" }) : file, file.name));
        form.append("manual_texts", JSON.stringify(Object.fromEntries(attachments.flatMap(({ manualText }, index) =>
          manualText.trim() ? [[index, manualText]] : []))));
        body = form;
      } else {
        body = JSON.stringify({ text, tone, ...(compliance && { compliance: true }), ...(customCards.length ? { knowledge_cards: customCards } : {}) });
      }
      const response = await fetch(hasAttachments ? "/api/analyze/attachment" : "/api/analyze", { method: "POST", headers, body, signal: controller.signal });
      if (!active()) return;
      if (!response.ok) {
        const problem = hasAttachments ? await response.json().catch(() => null) : null;
        if (active()) setError(problem?.error || "解析未完成，请重试。");
        return;
      }
      const { compliance_texts, ...data }: AnalysisResult = await response.json();
      if (!active()) return;
      reportMode("llm", data.mode);
      if (data.attachment_results) setAttachments(attachments.map((item, index) => ({
        ...item, result: data.attachment_results?.[index], complianceText: compliance_texts?.[index] ?? item.complianceText,
      })));
      setInquiryId((current) => current || started.inquiryId);
      parsedInput.current = started;
      setResult(data);
      if (compliance) setPrecheckStarted(true);
      if (!compliance || !draft && draftVersion.current === version) setDraft(data.draft);
      setCopyStatus("");
    } catch {
      if (active()) setError("解析未完成，请重试。");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setAnalyzing(false);
      }
    }
  }

  async function mergeZhihu(ref: ZhihuRef, signal: AbortSignal) {
    if (!analysis || !draft || !activeAnchor) throw new Error("请先解析询盘并保留双语草稿。");
    if (Math.max(draft.en.trim().length, draft.zh.trim().length) > 6000) throw new Error("请将每份草稿缩短至 6,000 字符后重试。");
    const version = draftVersion.current;
    const inquirySummary = JSON.stringify({
      ...Object.fromEntries((Object.keys(fieldNames) as (keyof typeof fieldNames)[]).flatMap((key) => {
        const field = analysis[key];
        return field && key !== "customer" ? [[fieldNames[key], field.value]] : [];
      })),
      待确认: analysis.missing_fields,
      回信待确认问题: result?.ai_insights?.customer_questions,
    }).slice(0, 4000);
    const response = await fetch("/api/ai/assist", {
      method: "POST", signal, headers: { "Content-Type": "application/json", ...getUserAiHeaders() },
      body: JSON.stringify({
        action: "zhihu_merge", inquirySummary, anchorTitle: activeAnchor.aliases[0],
        zhihuSummary: ref.summary.slice(0, 3000), currentDraftEn: draft.en, currentDraftZh: draft.zh,
      }),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.source === "none" && data.error === "未配置 AI 服务。"
      ? "请在 API 设置中配置 Key，或使用本地采纳。原草稿已保留。" : data.error ?? "AI 融稿失败，原草稿已保留。");
    if (signal.aborted || version !== draftVersion.current) throw new Error("草稿已更新，请重新融稿。");
    draftVersion.current++;
    setDraft({ en: data.mergedEn, zh: data.mergedZh });
    setCopyStatus("");
    return data.tip as string;
  }

  async function copyEnglish() {
    if (!draft?.en.trim()) return;
    const issue = customerCopyIssue(draft.en, strategies, externalRoutes, inquiryId, ready, approvals);
    if (issue) { setCopyStatus(issue); return; }
    try {
      await navigator.clipboard.writeText(draft.en);
      setCopyStatus("已复制英文回复。");
    } catch {
      englishDraft.current?.focus();
      englishDraft.current?.select();
      setCopyStatus("无法访问剪贴板，请手动复制已选中的英文回复。");
    }
  }

  function guardManualCopy(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const { selectionStart, selectionEnd, value } = event.currentTarget;
    const issue = customerCopyIssue(value.slice(selectionStart, selectionEnd), strategies, externalRoutes, inquiryId, ready, approvals);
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
    draftHeading.current?.focus({ preventScroll: true });
    draftHeading.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  function confirmOrder() {
    if (!selected || !analysis || !inquiryId) return;
    const matching = deskStrategies(analysis, text, listExternalRoutes()).flatMap(routeOptions)
      .some(({ id, etd }) => id === selected.id && etd === selected.etd);
    if (!matching) { setOrderError("该方案已失效，请重新查找航线后再确认。"); return; }
    try {
      if (!listOrders().some((item) => item.inquiry_id === inquiryId)) {
        addOrder(createOrder(`TP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, inquiryId, selected, analysis, new Date().toISOString()));
      }
      setSelected(null);
    } catch (error) {
      setOrderError(error instanceof RangeError ? error.message : "订单未保存，请检查浏览器存储权限后重试。");
    }
  }

  function openKnowledge(id: string) {
    setAnchorId(id);
    knowledge.current?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className={styles.grid}>
      <div className={styles.stack}>
        <Card className={styles.reader}>
          <div className="panel-heading"><h2><Inbox size={17} />询盘原文</h2><Badge tone={sample ? "accent" : "info"} title={sample?.source_note}>{sample?.source_label ?? "实时输入"}</Badge></div>
          <form className={styles.editor} onSubmit={analyze}>
            <label className={styles.complianceToggle} data-enabled={compliance}>
              <span className={styles.complianceToggleCopy}>
                <strong id="compliance-toggle-label">出海合规预审</strong>
                <Badge tone={compliance ? "accent" : "neutral"}>{compliance ? "已开启" : "已关闭"}</Badge>
                <small id="compliance-toggle-help">关闭后恢复原工作台</small>
              </span>
              <input type="checkbox" role="switch" aria-labelledby="compliance-toggle-label" aria-describedby="compliance-toggle-help"
                checked={compliance} onChange={event => {
                  reviseInput(false, false);
                  setCompliance(event.target.checked);
                }} />
            </label>
            {compliance && <div className={styles.badgeRow}>
              <Button variant="secondary" size="sm" onClick={() => changeText(complianceMail, "", true)}>载入合规预审样例（PO TP-1213 邮件）</Button>
              <Button variant="secondary" size="sm" disabled={preparingAttachments || attachments.length >= 3 || attachments.some(item => item.file.name === "02_PL.txt")}
                onClick={() => {
                  reviseInput();
                  const file = new File([compliancePacking], "02_PL.txt", { type: "text/plain" });
                  setAttachments(current => [...current, { id: crypto.randomUUID(), file, complianceText: compliancePacking, manualText: "" }]);
                }}>补入同 PO 箱单附件（02_PL.txt）</Button>
            </div>}
            <label className={styles.samplePicker}>
              <span>测试询盘</span>
              <select value={sampleId} disabled={analyzing && !compliance || preparingAttachments}
                onChange={(event) => { const id = event.target.value; changeText(emailText(inquiries.find((item) => item.id === id)), id, true); }}>
                <option value="">手动输入</option>
                {inquiries.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>
            <div className={styles.inquiryActions} data-tour-target="desk-inquiry">
              <label htmlFor="inquiry-text">英文邮件</label>
              <Button variant="ghost" size="sm" disabled={(!text && !attachments.length) || analyzing || preparingAttachments}
                onClick={() => { changeText("", "", true); inquiryEditor.current?.focus(); }}><Eraser size={14} />清空粘贴我的询盘</Button>
            </div>
            <Textarea id="inquiry-text" ref={inquiryEditor} lang="en" rows={18} maxLength={20_000} value={text}
              placeholder="Paste an inquiry email…" onChange={(event) => changeText(event.target.value)}
              disabled={analyzing && !compliance} spellCheck={false} className={styles.email} />
            <div className={`${styles.attachments} ${draggingAttachments ? styles.attachmentsDragging : ""}`}
              onDragOver={(event) => { event.preventDefault(); setDraggingAttachments(true); }}
              onDragLeave={() => setDraggingAttachments(false)}
              onDrop={(event) => { event.preventDefault(); setDraggingAttachments(false); addAttachments([...event.dataTransfer.files]); }}>
              <div className={styles.attachmentHeading}><strong>附件</strong><span>最多 3 个，总计 10 MB</span></div>
              <input ref={attachmentInput} hidden type="file" accept={attachmentAccept} multiple disabled={analyzing && !compliance || preparingAttachments}
                onChange={(event) => { addAttachments([...event.target.files ?? []]); event.currentTarget.value = ""; }} />
              <Button type="button" variant="secondary" size="sm" disabled={analyzing && !compliance || preparingAttachments || attachments.length >= 3}
                onClick={() => attachmentInput.current?.click()}><Paperclip size={14} aria-hidden="true" />选择附件</Button>
              <small className="muted">支持拖入微信或手机相册保存的常见图片、PDF（文字型离线直读，扫描件配置视觉模型后可自动识图，未配置时显示「待补读」可手工补录）、TXT 和 EML。文本每份 2 MB，其他附件上传前每份限 5 MB，大图会尝试压缩。</small>
              {preparingAttachments && <p role="status" className="muted">正在准备图片附件…</p>}
              {attachments.map(({ id, file, result: attachment, manualText, manualOnly }) => {
                const status = attachment?.status ?? (manualOnly ? "needs_manual_text" : "selected");
                const canSupplement = compliance || status === "needs_manual_text" || status === "partial" || attachment?.source === "manual";
                return <article className={styles.attachmentItem} key={id}>
                <div className={styles.attachmentLine}>
                  <strong title={file.name}>{file.name}</strong>
                  {status === "needs_manual_text" && <MascotBadge pose="alert" />}
                  <Badge tone={status === "parsed" ? "accent" : status === "rejected" ? "danger" : "warning"}>{attachmentStatusLabels[status]}</Badge>
                  <Button type="button" variant="ghost" size="sm" disabled={analyzing && !compliance || preparingAttachments} aria-label={`移除附件 ${file.name}`}
                    onClick={() => { reviseInput(); setAttachments((current) => current.filter((item) => item.id !== id)); }}>移除</Button>
                </div>
                {(attachment || manualOnly || compliance) && <details>
                  <summary>查看提取摘要</summary>
                  {attachment?.extracted_preview && <p className={styles.attachmentPreview}>{attachment.extracted_preview}</p>}
                  {manualOnly && attachment?.source !== "manual" ? <p className="muted">{oversizedImageNote}</p>
                    : attachment?.note && <p className="muted">{attachment.note}</p>}
                  {canSupplement && <>
                    <label className={styles.attachmentManual}>{status === "partial" ? "手动补录完整文本（含已提取部分）" : "手动补录文本"}
                      <Textarea rows={4} maxLength={12_000} disabled={analyzing} value={manualText}
                        onChange={(event) => updateAttachment(id, { manualText: event.target.value })} />
                    </label>
                    <Button type="button" variant="secondary" size="sm" disabled={analyzing}
                      aria-label={`重新解析附件 ${file.name}`} onClick={() => void analyze()}>重新解析</Button>
                  </>}
                </details>}
                </article>;
              })}
            </div>
            {error && <p className="error-text" role="alert">{error}</p>}
            <div className={styles.inquiryActions}>
              <label>回复语气 <select value={tone} disabled={analyzing} onChange={(event) => setTone(event.target.value as ReplyTone)}>
                {(Object.keys(toneLabels) as ReplyTone[]).map((value) => <option key={value} value={value}>{toneLabels[value]}</option>)}
              </select></label>
              <Button type="submit" disabled={(!text.trim() && !attachments.length) || analyzing || preparingAttachments}><ScanLine size={16} />{analyzing ? "解析中…" : result ? "重新解析" : "解析询盘"}</Button>
            </div>
          </form>
        </Card>
        <Card>
          <div className={`panel-heading ${styles.draftHeading}`} data-tour-target="desk-reply">
            <h2 ref={draftHeading} tabIndex={-1}><Send size={17} />双语回复草稿</h2>
            {result && (() => {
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
          </div>
          {draft ? <div className={styles.editor}>
            <div className={styles.draftLangRow}>
              <label htmlFor="reply-en">英文回复</label>
              {result && <DraftLanguageBadge source={result.draft_sources?.en ?? result.draft_source} reason={result.draft_fallback_reasons?.en} />}
            </div>
            <Textarea id="reply-en" lang="en" rows={10} value={draft.en} ref={englishDraft} disabled={analyzing} onCopy={guardManualCopy}
              onChange={(event) => { draftVersion.current++; setDraft({ ...draft, en: event.target.value }); setCopyStatus(""); }} />
            <Button variant="secondary" size="sm" onClick={copyEnglish} disabled={analyzing || !draft.en.trim()}>
              <Copy size={14} />复制英文回复
            </Button>
            {copyStatus && <p className="muted" role="status">{copyStatus}</p>}
            <div className={styles.draftLangRow}>
              <label htmlFor="reply-zh">中文回复</label>
              {result && <DraftLanguageBadge source={result.draft_sources?.zh ?? result.draft_source} reason={result.draft_fallback_reasons?.zh} />}
            </div>
            <Textarea id="reply-zh" lang="zh-CN" rows={8} value={draft.zh} disabled={analyzing} onCopy={guardManualCopy}
              onChange={(event) => { draftVersion.current++; setDraft({ ...draft, zh: event.target.value }); }} />
          </div> : <p className="section-body muted">解析询盘后生成回复。</p>}
        </Card>
      </div>

      <div className={styles.stack}>
        {precheck
          ? <CompliancePanel key={precheck.inquiryId} check={precheck} entries={complianceEntries} stage={stage}
              mode={parsedInput.current && currentInput(parsedInput.current, input.current) ? result?.mode ?? "demo" : "demo"}
              insights={parsedInput.current && currentInput(parsedInput.current, input.current) ? result?.ai_insights : null} edited={reviewDraft} onStage={value => { reviseInput(false, false); setStage(value); }}
              onReview={(id, record) => setReviews(current => ({ ...current, [id]: record }))}
              onAdopt={draft ? () => {
                draftVersion.current++;
                setDraft(current => current && adoptPrecheck(current, precheck.questions));
                setCopyStatus("已采纳合规缺项到双语草稿。");
              } : undefined} />
          : !compliance && result?.ai_insights && <Diagnosis insights={result.ai_insights} />}
        <Card>
          <div className="panel-heading" data-tour-target="desk-analysis"><h2><FileSearch size={17} />字段与证据</h2>
            {analyzing && result && <MascotBadge pose="carry" animate />}
            {result && <Badge tone={result.mode === "demo" ? "warning" : "accent"}
              title={result.mode === "demo" ? "未配置模型或触发离线兜底，当前由本地规则引擎解析" : "已调用大模型结合知识库解析，关键字段已过原文证据校验"}>
              {result.mode === "demo" ? "本地规则解析" : "大模型+知识库解析"}
            </Badge>}
          </div>
          {!analysis ? (
            <div className={styles.empty}>
              <MascotBadge pose={analyzing ? "carry" : "wave"} size="md" animate={analyzing}
                bubble={analyzing ? undefined : "贴入邮件，也可拖放 PDF 或截图。"} />
              <p>{analyzing ? "正在核对询盘字段…" : "等待解析"}</p>
              <span>起讫地 · 品名 · 件重尺 · 货好日 · 贸易条款</span>
            </div>
          ) : (
            <>
              <dl className={styles.fields}>
                {(Object.keys(fieldNames) as (keyof typeof fieldNames)[]).map((key) => {
                  if (key === "dimensions" && analysis.dimension_groups) {
                    return analysis.dimension_groups.map(({ value, evidence_text }, index) => (
                      <div key={"dimension-group-" + index}><dt>尺寸明细 {index + 1}</dt><dd>
                        <details><summary>{value.pieces} 件 · {displayValue(value, "dimensions")}</summary><mark lang="en">{evidence_text}</mark></details>
                      </dd></div>
                    ));
                  }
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
                  return <div key={key}><dt>{fieldNames[key]}</dt><dd>
                    <details><summary>{summaryText}</summary><mark lang="en">{field.evidence_text}</mark></details>
                  </dd></div>;
                })}
              </dl>
              {analysis.missing_fields.length > 0 && <section className={styles.part}>
                <h3>待确认字段</h3><div className={styles.badgeRow}>
                  {analysis.missing_fields.map((field) => <Badge key={field}>{field}</Badge>)}
                </div>
              </section>}
            </>
          )}
        </Card>
        <Card>
          <div className="panel-heading"><h2><ShieldCheck size={17} />歧义与风险 {result?.risk.level === "high" && <MascotBadge pose="alert" />}</h2>{result && <Badge tone={result.risk.level === "high" ? "danger" : result.risk.level === "medium" ? "warning" : "accent"}>{{ high: "高风险", medium: "待人工核验", low: "低风险" }[result.risk.level]}</Badge>}</div>
          <div className="section-body">
            {!result && <p className="muted">日期、单位、合规与邮件线索</p>}
            {result && !result.risk.findings.length && !result.analysis.warnings.length && <p className="muted">暂无命中项。</p>}
            {result?.risk.findings.map((item) => <article className={styles.finding} data-risk={result.risk.level} key={item.code}>
              <h3>{riskNames[item.code]}</h3><p>{item.verification_action}</p><mark lang="en">{item.evidence_text}</mark>
            </article>)}
            {analysis?.warnings.map((item) => <article className={styles.finding} key={item.code}>
              <h3>{warningNames[item.code]}</h3><p>{item.message}</p>
              {item.evidence_text && <mark lang="en">{item.evidence_text}</mark>}
              <button type="button" className="inline-action" onClick={() => openKnowledge(warningAnchors[item.code] ?? item.code)}>
                <BookOpen size={13} />查相关经验
              </button>
              {item.code === "destination_area" && <Link href="/hub?card=nyc-arrival-airport" className="inline-action">查看纽约机场核对卡</Link>}
            </article>)}
          </div>
        </Card>
      </div>

      <div className={styles.rail}>
        <Card>
          <div className="panel-heading" data-tour-target="desk-routes"><h2><Ship size={17} />航线资源</h2><Link href="/hub" className="inline-action">查看资源库 <ArrowRight size={13} /></Link></div>
          <RouteMap origin={analysis?.pol?.value} destinations={analysis?.pod?.value} pending={routeNeedsConfirmation} />
          {!analysis && <ul className={styles.routeList}>{products.slice(0, 2).map((product, i) => <RouteLine key={product.id} product={product} main={!i} />)}</ul>}
          {analysis && !routeNeedsConfirmation && !missingContainer && !strategies.length && <p className="section-body muted">确认运输方式和起讫地后可查询航线。</p>}
          {routeNeedsConfirmation && <p className="section-body muted">请先核对运输方式或按起运机场分别核价。</p>}
          {missingContainer && <p className="section-body muted">请先确认箱型与箱量。</p>}
          {order && <div className="section-body"><Link href={`/timeline?order=${order.id}`} className="inline-action">查看已成交订单 {order.id} <ArrowRight size={14} /></Link></div>}
          {strategies.map((strategy) => {
            const product = strategy.mode === "成本价维护评估与特批模式" ? strategy.evaluated_product : undefined;
            const approval = product && approvals.find((item) => matchingApproval(item, inquiryId, product, ready));
            return <StrategyCard key={`${inquiryId}-${strategy.mode}-${strategy.pod}-${product?.id ?? ""}`} {...{ strategy, inquiryId, ready, approval }}
              onDraft={adoptStrategy} onViewDraft={viewDraft} onSelect={!order ? (route) => { setOrderError(""); setSelected(route); } : undefined}
              onApproval={(record) => setApprovals((current) => [...current.filter((item) => item.product_id !== record.product_id), record])} />;
          })}
          {alternateAir.length > 0 && <section className={styles.lane}><h3 className={styles.laneTitle}>HKG 备选</h3><ul className={styles.routeList}>{alternateAir.map((product) => <RouteLine key={product.id} product={product} />)}</ul></section>}
          {oceanBackup.length > 0 && <section className={styles.lane}><h3 className={styles.laneTitle}>海运备选 · 待核箱型</h3><ul className={styles.routeList}>{oceanBackup.map((product) => <RouteLine key={product.id} product={product} />)}</ul></section>}
        </Card>
        <section className="panel" ref={knowledge}>
          <div className="panel-heading"><h2><BookOpen size={17} />前辈怎么说</h2><MascotBadge pose="scan" /></div>
          <div className={styles.knowledge}>
            <ReviewCards cards={routeNeedsConfirmation ? [] : matchingReviews(knowledgeCards, inquiryScenes(analysis))} />
            <div className={styles.anchorList}>
              {suggested.map((anchor) => <Button key={anchor.id} variant="secondary" size="sm"
                aria-pressed={anchorId === anchor.id} onClick={() => setAnchorId(anchor.id)}>{anchor.aliases[0]}</Button>)}
            </div>
            {activeAnchor && <ZhihuResults key={activeAnchor.id} anchor={activeAnchor} canAdopt={!!draft && !analyzing}
              draft={draft} onMerge={mergeZhihu} canMerge={!!draft?.en.trim() && !!draft.zh.trim() && !analyzing} onAdopt={(snippetEn, snippetZh) => {
                adoptStrategy(snippetEn, resolveZhihuSnippetZh(activeAnchor, snippetZh));
                return "已写入当前双语草稿。";
              }} />}
          </div>
        </section>
      </div>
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
