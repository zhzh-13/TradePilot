"use client";

import Link from "next/link";
import { ArrowRight, ArrowUp, Copy, Plane, Ship } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { Badge, Button, Input, Textarea } from "@/components/ui";
import { approvedFirstShipment, routeOptions, sourcingText, type FirstShipmentApproval } from "@/lib/desk-business";
import { canReleaseQuote, customerChecks, negotiationReply } from "@/lib/rules/route-strategy";
import type { RouteProduct, SourcingRequest, StrategyResult } from "@/shared/schema";
import styles from "./workspace.module.css";

type CostStrategy = Extract<StrategyResult, { mode: "成本价维护评估与特批模式" }>;
const costUnit = (product: RouteProduct) => product.transport_mode === "air" ? "kg" : product.unit_type;

function DraftAction({ children, onWrite, onViewDraft }: { children: ReactNode; onWrite: () => void; onViewDraft: () => void }) {
  const [written, setWritten] = useState(false);
  return <div className={styles.draftActions}>
    <Button variant="secondary" size="sm" onClick={() => { onWrite(); setWritten(true); }}>{children}</Button>
    <span role="status">{written ? "已写入双语草稿" : ""}</span>
    {written && <Button variant="ghost" size="sm" onClick={onViewDraft}>查看草稿 <ArrowUp size={14} aria-hidden="true" /></Button>}
  </div>;
}

export function RouteLine({ product, main, alternatePort, onSelect }: {
  product: RouteProduct; main?: boolean; alternatePort?: boolean; onSelect?: (product: RouteProduct) => void;
}) {
  const Icon = product.transport_mode === "air" ? Plane : Ship;
  const external = product.cost_floor_usd !== null && product.resource_tier === "external_partner";
  return <li className={styles.route} data-tier={external ? "external" : main ? "primary" : "alternate"}>
    <strong><Icon size={15} aria-hidden="true" />{product.pol}<ArrowRight size={12} aria-hidden="true" />{product.pod}</strong>
    <Badge tone={main || external ? "accent" : "neutral"}>{external ? "商务新录入·外部合作资源" : main ? "主推" : alternatePort ? "邻港备选" : "备选"}</Badge>
    <p>{product.carrier_service}</p>
    <small>{product.transit_days} 天 · {product.unit_type} · ETD {product.etd} · ETA {product.eta}</small>
    <small className={styles.price}>{!external && "示例产品 · "}指导价 <b>USD {product.guide_quote_usd}</b>／{costUnit(product)} · 有效至 {product.valid_until}</small>
    {product.advantage_tags.length > 0 && <small>{product.advantage_tags.join(" · ")}</small>}
    {product.cost_floor_usd === null && <small>{product.remarks}</small>}
    {alternatePort && <small>需确认收货人接受替代港，并另算目的港及末端费用。</small>}
    {external && <small className={styles.internal}>内部 · {product.supplier_code} · 成本 USD {product.cost_floor_usd}／{costUnit(product)}。使用前须复核舱位及费用。</small>}
    {onSelect && <div><Button variant="secondary" size="sm" onClick={() => onSelect(product)}>确认使用此方案成交</Button></div>}
  </li>;
}

function SourcingCard({ request }: { request: SourcingRequest }) {
  const [show, setShow] = useState(false);
  const [commodity, setCommodity] = useState(request.commodity);
  const [checked, setChecked] = useState(false);
  const [status, setStatus] = useState("");
  const preview = useRef<HTMLTextAreaElement>(null);
  const content = sourcingText(request, commodity);
  const query = new URLSearchParams({ mode: request.transport_mode, pol: request.pol, pod: request.pod });
  if (request.container) query.set("unit", request.container.unit_type);
  if (request.chargeable_weight_kg) query.set("cw", String(request.chargeable_weight_kg));

  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setStatus("已复制脱敏外采单。");
    } catch {
      preview.current?.focus();
      preview.current?.select();
      setStatus("剪贴板不可用，可手动复制已选中的外采单。");
    }
  }

  return <div className={styles.strategyBody}>
    <p className="muted">{request.transport_mode === "air"
      ? "本地报价库暂无该航线的可用报价。请按实际诉求核查直飞／中转航班、运价及舱位，外部报价可录入外采单。"
      : "本地报价库暂无该航线的可用报价。请核查实际船期、舱位、费用及有效期，外部报价可录入外采单。"}</p>
    {!show ? <div><Button size="sm" onClick={() => setShow(true)}>生成脱敏外采单</Button></div> : <>
      <label>通用品名 <Input value={commodity} maxLength={80} onChange={(event) => {
        setCommodity(event.target.value); setChecked(false); setStatus("");
      }} /></label>
      <label>脱敏外采单 <Textarea value={content} ref={preview} readOnly rows={8} /></label>
      <label className={styles.checkLabel}><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} /> 我已核对单内仅有通用品名和运输要求</label>
      <div className={styles.badgeRow}>
        <Button variant="secondary" size="sm" disabled={!checked} onClick={copy}><Copy size={14} />复制外采单</Button>
        <Link href={`/hub?${query}`} className="inline-action">商务录入外部报价 <ArrowRight size={14} /></Link>
      </div>
      {status && <p role="status">{status}</p>}
    </>}
  </div>;
}

