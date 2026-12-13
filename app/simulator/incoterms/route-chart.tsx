"use client";

import { Building2, Handshake, PackageCheck, Plane, Ship, Truck, Warehouse, Waves, MapPin, ArrowRight } from "lucide-react";
import type { CSSProperties } from "react";
import { EVENTS, getRoleSegments, ROLES, type RiskId, type RoleId } from "@/lib/rules/incoterms";
import { Button } from "@/components/ui";
import { choiceLabel, type Route, type Row, type Choice } from "./presentation";
import styles from "./workspace.module.css";

const ship = [Handshake, Truck, Ship, Waves, MapPin, Warehouse];
const plane = [Building2, Truck, PackageCheck, Plane, MapPin, Warehouse];
// Align fractional handover events to the same six-stop scale as the node centres.
const axis = (n: number) => (n + .5) * 100 / 6;
const at = (n: number) => ({ "--x": axis(n) + "%" } as CSSProperties);

function ContractBand({ row }: { row: Row }) {
  const { rule, place, freightPlace } = row;
  return <section className={styles.risk} data-term={rule.term} aria-label={rule.term + " 合同风险带"}>
    <div className={styles.rowHeading}>
      <strong>{rule.term}</strong>
      <span>{rule.risk?.label ?? "交货点待澄清"}</span>
      {rule.risk && <small>{place}</small>}
    </div>
    {rule.risk ? <>
      <div className={styles.band} style={at(rule.risk.position)} data-point={rule.risk.id}>
        <i className={styles.diamond} aria-hidden="true" />
      </div>
      {rule.freightPosition !== null && <div className={styles.freight} style={at(rule.freightPosition)}>
        <span>运费付至 {freightPlace}</span>
      </div>}
    </> : <p className={styles.warning}>{rule.warning}</p>}
  </section>;
}

export function RouteChart({ route, rows, step, role, setRole, jump, choose, answer }: {
  route: Route; rows: Row[]; step: number; role: RoleId; setRole: (id: RoleId) => void;
  jump: (next: number) => void; choose?: (point: Choice) => void; answer?: Choice;
}) {
  const selected = getRoleSegments(role, route.mode);
  const active = (index: number, edge = false) => role !== "all" && selected.from <= index && index <= selected.to - Number(edge);
  const options: Choice[] = (Object.keys(EVENTS) as RiskId[]).filter(p => !route.air || (p !== "alongside" && p !== "aboard"));
  options.push("clarify");
  return <>
    <div className={styles.graph} role="region" aria-label="路线与风险图">
      <div className={styles.nodes}>
        {(route.air ? plane : ship).map((Icon, i) =>
          <div key={i} className={styles.stop}>
            {i < 5 && <span className={styles.edge} data-edge={i} data-highlighted={active(i, true) || undefined} aria-hidden="true"><ArrowRight size={15} /></span>}
            <button type="button" className={styles.node} aria-current={step === i ? "step" : undefined}
              data-highlighted={active(i) || undefined} aria-label={"第 " + (i + 1) + " 步 " + route.labels[i]} onClick={() => jump(i)}>
              <span className={styles.icon}><Icon size={22} aria-hidden="true" /></span>
              <span className={styles.long}>{route.labels[i]}</span><span className={styles.short}>{route.short[i]}</span>
            </button>
          </div>)}
      </div>
      {choose ? <div className={styles.options} role="group" aria-label="点选交接位置">
        {options.map(key => <Button key={key} size="sm" variant="secondary" aria-pressed={answer === key}
          aria-label={"选择交接点 " + choiceLabel(key)} onClick={() => choose(key)}>{choiceLabel(key)}</Button>)}
      </div> : <>
        {rows.map(row => <ContractBand key={row.rule.term} row={row} />)}
        {rows.some(r => r.rule.risk) && <div className={styles.legend}>
          <span>交付前 · 交货方风险</span><span>交付后 · 接货方风险</span><span>◇ 交接点</span>
        </div>}
      </>}
    </div>
    <div className={styles.roles} role="group" aria-label="模拟岗位分工">
      {ROLES.map(({ id }) => <Button key={id} variant="secondary" size="sm" aria-pressed={role === id}
        onClick={() => setRole(id)}>{getRoleSegments(id, route.mode).label}</Button>)}
    </div>
    <dl className={styles.context}>
      <div><dt>{selected.label} · 模拟分工</dt><dd>{selected.description}</dd></div>
      <div><dt>{route.labels[step]} · 当前凭据</dt><dd>{route.proof[step]}</dd></div>
    </dl>
  </>;
}

export function TermBasis({ row }: { row: Row }) {
  const { rule, freightPlace } = row;
  if (!rule.risk) return null;
  return <section className={styles.basis} aria-label={rule.term + " 术语依据"}>
    <h3>{rule.term} · 术语依据</h3>
    <p>{rule.basis}</p>
    <p>主运费：{rule.freightBy}{rule.freightPosition !== null ? "付至" + freightPlace : "安排，区间另核"}。{rule.insurance}</p>
    <details><summary>清关责任与交接凭据</summary>
      <p>出口：{rule.exportBy}。进口：{rule.importBy}。核对{rule.risk.evidence}。</p><p>{rule.warning}</p>
    </details>
  </section>;
}
