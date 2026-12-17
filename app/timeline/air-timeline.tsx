"use client";

import { ArrowRight, ChevronDown, ClipboardCheck, Plane } from "lucide-react";
import { useRef, useState } from "react";
import { ReviewCardForm } from "@/components/review-card";
import { Badge, Button, Dialog, Textarea } from "@/components/ui";
import {
  airCustomsLabels, airExceptionLabels, airProgress, airRoleLabels, airStatus, airTaskOwner, airWeight, createAirSnapshot, displayAirTime, showsRevisedFlight,
} from "@/lib/air-fulfillment";
import { addOrder, listOrders, resetAirDemo } from "@/lib/local-store";
import { airCustomerDraft, airReview } from "@/lib/timeline-facts";
import { airRoleKeys, type AirCargo, type AirEvent, type AirFlight, type AirFulfillment } from "@/shared/air-fulfillment";
import type { DemoOrder, KnowledgeCard } from "@/shared/schema";
import { AirEditor, scopeChoices, settlementChoices, warehouseChoices, type AirEdit } from "./air-editor";
import { airEvidenceScope, clearAirDemoEvidence } from "@/lib/timeline-evidence";
import { EvidenceFiles } from "./evidence-files";
import styles from "./timeline.module.css";

const stepNames = { booking: "订舱", cargo_acceptance: "入仓", departure: "起飞", arrival: "到达", delivery: "交付" };

function reveal(target?: HTMLDetailsElement | null) {
  if (!target) return;
  target.open = true;
  target.querySelector("summary")?.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
}

type AirProps = { order: DemoOrder; air: AirFulfillment };
const quantity = (amount: number | null | undefined, unit: string) =>
  amount == null ? "待核" : `${amount.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${unit}`;

function CargoCard({ title, cargo, divisor, approved }: { title: string; cargo?: AirCargo | null; divisor: number; approved?: number | null }) {
  if (!cargo) return <section><h4>{title}</h4><p className="muted">待登记</p></section>;
  const calculated = airWeight(cargo, divisor);
  return <section>
    <h4>{title}</h4>
    <p>{quantity(cargo.pieces, "件")} · 毛重 {quantity(cargo.grossKg, "kg")}</p>
    <p>体积 {quantity(calculated.volume, "m³")} · 体积重 {quantity(calculated.dimensional, "kg")}</p>
    <p>计费重预估 <strong>{quantity(calculated.chargeable, "kg")}</strong></p>
    {approved != null && <p>人工确认计费重 <strong>{quantity(approved, "kg")}</strong></p>}
    {cargo.groups.map(({ pieces, length, width, height }, index) =>
      <p key={index}>{quantity(pieces, "件")} · {length} × {width} × {height} cm</p>)}
  </section>;
}

function AirDocuments({ order, task, record }: { order: DemoOrder; task: string; record: AirEvent }) {
  const scope = airEvidenceScope(order, task, record);
  return <EvidenceFiles key={scope} scope={scope} />;
}

function RecordDetails({ record, destination, pod, demo }: { record: AirEvent; destination: boolean; pod: string; demo: boolean }) {
  const time = (value: string) => displayAirTime(value, pod, destination);
  return <dl className={styles.airFacts}>
    <div><dt>计划</dt><dd>{record.planned ? time(record.planned) : "待核"}</dd></div>
    <div><dt>实际</dt><dd>{record.actual ? time(record.actual) : "待登记"}</dd></div>
    <div className={styles.airProof}><dt>{demo ? "模拟凭据" : "凭据"}</dt><dd>{record.evidence ?? "待登记"}</dd></div>
    <div><dt>操作人</dt><dd>{record.operator}</dd></div>
    <div><dt>记录时间</dt><dd>{time(record.recorded)}</dd></div>
    {record.customsStatus && <div><dt>报关回执状态</dt><dd>{airCustomsLabels[record.customsStatus]}</dd></div>}
    {record.reason && <div><dt>说明</dt><dd>{record.reason}</dd></div>}
  </dl>;
}