function CostApproval({ strategy, inquiryId, ready, approval, onApproval, onDraft, onViewDraft }: {
  strategy: CostStrategy; inquiryId: string; ready?: string; approval?: FirstShipmentApproval;
  onApproval: (approval: FirstShipmentApproval) => void; onDraft: (en: string, zh: string) => void;
  onViewDraft: () => void;
}) {
  const [profile, setProfile] = useState<FirstShipmentApproval["customer_profile"]>(approval?.customer_profile ?? "unverified");
  const [quantity, setQuantity] = useState(approval?.expected_monthly_units?.toString() ?? "");
  const [rate, setRate] = useState("");
  const [reference, setReference] = useState("");
  const [verified, setVerified] = useState(false);
  const product = strategy.evaluated_product;
  const floor = product.cost_floor_usd;
  const approved = approvedFirstShipment(approval);
  const declined = approval?.supervisor_approval === "declined";
  const sameScope = rate !== "" && canReleaseQuote(Number(rate), floor, approved);
  const canUseRate = sameScope && approval?.supervisor_approval !== "pending";
  const validReady = Boolean(ready && z.iso.date().safeParse(ready).success && ready <= product.cut_off);
  const eligible = profile !== "price_shopper";
  function requestApproval() {
    if (!strategy.approval_card || !ready || !validReady || !eligible || !verified || (quantity && (!Number.isInteger(Number(quantity)) || Number(quantity) < 1))) return;
    onApproval({ ...strategy.approval_card, inquiryId, cargo_ready_date: ready,
      customer_profile: profile, expected_monthly_units: quantity ? Number(quantity) : null, rationale: customerChecks[profile] });
  }

  return <div className={styles.strategyBody}>
    <h4>客户潜力与本票底价核验</h4>
    <ul className={styles.checks}>{[customerChecks[profile], ...strategy.customer_checks.slice(1)].map((check) => <li key={check}>{check}</li>)}</ul>
    {floor === null && <p className="muted">示例航线未登记内部成本。请先核实实际航线和费用，再录入真实报价。</p>}
    {floor !== null && !approval && <>
      <label>客户类型 <select value={profile} onChange={(event) => {
        setProfile(event.target.value as typeof profile); setVerified(false);
      }}>
        <option value="unverified">待核验</option><option value="high_potential_direct">高潜直客</option>
        <option value="existing">已有客户</option><option value="price_shopper">纯比价散客</option>
      </select></label>
      {eligible && <>
        <label>预计月量（{product.transport_mode === "air" ? "票" : "柜"}，选填） <Input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
        <label className={styles.checkLabel}><input type="checkbox" checked={verified} onChange={(event) => setVerified(event.target.checked)} /> 已核实为该客户的首单及后续出货潜力</label>
        {!validReady && <p className="muted">申请前须确认完整货好日。</p>}
        <div><Button variant="secondary" size="sm" disabled={!verified || !validReady} onClick={requestApproval}>生成首单成本价特批卡</Button></div>
      </>}
    </>}
    {approval && <div className={styles.internal}>
      <h4>首单成本价特批卡 <Badge tone={approved ? "accent" : declined ? "danger" : "warning"}>{approved ? "已记录主管批准" : declined ? "已记录主管驳回" : "待主管审批"}</Badge></h4>
      <p>{product.pol} → {product.pod} · {product.carrier_service} · 货好日 {approval.cargo_ready_date} · ETD {approval.sailing_etd}</p>
      <p>仅限本询盘首单 · 产品 {approval.product_id}{approval.expected_monthly_units ? ` · 预计月量 ${approval.expected_monthly_units}` : ""}</p>
      {approved ? <p>内部批准凭证 {approval.reference}</p> : declined ? <p>首单成本支持未获批准。可按常规报价重新评估。</p> : <>
        <label>主管批准凭证 <Input value={reference} maxLength={120} onChange={(event) => setReference(event.target.value)} placeholder="录入已取得的批准回执编号" /></label>
        <div className={styles.badgeRow}>
          <Button variant="secondary" size="sm" disabled={!reference.trim()} onClick={() => onApproval({
            ...approval, supervisor_approval: "approved", reference: reference.trim(),
          })}>记录已取得的主管批准</Button>
          <Button variant="secondary" size="sm" onClick={() => onApproval({ ...approval, supervisor_approval: "declined" })}>记录主管驳回</Button>
        </div>
      </>}
    </div>}
    {floor !== null && <><p className={styles.internal}>内部 · 底价 USD {floor}／{costUnit(product)} · 等于底价须核对本票主管批准。</p>
    <label>拟对客运价 (USD／{costUnit(product)}) <Input type="number" min="0" step="0.01" value={rate} onChange={(event) => setRate(event.target.value)} /></label>
    {rate !== "" && <p className={!canUseRate ? "error-text" : "muted"} role="status">{Number(rate) < floor ? "低于底价，已拦截。"
      : !canUseRate ? declined ? "首单支持未获批准，等于底价的报价已拦截。" : "审批待核，只能发送条件式议价意向。"
        : "已通过本票底价检查，运价和舱位仍待确认。"}</p>}
    {canUseRate && <DraftAction key={rate} onViewDraft={onViewDraft} onWrite={() => {
      const lane = `${product.pol} → ${product.pod}`;
      onDraft(`${lane}, ETD ${product.etd}: indicative freight USD ${Number(rate)} per ${costUnit(product)}, subject to space and rate confirmation.`,
        `${lane}，ETD ${product.etd}：参考运价 USD ${Number(rate)} / ${costUnit(product)}，以舱位、费用及运价确认结果为准。`);
    }}>写入条件报价</DraftAction>}</>}
    <DraftAction onViewDraft={onViewDraft} onWrite={() => onDraft(`${product.pod}: ${negotiationReply(profile)}`,
      profile === "price_shopper" ? `${product.pod}：请确认货好日及参与比价的费用范围。`
        : `${product.pod}：请先确认货好日及后续货量，我们可据此评估首单合作方案。`)}>采纳对客话术</DraftAction>
  </div>;
}

