"use client";

import { ArrowRight, BookOpen, Check, ClipboardCheck, ListChecks, Plane, Ship, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

import type { TimelineReview } from "@/app/api/timeline/route";
import { Button, Dialog, Input, Textarea } from "@/components/ui";
import { MascotBadge } from "@/components/mascot-badge";
import { ReviewCardForm } from "@/components/review-card";
import { getUserAiHeaders } from "@/lib/client-ai";
import { confirmOrderNode, milestoneParts, sceneTags } from "@/lib/fulfillment";
import { AirTimeline, type AirDraftState } from "./air-timeline";
import { EvidenceFiles, EvidencePicker } from "./evidence-files";
import { oceanEvidenceScope, saveWithEvidence } from "@/lib/timeline-evidence";
import { addOrder, listOrders, useLocalAssets } from "@/lib/local-store";
import { OCEAN_MILESTONE_TEMPLATES } from "@/lib/rules/ocean-milestones";
import { customerReference, publicReferencePrefix, timelineFacts } from "@/lib/timeline-facts";
import type { DemoOrder, KnowledgeCard, MilestonePart } from "@/shared/schema";

import styles from "./timeline.module.css";

const dateTime = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Shanghai",
});

const nodeNotes: Record<string, string> = {
  booking: "待承运人书面确认。按回执核对起讫港、规格、货好日和当前班次。",
  empty_pickup: "待确认空柜提取。核对提柜时间、柜号和提箱记录，再安排装柜及重柜返场。",
  isf_ams: "分别核对 ISF 与 AMS 的责任方、实际装船计划及申报回执。",
  isf: "待进口方或授权代理反馈申报状态。按回执记录编号和时间。",
  cutoff: "按本航次通知分项核对补料、VGM 与进港截止时间，分别登记完成记录。",
  cargo_acceptance: "复核交仓时限、件重尺及适用的带电和磁性文件。",
  departure: "预计离港或起飞，实际时间待确认。收到承运人更新后再同步目的地预计到达时间。",
  arrival: "实际到达待确认。分别核对放货、可提状态和预约情况。",
  delivery: "等候车队或收货方提供提货、签收记录。",
  delivery_empty_return: "以承运人确认的免期、到货通知及实际放行时间为准。",
};

const confirmations: Record<string, string> = {
  booking: "已收到订舱确认，班次及截点详见回执。",
  empty_pickup: "车队已提空柜，提箱记录见凭据。",
  cutoff: "本票适用的截点事项已核对，完成情况见凭据。",
  isf: "已收到代理的申报回执。",
  arrival: "已确认实际到达，请继续核对放货和提货条件。",
  delivery: "已取得交付记录。",
};

function plannedTime(value: string) {
  const time = value.slice(11, 16);
  const day = value.slice(0, 10);
  const offset = value.slice(-6);
  if (time === "00:00" && offset === "+08:00") return `计划日期 ${day}`;
  return offset.startsWith("-") ? `计划 ${day} ${time} 目的地当地时间（UTC${offset}）`
    : `计划 ${dateTime.format(new Date(value))} 北京时间`;
}

function describeNode(milestone: DemoOrder["nodes"][number]) {
  const parts = milestoneParts.get(milestone.key);
  const received = parts?.filter(({ key }) => milestone.parts?.[key]).length ?? 0;
  const confirmed = parts ? received === parts.length : Boolean(milestone.confirmed_at && milestone.evidence_reference);
  const state = confirmed ? "confirmed" : received ? "partial" : "pending";
  const status = confirmed ? "已确认" : received ? "部分确认" : !parts && milestone.confirmed_at
    ? "早期记录" : milestone.scheduled_at ? "计划" : "待安排／待核";
  return { milestone, parts, state, status };
}

function oceanReceipt(order: DemoOrder, key: string, part?: MilestonePart) {
  const node = order.nodes.find(item => item.key === key);
  return part ? node?.parts?.[part] : node;
}