function FlightDetails({ flight, pod }: { flight: AirFlight; pod: string }) {
  const row = (label: string, value: string | null, destination = false) =>
    <div><dt>{label}</dt><dd>{value ? displayAirTime(value, pod, destination) : "待核"}</dd></div>;
  return <dl className={styles.airFacts}>
    <div><dt>航班／航段</dt><dd>{flight.number ?? "待核"}</dd></div>
    {row("交仓截点", flight.cutoff)}{row("预计到仓", flight.cargoExpected)}
    {row("预计起飞 ETD", flight.etd)}{row("预计到达 ETA", flight.eta, true)}
  </dl>;
}

export type AirDraftState = { prepared: boolean; edited?: { source: string; en: string; zh: string } };

type AirDraftProps = { draftState?: AirDraftState; onDraftChange: (value: AirDraftState) => void };

function AirDrafts({ order, air, review, draftState, onDraftChange }: AirProps & AirDraftProps & { review?: KnowledgeCard }) {
  const draft = airCustomerDraft(order, air);
  const edited = draftState?.edited;
  const generated = JSON.stringify(draft);
  const current = edited?.source === generated ? edited : { source: generated, ...draft };
  const facts = airReview(order, air);
  return <div className={styles.review}>
    <section className="panel">
      <div className="panel-heading"><h2>对客进度播报</h2></div>
      <div className={styles.airBody} data-tour-target="timeline-progress">
        <div><Button variant="secondary" size="sm" onClick={() => onDraftChange({ prepared: true })}>生成双语播报</Button></div>
        {draftState?.prepared && <>
          <label className={styles.formField}>中文播报草稿
            <Textarea rows={5} value={current.zh} onChange={(e) => onDraftChange({ prepared: true, edited: { ...current, zh: e.target.value } })} />
          </label>
          <label className={styles.formField}>英文播报草稿
            <Textarea lang="en" rows={5} value={current.en} onChange={(e) => onDraftChange({ prepared: true, edited: { ...current, en: e.target.value } })} />
          </label>
        </>}
      </div>
    </section>
    <section className="panel">
      <div className="panel-heading" data-tour-target="timeline-review"><h2><ClipboardCheck size={18} aria-hidden="true" /> 单票复盘</h2></div>
      <div className={styles.reviewBody}>
        {facts.recorded.length ? <>
          <p>{facts.outcome}</p>
          <p className="muted">当前凭据项：{facts.recorded.join("、")}</p>
          <ReviewCardForm key={facts.recorded.join(",")} cardId={`review-${order.id}`} existing={review}
            tags={order.review_tags ?? ["air", order.product.pol, order.product.pod]} example={{
              id: `review-${order.id}`, title: facts.title, summary: facts.points[1], content: facts.points[0],
              source_type: "user_review", official_url: null, zhihu_url: null, tags: ["air"],
              review_details: { scenario: facts.scenario, evidence: facts.recorded.join("、"), actions: facts.points[1],
                outcome: facts.outcome, english: facts.english, topics: [] },
            }} />
        </> : <p className="muted">登记首个带凭据的空运子项后可记录复盘。</p>}
      </div>
    </section>
  </div>;
}