export function StrategyCard({ strategy, inquiryId, ready, approval, onApproval, onDraft, onViewDraft, onSelect }: {
  strategy: StrategyResult; inquiryId: string; ready?: string; approval?: FirstShipmentApproval;
  onApproval: (approval: FirstShipmentApproval) => void; onDraft: (en: string, zh: string) => void;
  onViewDraft: () => void;
  onSelect?: (product: RouteProduct) => void;
}) {
  const replies = {
    优势直配模式: "我们可为这票核查合约运输方案，预计时效与舱位、运价均以确认结果为准。",
    外部合作资源命中模式: "目前有可供核查的运输方案，我们会复核舱位及适用费用后回复。",
    外部供应商整合模式: "我们正在核查可行路线，会在取得船期或航班及费用明细后跟进。",
  };
  const products = routeOptions(strategy);
  return <section className={styles.lane} data-mode={strategy.mode} aria-label={`${strategy.pod} ${strategy.mode}`}>
    <div className={styles.laneTitle}><h3>{strategy.pod}</h3><Badge tone={strategy.mode === "优势直配模式" || strategy.mode === "外部合作资源命中模式" ? "accent" : "warning"}>{strategy.mode}</Badge></div>
    {products.length > 0 && <ul className={styles.routeList}>{products.map((product, index) =>
      <RouteLine key={product.id} product={product} main={!index} alternatePort={product.pod !== strategy.pod} onSelect={onSelect} />)}</ul>}
    {strategy.mode === "外部供应商整合模式" && <SourcingCard request={strategy.sourcing_request} />}
    {strategy.mode === "成本价维护评估与特批模式" && <CostApproval {...{ strategy, inquiryId, ready, approval, onApproval, onDraft, onViewDraft }} />}
    {strategy.mode !== "成本价维护评估与特批模式" && <div className={styles.strategyBody}>
      <DraftAction onViewDraft={onViewDraft} onWrite={() => onDraft(`${strategy.pod}: ${strategy.customer_reply_en}`, `${strategy.pod}：${replies[strategy.mode]}`)}>采纳对客话术</DraftAction>
    </div>}
  </section>;
}