function OceanDocuments({ order, node, part }: { order: DemoOrder; node: string; part?: MilestonePart }) {
  const receipt = oceanReceipt(order, node, part);
  if (!receipt?.confirmed_at || !receipt.evidence_reference) return null;
  const scope = oceanEvidenceScope(order, node, receipt, part);
  function isCurrent() {
    const latest = listOrders().find(item => item.id === order.id);
    const now = latest && oceanReceipt(latest, node, part);
    return Boolean(latest && now?.confirmed_at && now.evidence_reference
      && oceanEvidenceScope(latest, node, now, part) === scope);
  }
  return <EvidenceFiles key={scope} scope={scope} supplement isCurrent={isCurrent} />;
}

function ActualEvidence({ confirmed_at, evidence_reference }: Pick<DemoOrder["nodes"][number], "confirmed_at" | "evidence_reference">) {
  return <>
    {confirmed_at && <time className={styles.actual} dateTime={confirmed_at}>
      实际 {confirmed_at.slice(0, 16).replace("T", " ")} UTC{confirmed_at.match(/[+-]\d{2}:\d{2}$/)?.[0]}
    </time>}
    {evidence_reference && <p className={styles.evidence}>
      {evidence_reference.startsWith(publicReferencePrefix) ? "对客凭据 " + evidence_reference.slice(publicReferencePrefix.length) : "凭据 " + evidence_reference}
    </p>}
  </>;
}

type Action = "progress" | "review";
type Progress = { en: string; zh: string };
type AiResult = { ok: false; error: string } | { ok: true; progress: Progress } | { ok: true; review: TimelineReview };

const emptyProgress: Progress = { en: "", zh: "" };

