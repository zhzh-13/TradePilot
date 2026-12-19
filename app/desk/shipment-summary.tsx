import { ArrowRight, ChevronRight, FileSearch, PackageOpen, Plane, ShieldCheck, Ship } from "lucide-react";
import type { ReactNode } from "react";
import type { InquiryAnalysis } from "@/shared/schema";
import type { PublicCompliance } from "@/lib/compliance-kb";
import { RiskEvidence } from "./risk-evidence";
import type { Precheck } from "@/lib/rules/compliance-precheck";
import { RouteMap } from "./route-map";
import layout from "./layout.module.css";

export function pickupLabel(analysis: InquiryAnalysis) {
  const location = analysis.pickup_location?.value;
  return /Nantong|南通/i.test(location ?? "") ? "南通提货" : location;
}

export function routingLabel(analysis: InquiryAnalysis) {
  const routes = analysis.routing_options?.map(option => option.value);
  if (!routes) return;
  const mode = routes.includes("direct") && routes.includes("indirect") ? "直飞与中转分别询价" :
    routes.includes("direct") ? "直飞询价" : routes.includes("indirect") ? "中转询价" : "询价";
  return mode + (routes.includes("flight_schedules") ? "并附班期" : "");
}

export function ShipmentSummary({ analysis, check, pending, onCheck, entries, onWeight, children, jfkMailOnly }: {
  entries: PublicCompliance[]; onWeight: () => void;
  analysis: InquiryAnalysis; check: Precheck; pending?: boolean; onCheck: (documents?: boolean) => void;
  children: ReactNode;
  jfkMailOnly: boolean;
}) {
  const { pol, pod, transport_mode: mode, container, incoterm, packages, weight_reconciliation: totals,
    cargo_items: items, gross_weight, volume, chargeable_weight_kg: cw, pickup_options, alternate_pols, requested_carriers } = analysis;
  const air = mode?.value === "air";
  const pickup = pickupLabel(analysis);
  const categories = [...new Set(items?.map(item => item.category))];
  const { readiness, findings } = check;
  const incomplete = totals?.conflict || analysis.warnings.some(w => w.code === "packing_confirmation" || w.code === "packing_mismatch");
  const weight = gross_weight?.value;
  const cube = volume?.value;
  const actualHigher = weight?.unit === "kg" && cube?.unit === "cbm" && weight.amount > cube.amount * 1_000_000 / 6000;
  const canInquire = air && !pending && readiness.action !== "暂停相关承诺并转人工";
  const rowWeights = packages?.map(p => p.gross_weight_kg);
  const metrics = [
    ["件数", analysis.pieces?.value, "件"],
    ["总毛重", gross_weight?.value.amount, gross_weight?.value.unit],
    ["总体积", volume?.value.amount, volume?.value.unit === "cbm" ? "CBM" : "ft³"],
    container ? ["箱量", container.value.quantity, container.value.unit_type] : ["预估计费重", incomplete ? "待核" : cw?.value, incomplete ? "" : "kg"],
  ];
  return <>
    <section className={layout.lane} aria-label="询盘概览">
      <div className={layout.itinerary}>
        <p>{pending ? <strong>航线待核对</strong> : mode && (air ? <Plane size={17} /> : <Ship size={17} />)}
          {[mode ? air ? "空运" : "海运" : "运输方式待确认", incoterm?.value, pickup && pickup.length <= 14 && pickup].filter(Boolean).join(" · ")}</p>
        <h2><span>{pol?.value ?? <small>{air ? "起飞机场待确认" : "起运待确认"}</small>}</span><ArrowRight size={25} /><span>{pod?.value.join(" / ") ?? <small>目的地待确认</small>}</span></h2>
        <p>{[alternate_pols?.map(p => p.value + " 备选").join(" / "),
          requested_carriers?.length && requested_carriers.map(p => p.code).join("、") + " 待询价"].filter(Boolean).join(" · ") || check.po}</p>
      </div>
      <RouteMap origin={pol?.value} destinations={pod?.value} pending={pending} air={air} />
      <dl className={layout.metrics}>{metrics.map(([label, value, unit]) =>
        <div key={label}><dt>{label}</dt><dd>{value ?? "—"} {value != null && <small>{unit}</small>}</dd></div>)}</dl>
    </section>
    <div className={layout.summaryCards}>
    <section className={layout.cargo}>
      <header className={layout.sectionTitle}>
        <h2><PackageOpen size={19} />货物与询价</h2>
        <a className="inline-action" href="#desk-fields">字段与证据 <FileSearch size={15} /></a>
      </header>
      {jfkMailOnly ? <div className={layout.jfkMailNotice}>
        <strong>品名过于笼统，暂不能判断具体合规风险</strong>
        <p>邮件品名：{analysis.commodity?.value ?? "待确认"}</p>
        <p>请补装箱单，确认具体品名、材质、用途及随附配件。</p>
        <p><strong>可先询运费</strong>，暂不承诺按普货接收、税费或总价。</p>
      </div> : canInquire && <p className={layout.action}><strong>运费可先询</strong>计费重、税费与总价暂不承诺</p>}
      {readiness.action === "暂停相关承诺并转人工" && <p className={layout.action} data-warning><strong>{readiness.action}</strong></p>}
      {items?.length ? <>
        <a className={layout.cargoCount} href="#desk-cargo" aria-label="查看货物明细" data-tour-target="desk-cargo-link">
          <strong>新增 {items.length} 行商品 · 归入 {categories.length} 类</strong>
          {packages && <span>{packages.length} 件外包装{totals?.conflict ? "待核对" : totals?.mail?.pieces === packages.length ? "保持不变" : ""}</span>}
          <ChevronRight size={17} />
        </a>
        <ul className={layout.categories}>{categories.map(category =>
          <li key={category}><span>{category}</span><b>{items.filter(i => i.category === category).length} 行</b></li>)}</ul>
      </> : <>
        {!jfkMailOnly && <strong>{analysis.commodity?.value ?? "品名待确认"}</strong>}
        {!jfkMailOnly && analysis.commodity_clarity?.status === "vague" && <p className={layout.unclear}>模糊品名 · 需补具体品名、材质和用途</p>}
        {!!packages?.length && <ul className={layout.parcels}>{packages.slice(0, 2).map((p, i) =>
          <li key={i}><span>包装 {p.package_no ?? i + 1}</span> {p.length} × {p.width} × {p.height} {p.unit} <b>{p.gross_weight_kg} kg</b></li>)}</ul>}
      </>}
      {incomplete && <p role="alert" className="error-text">{packages?.length === 1
        ? `仅提取到第一件 ${packages[0].gross_weight_kg} kg，提取不完整，待核。` : "包装数据待核，请核对原文证据。"}</p>}
      {!incomplete && totals && rowWeights && rowWeights.length > 1 && rowWeights.length <= 4 && rowWeights.every(Boolean) &&
        <p className={layout.weightSum}>外包装 {rowWeights.length} 件　<strong>{rowWeights.join(" + ")} = {totals.rows.gross_weight_kg} kg</strong>
          {totals.attachment && totals.mail && <span>邮件与箱单一致</span>}</p>}
      {air && <div className={layout.charge}>
        <div className={layout.sectionTitle}>
          <strong>预估计费重 {cw && !incomplete ? cw.value + " kg" : "待核"}</strong>
          <button className="inline-action" data-tour-target="desk-weight" onClick={onWeight}>查相关经验 <ChevronRight size={15} /></button>
        </div>
        <p>{!incomplete && cw && actualHigher && "实重大于体积重，"}最终计费以航司复磅、复尺及进位规则为准。</p>
      </div>}
      {!air && (pickup_options || analysis.routing_options) && <div className={layout.requests}>
        {pickup_options && <p><span>提货</span>{pickup_options.map(p => p.label).join(" / ")}</p>}
        {analysis.routing_options && <p><span>航班</span>{routingLabel(analysis)}</p>}
      </div>}
    </section>
    <section className={layout.compliance} data-tour-target="desk-compliance">
      <header className={layout.sectionTitle}>
        <h2><ShieldCheck size={19} />合规预审</h2>
        <button className="inline-action" onClick={() => onCheck(true)}>文件清单 {check.docs.length} 项 <ChevronRight size={15} /></button>
      </header>
      <div className={layout.readiness}>
        <span>报价前准备度</span><strong>{readiness.score ?? "待评估"}{readiness.score !== null && <small> 分</small>}</strong>
        {readiness.score !== null && <progress aria-label="报价前准备度" value={readiness.score} max="100" />}
        <b>{readiness.action}</b>
      </div>
      <div className={layout.riskCount}>
        <strong>发现 {findings.length} 项待核风险</strong>
        {!findings.length && <span>未识别到专项风险不代表通过</span>}
      </div>
      {findings.length ? <RiskEvidence analysis={analysis} check={check} entries={entries} /> : <>
          <p className="muted">{check.next}</p>
          <ul className={layout.documents}>{check.docs.slice(0, 2).map(doc =>
            <li key={doc.id}>{doc.name}<span>{doc.status}</span></li>)}</ul>
        </>}
      <button className="inline-action" data-tour-target="desk-compliance-details" onClick={() => onCheck()}>查看全部核验依据与补问 <ArrowRight size={14} /></button>
    </section>
    {children}
    </div>
  </>;
}
