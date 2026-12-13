"use client";

import { ArrowRight, ClipboardCheck, Plane } from "lucide-react";
import { useState } from "react";
import { ReviewCardForm } from "@/components/review-card";
import { Badge, Button, Dialog, Textarea } from "@/components/ui";
import {
  airCustomsLabels, airExceptionLabels, airProgress, airRoleLabels, airStatus, airTaskOwner, airWeight, createAirSnapshot, displayAirTime,
} from "@/lib/air-fulfillment";
import { addOrder, listOrders, resetAirDemo } from "@/lib/local-store";
import { airCustomerDraft, airReview } from "@/lib/timeline-facts";
import { airRoleKeys, type AirCargo, type AirEvent, type AirFlight, type AirFulfillment } from "@/shared/air-fulfillment";
import type { DemoOrder, KnowledgeCard } from "@/shared/schema";
import { AirEditor, scopeChoices, settlementChoices, warehouseChoices, type AirEdit } from "./air-editor";
import styles from "./timeline.module.css";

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

function RecordDetails({ record, destination, pod, demo }: { record: AirEvent; destination: boolean; pod: string; demo: boolean }) {
  const time = (value: string) => displayAirTime(value, pod, destination);
  return <dl className={styles.airFacts}>
    <div><dt>计划</dt><dd>{record.planned ? time(record.planned) : "待核"}</dd></div>
    <div><dt>实际</dt><dd>{record.actual ? time(record.actual) : "待登记"}</dd></div>
    <div><dt>{demo ? "模拟凭据" : "凭据"}</dt><dd>{record.evidence ?? "待登记"}</dd></div>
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

function AirDrafts({ order, air, review }: AirProps & { review?: KnowledgeCard }) {
  const draft = airCustomerDraft(order, air);
  const [edited, setEdited] = useState<{ source: string; en: string; zh: string }>();
  const [prepared, setPrepared] = useState(false);
  const generated = JSON.stringify(draft);
  const current = edited?.source === generated ? edited : { source: generated, ...draft };
  const facts = airReview(order, air);
  return <div className={styles.review}>
    <section className="panel">
      <div className="panel-heading"><h2>对客进度播报</h2></div>
      <div className={styles.airBody} data-tour-target="timeline-progress">
        <div><Button variant="secondary" size="sm" onClick={() => { setPrepared(true); setEdited(undefined); }}>生成双语播报</Button></div>
        {prepared && <>
          <label className={styles.formField}>中文播报草稿
            <Textarea rows={5} value={current.zh} onChange={(e) => setEdited({ ...current, zh: e.target.value })} />
          </label>
          <label className={styles.formField}>英文播报草稿
            <Textarea lang="en" rows={5} value={current.en} onChange={(e) => setEdited({ ...current, en: e.target.value })} />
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

export function AirTimeline({ order, demo, review }: { order: DemoOrder; demo: DemoOrder; review?: KnowledgeCard }) {
  const air = order.air ?? createAirSnapshot(order);
  const [edit, setEdit] = useState<AirEdit>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetCount, setResetCount] = useState(0);
  const [notice, setNotice] = useState("");
  const progress = airProgress(air);
  const { pol, pod } = order.product;
  const next = progress.next?.pending;
  const openIssue = air.exceptions.find((issue) => !issue.resolved);
  const lateWarehouse = Boolean(air.flight.cutoff && air.flight.cargoExpected
    && Date.parse(air.flight.cargoExpected) > Date.parse(air.flight.cutoff));
  const nextLabel = openIssue ? `处理${airExceptionLabels[openIssue.kind]}`
    : progress.next?.timeConflict ? "复核实际时间与时区" : next?.label ?? (progress.complete ? "物流结案" : "确认交付委托范围");
  const nextOwner = openIssue ? openIssue.operator : next ? airTaskOwner(air, next) : progress.complete ? null : "业务／客户";

  function update(change: (latest: AirFulfillment) => AirFulfillment) {
    const current = listOrders().find(({ id }) => id === order.id);
    if (!current) throw new RangeError("找不到这票订单，请刷新后重新选择。");
    const snapshot = current.air ?? createAirSnapshot(current);
    const revised = change(snapshot);
    if (revised !== snapshot || !current.air) addOrder({ ...current, air: revised });
    setNotice("空运订单已保存。");
  }

  function reset() {
    try {
      resetAirDemo(demo);
      setConfirmReset(false);
      setResetCount((previous) => previous + 1);
      setNotice("AIR-01 已恢复到初始状态。");
    } catch {
      setNotice("重置失败，请检查浏览器存储权限。");
    }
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
          <dl className={styles.airFacts}>
            <div><dt>委托范围</dt><dd>{air.scope ? scopeChoices[air.scope] : "待确认"}</dd></div>
            <div><dt>入仓方式</dt><dd>{air.warehouseMode ? warehouseChoices[air.warehouseMode] : "待确认"}</dd></div>
            <div><dt>当前待办</dt><dd>{nextLabel}</dd></div>
            {nextOwner && <div><dt>责任人</dt><dd>{nextOwner}</dd></div>}
            {air.nextUpdate && <div><dt>下次更新</dt><dd>{displayAirTime(air.nextUpdate, pod, false)}</dd></div>}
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
        <ol className={styles.airStages}>
          {progress.stages.map((stage, index) => {
            const main = order.nodes.find((node) => node.key === stage.key);
            const plan = index === 1 ? air.flight.cutoff : index === 2 ? air.flight.etd : index === 3 ? air.flight.eta : main?.scheduled_at;
            return <li key={stage.key}>
              <details>
                <summary><strong>{stage.label}</strong>
                  <Badge tone={stage.complete ? "accent" : undefined}>{stage.blocked ? "异常待处理" : stage.complete ? "已完成" : "待核"}</Badge>
                </summary>
                {stage.timeConflict && <p className="error-text">实际事件时间倒挂，请核对原始时区和凭据。</p>}
                {plan && <p className="muted">节点计划 {displayAirTime(plan, pod, index >= 3)}</p>}
                {main?.confirmed_at && <details><summary>旧版合并凭据</summary>
                  <p>{displayAirTime(main.confirmed_at, pod, index >= 3)} · {main.evidence_reference ?? "未记录凭据"}</p>
                </details>}
                <div className={styles.airTasks}>
                  {stage.active.map((task) => <section key={task.key}>
                    <div className={styles.airItemHead}><h3>{task.label}</h3><Badge tone={task.confirmed ? "accent" : undefined}>
                      {task.stale ? "待复核" : airStatus[task.event?.status ?? "planning"]}
                    </Badge></div>
                    <p className="muted">分工 {airTaskOwner(air, task)}</p>
                    {task.event && <RecordDetails record={task.event} destination={index >= 3} pod={pod} demo={air.demo} />}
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
          {air.final && <details><summary>最终确认凭据</summary><RecordDetails record={air.final.record} destination={false} pod={pod} demo={air.demo} /></details>}
          {air.cargoVersion > 0 && <p className="muted">件重尺或计泡口径有变更，请复核运价、补料及已发运单并同步相关责任方。</p>}
          <div className={styles.airActions}>
            <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "observed" })}>录入到仓复磅</Button>
            <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "final" })} disabled={!air.observed}>确认最终件重尺</Button>
          </div>
        </section>
        <section className={styles.airSection}>
          <div className={styles.airItemHead}><h3>异常与改配</h3>
            <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "issue" })}>登记异常／改配</Button>
          </div>
          {air.exceptions.map((issue, index) => <details key={index} className={styles.airIssue}>
            <summary>{airExceptionLabels[issue.kind]} · {issue.resolved ? "已解除" : "待处理"}</summary>
            <p>{issue.reason} · {issue.operator}</p>
            <p>{displayAirTime(issue.actual, pod, false)} · {air.demo ? "模拟凭据" : "凭据"} {issue.evidence}</p>
            <p>下次跟进 {displayAirTime(issue.nextUpdate, pod, false)}</p>
            <h4>原航班</h4><FlightDetails flight={issue.previousFlight} pod={pod} />
            <h4>调整后</h4><FlightDetails flight={issue.revisedFlight} pod={pod} />
            {issue.resolved ? <p>{issue.resolution} · {issue.resolutionOperator} · {displayAirTime(issue.resolved, pod, false)}</p>
              : <Button size="sm" variant="secondary" onClick={() => setEdit({ kind: "resolve", index })}>解除异常</Button>}
          </details>)}
        </section>
        {(air.history.length > 0 || air.cargoHistory.length > 0) && <details className={styles.airSection}><summary>历史记录</summary>
          {air.history.map(({ key, record }, index) => <details key={index}><summary>
            {progress.stages.flatMap(({ tasks }) => tasks).find((task) => task.key === key)?.label} · {record.recorded}</summary>
            <RecordDetails record={record} pod={pod} destination={progress.stages.slice(3).some(({ tasks }) => tasks.some((task) => task.key === key))} demo={air.demo} />
          </details>)}
          {air.cargoHistory.map(({ observed, final, divisor }, index) => <details key={index}><summary>历史件重尺 {index + 1}</summary>
            <div className={styles.airCargo}><CargoCard title="到仓复磅" cargo={observed} divisor={divisor} />
              <CargoCard title="最终确认" cargo={final?.cargo} divisor={divisor} approved={final?.approvedChargeableKg} /></div>
            {final && <RecordDetails record={final.record} pod={pod} destination={false} demo={air.demo} />}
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
      <AirDrafts order={order} air={air} review={review} />
    </div>
    {edit && <AirEditor air={air} edit={edit} onSave={update} onClose={() => setEdit(undefined)} />}
    <Dialog open={confirmReset} title="重置 AIR-01" onClose={() => setConfirmReset(false)}>
      <div className={styles.routeForm}><p>恢复演示单的初始状态，清除本次 AIR-01 登记和复盘。</p>
        <div><Button onClick={reset}>确认重置 AIR-01</Button></div>
      </div>
    </Dialog>
  </>;
}