function OrderDrafts({ order, existing, example, complete, progress, setProgress }: {
  order: DemoOrder; existing?: KnowledgeCard; example?: KnowledgeCard; complete: boolean;
  progress: Progress; setProgress: (value: Progress) => void;
}) {
  const [review, setReview] = useState<TimelineReview>();
  const [busy, setBusy] = useState<Action>();
  const [notice, setNotice] = useState<{ action: Action; text: string }>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const { transport_mode, pol, pod } = order.product;
  const hasRecord = order.nodes.some(({ confirmed_at, parts }) => confirmed_at || (parts && Object.keys(parts).length));
  const registered = review ? timelineFacts(order).nodes.filter(({ actual }) => actual).length : 0;
  const suggestion = review && {
    title: review.title, summary: review.points.join("；").slice(0, 300),
    review_details: {
      scenario: `${transport_mode === "ocean" ? "海运" : "空运"} ${pol} → ${pod}`,
      evidence: `本票时间线登记了 ${registered} 项带凭据的实际节点或子项。`,
      actions: review.points.join("\n").slice(0, 400),
      outcome: "以本票时间线的已登记节点为准。",
      english: review.english, topics: [],
    },
  };

  async function generate(action: Action) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(action);
    setNotice(undefined);
    try {
      const response = await fetch("/api/timeline", {
        method: "POST", headers: { "Content-Type": "application/json", ...getUserAiHeaders() },
        body: JSON.stringify({ action, order }), signal: controller.signal,
      });
      const result: AiResult = await response.json();
      if (controller.signal.aborted) return;
      if (!result.ok) setNotice({ action, text: result.error + " 草稿已保留。" });
      else if ("progress" in result) setProgress(result.progress);
      else setReview(result.review);
    } catch {
      if (!controller.signal.aborted) setNotice({ action, text: "生成失败，草稿已保留。" });
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(undefined);
      }
    }
  }

  return <>
    <section className="panel" aria-label="对客进度播报">
      <div className="panel-heading"><h2>对客进度播报</h2></div>
      <div className={styles.draftBody}>
        <div><Button size="sm" variant="secondary" disabled={Boolean(busy)} data-tour-target="timeline-progress" onClick={() => void generate("progress")}>
          <Sparkles size={15} aria-hidden="true" />{busy === "progress" ? "正在生成…" : "生成双语播报"}
        </Button></div>
        <label className={styles.formField}>中文播报草稿
          <Textarea lang="zh-CN" rows={5} value={progress.zh} readOnly={busy === "progress"}
            onChange={(event) => setProgress({ ...progress, zh: event.target.value })} />
        </label>
        <label className={styles.formField}>英文播报草稿
          <Textarea lang="en" rows={5} value={progress.en} readOnly={busy === "progress"}
            onChange={(event) => setProgress({ ...progress, en: event.target.value })} />
        </label>
        {notice?.action === "progress" && <p className="muted" role="status">{notice.text}</p>}
      </div>
    </section>
    <section className="panel" aria-label="单票复盘">
      <div className="panel-heading" data-tour-target={hasRecord ? undefined : "timeline-review"}><h2><ClipboardCheck size={18} aria-hidden="true" /> 单票复盘</h2>
        {complete && <MascotBadge pose="cheer" />}</div>
      <div className={styles.reviewBody}>
        {hasRecord ? <>
          <p className="muted">核对计划与已确认节点、异常费用和客户沟通，记录可复用的处理经验。</p>
          <div className={styles.draftBody}>
            <div><Button size="sm" variant="secondary" disabled={Boolean(busy)} data-tour-target="timeline-review" onClick={() => void generate("review")}>
              <Sparkles size={15} aria-hidden="true" />{busy === "review" ? "正在生成…" : "生成 AI 履约复盘"}
            </Button></div>
            {notice?.action === "review" && <p className="muted" role="status">{notice.text}</p>}
            {review && <div className={styles.draftResult}>
              <h3>{review.title}</h3>
              <ul>{review.points.map((point, index) => <li key={index}>{point}</li>)}</ul>
              <p lang="en">{review.english}</p>
              <label className={styles.formField}>知乎分享初稿
                <Textarea rows={6} value={review.zhihu} onChange={(event) => setReview({ ...review, zhihu: event.target.value })} />
              </label>
            </div>}
          </div>
          <ReviewCardForm cardId={`review-${order.id}`} existing={existing} example={example} suggestion={suggestion}
            tags={order.review_tags ?? sceneTags(transport_mode, pol, pod)} />
        </> : <p className="muted">登记至少一个实际节点后可记录复盘。</p>}
      </div>
    </section>
  </>;
}