export function AirTimeline({ order, demo, review, draftState, onDraftChange }: AirDraftProps & { order: DemoOrder; demo: DemoOrder; review?: KnowledgeCard }) {
  const air = order.air ?? createAirSnapshot(order);
  const [edit, setEdit] = useState<AirEdit>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetCount, setResetCount] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState("");
  const progress = airProgress(air);
  const { pol, pod } = order.product;
  const steps = useRef<HTMLDetailsElement[]>([]);
  const issueDetails = useRef<HTMLDetailsElement>(null);
  const openIssues = air.exceptions.filter((issue) => !issue.resolved);
  const openIssue = openIssues[0];
  const currentStage = openIssue ? progress.stages.find((stage) => stage.issues.includes(openIssue))
    : progress.stages.find((stage) => stage.blocked) ?? progress.next;
  const next = currentStage?.active.find(task => task.event?.status === "exception") ?? currentStage?.pending;
  const currentUpdate = progress.complete ? null : openIssue?.nextUpdate ?? air.nextUpdate;
  const lateWarehouse = Boolean(air.flight.cutoff && air.flight.cargoExpected
    && Date.parse(air.flight.cargoExpected) > Date.parse(air.flight.cutoff));
  const nextLabel = openIssue ? `处理${airExceptionLabels[openIssue.kind]}`
    : currentStage?.conflictReason ?? (progress.awaitingFlight ? "核实改配计划或原航班重承运" : next?.label)
      ?? (progress.complete ? "物流结案" : "确认交付委托范围");
  const nextOwner = openIssue ? openIssue.operator : currentStage?.timeConflict ? null
    : next ? airTaskOwner(air, next) : progress.complete ? null : "业务／客户";

  function update(change: (latest: AirFulfillment) => AirFulfillment) {
    const current = listOrders().find(({ id }) => id === order.id);
    if (!current) throw new RangeError("找不到这票订单，请刷新后重新选择。");
    const snapshot = current.air ?? createAirSnapshot(current);
    const revised = change(snapshot);
    if (revised !== snapshot || !current.air) addOrder({ ...current, air: revised });
    setNotice("空运订单已保存。");
  }

  async function reset() {
    if (resetting || !air.demo || order.id !== demo.id) return;
    setResetting(true);
    try {
      await clearAirDemoEvidence(order);
      resetAirDemo(demo);
      onDraftChange({ prepared: false });
      setConfirmReset(false);
      setResetCount((previous) => previous + 1);
      setNotice("AIR-01 已恢复到初始状态。");
    } catch {
      setNotice("重置失败，请检查浏览器存储权限。");
    } finally { setResetting(false); }
  }

  return <>
    {notice && <p role="status" className="muted">{notice}</p>}
    <div className={styles.dispatch} key={resetCount}>
      <section className={`panel ${styles.manifest}`} aria-label="空运运输计划">
        <div className={styles.photo} data-mode="air">
          <div className={styles.tags}><span><Plane size={14} aria-hidden="true" /> 空运</span>{air.demo && <span>模拟凭据 · AIR-01</span>}</div>
          <h2>{pol} <ArrowRight size={18} aria-hidden="true" /> {pod}</h2>
          <p>{air.commodity ?? "品名待核"}</p>
        </div>
        <div className={styles.airBody}>
          <div className={styles.airNext} data-alert={Boolean(openIssue || currentStage?.blocked)}>
            <div className={styles.airItemHead}>
              <span>{openIssue ? `未解除异常 · ${openIssues.length}` : currentStage?.timeConflict ? "时间冲突 · 暂不能结案"
                : progress.complete ? "履约状态" : "当前待办"}</span>
              {currentStage && <Button size="sm" variant="secondary" onClick={() =>
                reveal(openIssue ? issueDetails.current : steps.current[progress.stages.indexOf(currentStage)])}>
                {openIssue ? "查看异常" : "定位节点"} <ArrowRight size={14} aria-hidden="true" />
              </Button>}
            </div>
            <strong>{nextLabel}</strong>
            {currentStage?.timeConflict && !openIssue && <p>请核对原始时区和凭据，更新记录后复查。</p>}
            {progress.awaitingFlight && <p>改配未确认，原计划仅供内部核对，不写入对客播报。若仍走原航班，请登记本次拉货后的实际装机凭据。</p>}
            {nextOwner && <p>责任人 · {nextOwner}</p>}
            {currentUpdate && <p>下次更新 · {displayAirTime(currentUpdate, pod, false)}</p>}
          </div>
          <dl className={styles.airFacts}>
            <div><dt>航班／航段</dt><dd>{progress.awaitingFlight ? "待改配确认" : air.flight.number ?? "待确认"}</dd></div>
            <div><dt>委托范围</dt><dd>{air.scope ? scopeChoices[air.scope] : "待确认"}</dd></div>
            <div><dt>入仓方式</dt><dd>{air.warehouseMode ? warehouseChoices[air.warehouseMode] : "待确认"}</dd></div>
          </dl>
          <div className={styles.airActions}>
            <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "settings" })}>编辑委托与责任人</Button>
            {air.demo && <Button size="sm" variant="secondary" onClick={() => setConfirmReset(true)}>重置 AIR-01</Button>}
          </div>
          <details>
            <summary>岗位分工</summary>
            <dl className={styles.airFacts}>{airRoleKeys.map((key) => <div key={key}><dt>{airRoleLabels[key]}</dt><dd>{air.roles[key] ?? "待确认"}</dd></div>)}</dl>
          </details>
          <details>
            <summary>航班与各地时间</summary>
            <FlightDetails flight={air.flight} pod={pod} />
            {air.legs?.map((leg, index) => <details key={index} className={styles.airIssue}><summary>
              {leg.from} → {leg.to} · {leg.number}{leg.flightVersion !== air.flightVersion ? " · 原航班记录" : ""}</summary>
              <dl className={styles.airFacts}>
                {leg.etd && <div><dt>ETD</dt><dd>{leg.etd}</dd></div>}{leg.eta && <div><dt>ETA</dt><dd>{leg.eta}</dd></div>}
                {leg.atd && <div><dt>ATD</dt><dd>{leg.atd}</dd></div>}{leg.ata && <div><dt>ATA</dt><dd>{leg.ata}</dd></div>}
                <div><dt>{air.demo ? "模拟凭据" : "凭据"}</dt><dd>{leg.evidence ?? "待登记"}</dd></div>
                <div><dt>操作人</dt><dd>{leg.operator}</dd></div>
                <div><dt>记录时间</dt><dd>{leg.recorded}</dd></div>
              </dl>
            </details>)}
            <div className={styles.airActions}>
              <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "flight" })}>编辑航班计划</Button>
              <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "leg" })}>登记中转航段</Button>
            </div>
          </details>
          {lateWarehouse && <p className="error-text">预计到仓晚于交仓截点，需向航线确认当班收货或更新改配计划。</p>}
          {air.evidence.length > 0 && <details><summary>成交询盘原文证据</summary>
            <dl className={styles.airFacts}>{air.evidence.map(({ label, excerpt }, index) =>
              <div key={index}><dt>{label}</dt><dd>{excerpt}</dd></div>)}</dl>
          </details>}
        </div>
      </section>
      <section className={`panel ${styles.execution}`} aria-label="空运五个履约节点" data-tour-target="timeline-execution">
        <div className={styles.executionHead}>
          <h2>空运履约节点</h2><p>{progress.stages.filter(({ complete }) => complete).length} / 5 已完成</p>
        </div>
        <nav className={styles.airJump} aria-label="定位空运节点">
          {progress.stages.map((stage, index) => <button type="button" key={stage.key}
            aria-current={currentStage === stage ? "step" : undefined}
            aria-label={`定位${stage.label}，${stage.blocked ? "异常待处理" : stage.complete ? "已完成" : "待核"}`}
            data-state={stage.blocked ? "blocked" : stage.complete ? "complete" : undefined}
            onClick={() => reveal(steps.current[index])}>
            {stepNames[stage.key]}
          </button>)}
        </nav>
        <ol className={styles.airStages}>
          {progress.stages.map((stage, index) => {
            const main = order.nodes.find((node) => node.key === stage.key);
            const plan = index === 1 ? air.flight.cutoff : index === 2 ? air.flight.etd : index === 3 ? air.flight.eta : main?.scheduled_at;
            const confirmed = stage.active.filter((task) => task.confirmed).length;
            const stale = stage.active.filter((task) => task.stale).length;
            return <li key={stage.key} data-current={stage === currentStage} data-blocked={stage.blocked}>
              <details ref={(node) => { if (node) steps.current[index] = node; }}>
                <summary className={styles.airStageHead}>
                  <span className={styles.marker}>{index + 1}</span>
                  <span><strong>{stage.label}</strong>
                    <small>已确认凭据 {confirmed} 项{stale > 0 && ` · ${stale} 项待复核`}</small>
                  </span>
                  <Badge tone={stage.blocked ? "danger" : stale ? "warning" : stage.complete ? "accent" : undefined}>
                    {stage.blocked ? "异常待处理" : stage.complete ? "已完成" : stale ? "待复核" : stage === currentStage ? "当前待办" : "待核"}
                  </Badge>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                {stage.issues.length > 0 && <p className="error-text">未解除：{stage.issues.map((item) => airExceptionLabels[item.kind]).join("、")}</p>}
                {stage.conflictReason && <p className="error-text">{stage.conflictReason}，请核对原始时区和凭据。</p>}
                {plan && <p className="muted">{progress.awaitingFlight && index >= 2 ? "待核计划" : "节点计划"} {displayAirTime(plan, pod, index >= 3)}</p>}
                {main?.confirmed_at && <details><summary>旧版合并凭据</summary>
                  <p>{displayAirTime(main.confirmed_at, pod, index >= 3)} · {main.evidence_reference ?? "未记录凭据"}</p>
                </details>}
                <div className={styles.airTasks}>
                  {stage.active.map((task) => <section key={task.key}>
                    <div className={styles.airItemHead}><h3>{task.label}</h3><Badge tone={task.event?.status === "exception" ? "danger" : task.stale ? "warning" : task.confirmed ? "accent" : undefined}>
                      {task.stale ? "待复核" : airStatus[task.event?.status ?? "planning"]}
                    </Badge></div>
                    <p className="muted">分工 {airTaskOwner(air, task)}</p>
                    {task.event && <>
                      <RecordDetails record={task.event} destination={index >= 3} pod={pod} demo={air.demo} />
                      <AirDocuments order={order} task={task.key} record={task.event} />
                    </>}
                    <Button size="sm" variant="secondary" aria-label={`登记 ${task.label}`}
                      onClick={() => setEdit(task.key === "weigh" ? { kind: "observed" } : { kind: "event", key: task.key })}>
                      {task.event ? "更新记录" : "登记"}
                    </Button>
                  </section>)}
                </div>
                {!stage.active.length && <p className="muted">确认委托范围后显示对应交付凭据。</p>}
                {stage.items.some(({ optional, event }) => optional && !event) && <details className={styles.airOptional}>
                  <summary>按渠道或票型启用</summary>
                  <div className={styles.airActions}>{stage.items.filter(({ optional, event }) => optional && !event).map((task) =>
                    <Button key={task.key} size="sm" variant="secondary" onClick={() => setEdit({ kind: "event", key: task.key })}>{task.label}</Button>)}</div>
                </details>}
              </details>
            </li>;
          })}
        </ol>
        <section className={styles.airSection} aria-label="件重尺与计费">
          <div className={styles.airItemHead}><h3>件重尺与计费</h3><span className="muted">当前除数 {air.divisor.toLocaleString("en-US")} cm³/kg</span></div>
          <div className={styles.airCargo}>
            <CargoCard title="订舱值" cargo={air.booked} divisor={6000} />
            <CargoCard title="到仓复磅" cargo={air.observed} divisor={air.divisor} />
            <CargoCard title="最终确认" cargo={air.final?.cargo} divisor={air.divisor} approved={air.final?.approvedChargeableKg} />
          </div>
          {air.final && <details><summary>最终确认凭据</summary>
            <RecordDetails record={air.final.record} destination={false} pod={pod} demo={air.demo} />
            <AirDocuments order={order} task="cargo-final" record={air.final.record} />
          </details>}
          {air.cargoVersion > 0 && <p className="muted">件重尺或计泡口径有变更，请复核运价、补料及已发运单并同步相关责任方。</p>}
          <div className={styles.airActions}>
            <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "observed" })}>录入到仓复磅</Button>
            <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "final" })} disabled={!air.observed}>确认最终件重尺</Button>
          </div>
        </section>
        <section className={styles.airSection}>
          <div className={styles.airItemHead}><h3>异常与改配 {openIssues.length > 0 && <Badge tone="danger">{openIssues.length} 项待处理</Badge>}</h3>
            <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "issue" })}>登记异常／改配</Button>
          </div>
          {air.exceptions.map((issue, index) => <details key={index} className={styles.airIssue} data-open-issue={!issue.resolved}
            ref={issue === openIssue ? issueDetails : undefined}>
            <summary>{airExceptionLabels[issue.kind]} · {issue.resolved ? "已解除" : "待处理"}</summary>
            <p>{issue.reason} · {issue.operator}</p>
            <p>{displayAirTime(issue.actual, pod, false)} · {air.demo ? "模拟凭据" : "凭据"} {issue.evidence}</p>
            <p>下次跟进 {displayAirTime(issue.nextUpdate, pod, false)}</p>
            <h4>原航班</h4><FlightDetails flight={issue.previousFlight} pod={pod} />
            <h4>调整后</h4>{showsRevisedFlight(issue) ? <FlightDetails flight={issue.revisedFlight} pod={pod} />
              : <p className="muted">{issue.kind === "offload" ? "新航班及预计时间待确认" : "未登记新航班计划"}</p>}
            {issue.resolved ? <p>{issue.resolution} · {issue.resolutionOperator} · {displayAirTime(issue.resolved, pod, false)}</p>
              : <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "resolve", index })}>解除异常</Button>}
          </details>)}
        </section>
        {(air.history.length > 0 || air.cargoHistory.length > 0) && <details className={styles.airSection}><summary>历史记录</summary>
          {air.history.map(({ key, record }, index) => <details key={index}><summary>
            {progress.stages.flatMap(({ tasks }) => tasks).find((task) => task.key === key)?.label} · {record.recorded}</summary>
            <RecordDetails record={record} pod={pod} destination={progress.stages.slice(3).some(({ tasks }) => tasks.some((task) => task.key === key))} demo={air.demo} />
            <AirDocuments order={order} task={key} record={record} />
          </details>)}
          {air.cargoHistory.map(({ observed, final, divisor }, index) => <details key={index}><summary>历史件重尺 {index + 1}</summary>
            <div className={styles.airCargo}><CargoCard title="到仓复磅" cargo={observed} divisor={divisor} />
              <CargoCard title="最终确认" cargo={final?.cargo} divisor={divisor} approved={final?.approvedChargeableKg} /></div>
            {final && <>
              <RecordDetails record={final.record} pod={pod} destination={false} demo={air.demo} />
              <AirDocuments order={order} task="cargo-final" record={final.record} />
            </>}
          </details>)}
        </details>}
        <section className={styles.airSection}>
          <label className={styles.formField}>内部账务状态
            <select className={styles.airSelect} value={air.settlements} onChange={(event) => {
              const settlements = event.target.value as AirFulfillment["settlements"];
              try { update((latest) => ({ ...latest, settlements })); }
              catch { setNotice("账务状态未保存，请检查浏览器存储权限。"); }
            }}>
              {Object.entries(settlementChoices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        </section>
      </section>
      <AirDrafts order={order} air={air} review={review} draftState={draftState} onDraftChange={onDraftChange} />
    </div>
    {edit && <AirEditor order={order} air={air} edit={edit} onSave={update} onClose={() => setEdit(undefined)} />}
    <Dialog open={confirmReset} title="重置 AIR-01" onClose={() => { if (!resetting) setConfirmReset(false); }}>
      <div className={styles.routeForm}><p>恢复演示单的初始状态，清除本次 AIR-01 的登记、复盘与本地附件。其他订单不受影响。</p>
        <div><Button onClick={reset} disabled={resetting}>{resetting ? "重置中…" : "确认重置 AIR-01"}</Button></div>
      </div>
    </Dialog>
  </>;
}