export function OrderTimeline({ initialOrder, demoOrder, airDemo, demoReview }: { initialOrder?: string; demoOrder: DemoOrder; airDemo: DemoOrder; demoReview: KnowledgeCard }) {
  const { orders, knowledgeCards } = useLocalAssets();
  const [orderId, setOrderId] = useState(initialOrder ?? "");
  const [oceanDrafts, setOceanDrafts] = useState<Record<string, Progress>>({});
  const [airDrafts, setAirDrafts] = useState<Record<string, AirDraftState>>({});
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<{ orderId: string; key: string; label: string; part?: MilestonePart } | null>(null);
  const [proof, setProof] = useState<File | null>(null);
  const [savingProof, setSavingProof] = useState(false);
  const pendingProof = useRef(false);
  const order = orderId ? orders.find((item) => item.id === orderId) : orders.at(-1);
  const draftKey = order ? JSON.stringify([order.id, order.confirmed_at]) : "";
  const otherOrders = orders.filter(({ id }) => id !== demoOrder.id && id !== airDemo.id);
  const selectedOtherId = otherOrders.find(({ id }) => id === order?.id)?.id ?? "";
  const missingOrder = orderId && !order;
  const mode = order?.product.transport_mode ?? "ocean";
  const ModeIcon = mode === "air" ? Plane : Ship;
  const milestones: DemoOrder["nodes"] = order?.nodes ?? OCEAN_MILESTONE_TEMPLATES.map((node) => ({ ...node, confirmed_at: null, scheduled_at: null }));
  const nodes = milestones.map(describeNode);
  const confirmedCount = nodes.filter(({ state }) => state === "confirmed").length;
  const pendingIndex = nodes.findIndex(({ state }) => state !== "confirmed");
  const deviations = new Map(order ? timelineFacts(order).nodes.map(({ key, dayDifference }) => [key as string, dayDifference]) : []);

  function closeConfirmation() {
    if (pendingProof.current) return;
    setProof(null);
    setConfirming(null);
    setError("");
  }

  async function confirmMilestone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingProof.current || !confirming) return;
    const { orderId, key, part } = confirming;
    const current = listOrders().find(item => item.id === orderId);
    const values = new FormData(event.currentTarget);
    pendingProof.current = true;
    setSavingProof(true);
    setError("");
    try {
      if (!current) throw new RangeError("订单已变更，请刷新后重新选择。");
      let reference = String(values.get("reference") ?? "").trim();
      if (values.has("publicReference")) {
        const allowed = customerReference(reference, current);
        if (!allowed) throw new RangeError("对客凭据须为 4–40 位字母、数字、短横线或下划线组成的独立编号。");
        reference = publicReferencePrefix + allowed;
      }
      const now = new Date();
      const actual = String(values.get("actual") ?? "");
      const proposed = confirmOrderNode(current, key, actual, reference, now, part);
      const receipt = oceanReceipt(proposed, key, part);
      if (proposed === current || !receipt?.confirmed_at) throw new RangeError("节点已更新，请关闭后重新查看。");
      const scope = oceanEvidenceScope(proposed, key, receipt, part);
      await saveWithEvidence(proof, scope, () => {
        const latest = listOrders().find(item => item.id === orderId);
        if (!latest || latest.confirmed_at !== current.confirmed_at || latest.inquiry_id !== current.inquiry_id) {
          throw new RangeError("订单已变更，请刷新后重新选择。");
        }
        const updated = confirmOrderNode(latest, key, actual, reference, now, part);
        if (updated === latest) throw new RangeError("节点已更新，请关闭后重新查看。");
        addOrder(updated);
      });
      setProof(null);
      setConfirming(null);
    } catch (cause) {
      setError(cause instanceof RangeError ? cause.message : "节点未保存，请检查浏览器存储权限后重试。");
    } finally { pendingProof.current = false; setSavingProof(false); }
  }

  function loadDemo(selected: DemoOrder) {
    try {
      if (!listOrders().some(({ id }) => id === selected.id)) addOrder(selected);
      setOrderId(selected.id);
      setError("");
    } catch {
      setError("演示订单未保存，请检查浏览器存储权限后重试。");
    }
  }

  return (
    <div className={styles.workspace}>
      <div className={styles.toolbar} data-tour-target="timeline-order" data-selected-order={order?.id}>
        <div className={styles.demoSwitch} role="group" aria-label="演示订单">
          <Button variant={order?.id === demoOrder.id ? "primary" : "ghost"} aria-pressed={order?.id === demoOrder.id}
            onClick={() => loadDemo(demoOrder)}>海运</Button>
          <Button variant={order?.id === airDemo.id ? "primary" : "ghost"} aria-pressed={order?.id === airDemo.id}
            onClick={() => loadDemo(airDemo)}>空运</Button>
        </div>
        {otherOrders.length > 0 && <label>其他订单
          <select value={selectedOtherId}
            onChange={(event) => { setOrderId(event.target.value); setError(""); }}>
            <option value="" disabled>请选择</option>
            {otherOrders.map(({ id }) => <option value={id} key={id}>{id}</option>)}
          </select>
        </label>}
        <Link className="inline-action" href="/hub?card=planned-and-actual-milestones">
          <BookOpen size={15} aria-hidden="true" />查看 ETD、ETA 与 ATD 说明
        </Link>
      </div>
      {error && !confirming && <p className="error-text" role="alert">{error}</p>}
      {order && mode === "air" ? <AirTimeline key={draftKey} order={order} demo={airDemo} draftState={airDrafts[draftKey]}
        onDraftChange={value => setAirDrafts(previous => ({ ...previous, [draftKey]: value }))}
        review={knowledgeCards.find(({ id }) => id === `review-${order.id}`)} /> : <div className={styles.dispatch}>
        <section className={`panel ${styles.manifest}`} aria-label="运输计划">
          <div className={styles.photo} data-mode={mode}>
            {order ? <>
              <div className={styles.tags}>
                <span><ModeIcon size={14} aria-hidden="true" />{mode === "air" ? "空运" : "海运"}</span>
                {order.id === demoOrder.id && <span>演示订单</span>}
              </div>
              <h2>{order.product.pol} <ArrowRight size={22} aria-label="至" /> {order.product.pod}</h2>
              <p>{order.product.carrier_service}</p>
            </> : <h2>运输计划</h2>}
          </div>
          {order ? <div className={styles.plan}>
            <h3>运输计划</h3>
            <dl>
              <div><dt>规格箱型</dt><dd>{order.product.unit_type}</dd></div>
              <div><dt>成交确认时间</dt><dd><time dateTime={order.confirmed_at}>{dateTime.format(new Date(order.confirmed_at))} 北京时间</time></dd></div>
              <div><dt>截关日期</dt><dd><time dateTime={order.product.cut_off}>{order.product.cut_off}</time></dd></div>
              <div><dt>计划 ETD</dt><dd><time dateTime={order.product.etd}>{order.product.etd}</time></dd></div>
              <div><dt>计划 ETA</dt><dd><time dateTime={order.product.eta}>{order.product.eta}</time></dd></div>
              <div><dt>本地订单</dt><dd>{orders.length} 票</dd></div>
            </dl>
          </div> : <div className={styles.empty}>
            <h3>{missingOrder ? `未找到订单 ${orderId}` : "暂无已确认订单。"}</h3>
            {missingOrder && otherOrders.length > 0
              ? <p>可从上方选择其他订单，或点击「海运」「空运」查看演示。</p>
              : <p>点击上方「海运」或「空运」查看演示，也可在<Link className="inline-action" href="/desk">询盘工作台</Link>确认成交。</p>}
          </div>}
        </section>
        <section className={`panel ${styles.execution}`}>
          <div className={styles.executionHead} data-tour-target={pendingIndex < 0 ? "timeline-execution" : undefined}>
            <h2><ListChecks size={19} aria-hidden="true" />{order ? "履约执行" : "美线海运标准节点"}</h2>
            {order && <p role="status">已确认 <strong>{confirmedCount} / {nodes.length}</strong> 个节点</p>}
          </div>
          {order && <div className={styles.segments} aria-hidden="true">
            {nodes.map(({ milestone, state }) => <span key={milestone.key} data-state={state} />)}
          </div>}
          {nodes.length === 0 && <p className="muted">暂无已安排的履约节点。</p>}
          <ol className={styles.timeline}>
            {nodes.map(({ milestone, parts, state, status }, index) => {
              const deviation = deviations.get(milestone.key);
              const note = !parts && state === "confirmed" ? milestone.key === "departure"
                ? (mode === "air" ? "已起飞，已登记 ATD。" : "已离港，已登记 ATD。") : confirmations[milestone.key] : nodeNotes[milestone.key];
              return <li key={milestone.key} data-state={state}>
                <span className={styles.marker} aria-hidden="true">{state === "confirmed" ? <Check size={15} /> : index + 1}</span>
                <div className={styles.node}>
                  <div className={styles.nodeHead} data-tour-target={index === pendingIndex ? "timeline-execution" : undefined}>
                    <h3>{milestone.label}</h3>
                    {order && (deviation || index === pendingIndex)
                      ? <MascotBadge pose={deviation ? "alert" : "carry"}
                        bubble={deviation ? `比计划${deviation > 0 ? "晚" : "早"} ${Math.abs(deviation)} 天` : undefined} /> : null}
                    {order && <span className={styles.status} data-state={state}>{status}</span>}
                  </div>
                  {note && <p className={styles.note}>{note}</p>}
                  {milestone.scheduled_at ? <time className={styles.scheduled} dateTime={milestone.scheduled_at}>{plannedTime(milestone.scheduled_at)}</time>
                    : order && state !== "confirmed" && <p className={styles.scheduled}>计划时间待核</p>}
                  {parts && (milestone.confirmed_at || milestone.evidence_reference) && <p className={styles.note}>早期合并记录，具体事项待核。</p>}
                  <ActualEvidence confirmed_at={milestone.confirmed_at} evidence_reference={milestone.evidence_reference} />
                  {order && !parts && <OceanDocuments order={order} node={milestone.key} />}
                  {order && parts && <div className={styles.parts}>
                    {parts.map(({ key, label }) => {
                      const receipt = milestone.parts?.[key];
                      return <section key={key} aria-label={label}>
                        <div className={styles.nodeHead}>
                          <h4>{label}</h4>
                          <span className={styles.status} data-state={receipt ? "confirmed" : "pending"}>{receipt ? "已确认" : "待核"}</span>
                        </div>
                        {receipt ? <><ActualEvidence {...receipt} /><OceanDocuments order={order} node={milestone.key} part={key} /></>
                          : <Button size="sm" variant="secondary"
                          onClick={() => { setConfirming({ orderId: order.id, key: milestone.key, label, part: key }); setError(""); }}
                          aria-label={`确认子项 ${label}`}>登记实际与凭据</Button>}
                      </section>;
                    })}
                  </div>}
                  {order && !parts && !milestone.confirmed_at && <Button size="sm" variant="secondary"
                    onClick={() => { setConfirming({ orderId: order.id, key: milestone.key, label: milestone.label }); setError(""); }}
                    aria-label={`确认节点 ${milestone.label}`}>登记实际与凭据</Button>}
                </div>
              </li>;
            })}
          </ol>
        </section>
        <div className={styles.review}>
          {order ? <OrderDrafts key={draftKey} order={order} progress={oceanDrafts[draftKey] ?? emptyProgress}
            setProgress={value => setOceanDrafts(previous => ({ ...previous, [draftKey]: value }))} complete={nodes.length > 0 && confirmedCount === nodes.length} existing={knowledgeCards.find(({ id }) => id === `review-${order.id}`)}
            example={order.id === demoOrder.id ? demoReview : undefined} /> : <section className="panel">
            <div className="panel-heading"><h2><ClipboardCheck size={18} aria-hidden="true" /> 单票复盘</h2></div>
            <div className={styles.reviewBody} data-tour-target="timeline-review"><p className="muted">成交后可记录履约复盘。</p></div>
          </section>}
        </div>
      </div>}
      <Dialog open={!!confirming} title={`登记实际节点 ${confirming?.label ?? ""}`} onClose={closeConfirmation}>
        {confirming && <form className={styles.routeForm} onSubmit={confirmMilestone}>
          <label className={styles.formField}>{confirming.key === "departure" ? "实际离港／起飞 ATD（含时区）" : "实际时间（含时区）"}
            <Input name="actual" placeholder="2026-12-06T13:15+08:00" maxLength={35} required /></label>
          <label className={styles.formField}>凭据编号或来源摘要
            <Input name="reference" placeholder={confirming.part === "empty_return" ? "如设备交接单 EIR 编号或还空回执" : undefined} maxLength={160} required />
          </label>
          <label className={styles.checkbox}><input type="checkbox" name="publicReference" /> 仅将文字编号用于对客播报</label>
          <EvidencePicker file={proof} pick={file => { setProof(file); setError(""); }} disabled={savingProof} />
          {error && <p role="alert" className="error-text">{error}</p>}
          <div><Button type="submit" disabled={savingProof}>{savingProof ? "保存中…" : "保存实际节点"}</Button></div>
        </form>}
      </Dialog>
    </div>
  );
}
