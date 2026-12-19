"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import type { PublicCompliance } from "@/lib/compliance-kb";
import { fileStates, findingFingerprint, stages, type Precheck, type ReviewRecord, type Stage } from "@/lib/rules/compliance-precheck";
import { ArrowLeft, ArrowRight, BookOpen } from "lucide-react";
import styles from "./compliance-panel.module.css";
import layout from "./layout.module.css";

const groups = ["中国出口", "运输要求", "美国进口"] as const;
const allReferences = "all-references";

export function CompliancePanel({ check, entries, stage, onStage, onReview, onAdopt, mode, edited, selection, setSelection }: {
  selection: string | null; setSelection: (key: string | null) => void;
  check: Precheck; entries: PublicCompliance[]; stage: Stage; onStage: (stage: Stage) => void;
  onReview: (id: string, record: ReviewRecord) => void; onAdopt?: () => void;
  mode: "demo" | "live"; edited: boolean;
}) {
  const { readiness, findings, facts } = check;
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const origin = useRef<{ button: HTMLButtonElement; page: number } | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const ranked = [...findings].sort((left, right) => Number(right.priority === "high") - Number(left.priority === "high"));
  useEffect(() => setReasons({}), [check.inputVersion]);
  const selected = findings.find(finding => {
    const key = findingFingerprint(check.inquiryId, finding);
    return selection === key || selection?.startsWith(key + "|");
  });
  const singleReference = selected?.refs.find(id => selection?.endsWith("|" + id));
  const showAllReferences = selection === allReferences;
  const viewingReferences = showAllReferences || !!selected;
  const referenceIds = new Set([
    ...findings.flatMap(finding => finding.refs),
    ...check.docs.flatMap(doc => doc.source_refs),
  ]);
  const ticketReferences = entries.filter(entry => referenceIds.has(entry.id));
  const related = selected ? entries.filter(entry => selected.refs.includes(entry.id)) : ticketReferences;
  const shown = showAll ? ranked : ranked.slice(0, 3);

  useLayoutEffect(() => {
    const panel = list.current?.parentElement;
    const saved = origin.current;
    if (viewingReferences) {
      panel?.scrollIntoView();
      back.current?.focus({ preventScroll: true });
    } else if (saved) {
      window.scrollTo(0, saved.page);
      saved.button.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [viewingReferences]);

  function openReferences(button: HTMLButtonElement, id: string) {
    origin.current = { button, page: window.scrollY };
    setSelection(id);
  }

  return <>
    <div className={layout.policyBar} hidden={viewingReferences}>
      <h2>合规预审</h2>
      <Button variant="secondary" size="sm" onClick={event => openReferences(event.currentTarget, allReferences)}>
        <BookOpen size={15} aria-hidden="true" />政策与案例{ticketReferences.length > 0 && " · " + ticketReferences.length}
      </Button>
    </div>
    <div className={styles.stack} ref={list} hidden={viewingReferences}>
      <Card className={styles.card}>
        <div className={styles.heading}><h2>报价前准备度</h2><Badge tone="info">desk-readiness-v3</Badge></div>
        <label>阶段 <select value={stage} onChange={event => onStage(event.target.value as Stage)}>
          {stages.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <p className={styles.score}>{readiness.score === null ? "待评估" : readiness.score + " 分"}</p>
        <p>{readiness.earned} / {readiness.max} · {readiness.count} 项适用</p>
        <p><strong>{readiness.action}</strong>　{check.next}</p>
        <p className="muted">{mode === "live" ? "AI 辅助提取 · 合规事实、适用性与计分由本地规则判定" : "本地规则 · 已核验知识快照"} · {check.as_of_date}</p>
        {readiness.dimensions.map(({ label, items }) => <details key={label}>
          <summary>{label} · {items.reduce((sum, item) => sum + (item.earned ?? 0), 0)} / {items.filter(item => item.earned !== null).length * 5}</summary>
          <ul>{items.map(item => <li key={item.id}>{item.label} · {item.earned === null ? "排除：" + item.reason : item.earned + "/5"}</li>)}</ul>
        </details>)}
      </Card>
      <Card className={styles.card}>
        <div className={styles.heading}><h2>出海合规预审风险</h2><Badge tone="neutral">{findings.length} 项</Badge></div>
        <p>PO {check.po ?? "未知"} · {facts.route ?? "目的地未知"} · {facts.incoterm ?? "条款未知"}{facts.transport ? (" · " + (facts.transport === "ocean" ? "海运" : "空运")) : ""}</p>
        <p>{facts.transport === "air" ? (facts.pieces ?? "—") + " 件" : (facts.containers ?? "—") + " × " + (facts.unitType ?? "柜型未知")} · 毛重 {facts.gross?.toLocaleString("en-US") ?? "未知"} kg
          {facts.value && <> · 货值 {facts.value.currency} {facts.value.amount?.toLocaleString("en-US")}</>}</p>
        <details><summary>主体、原产及文件证据</summary>
          <p>委托出口方 {facts.roles.actual_exporter ?? "未知"} · 代理出口方 {facts.roles.export_agent ?? "未知"} · 生产商 {facts.roles.producer ?? "未知"}</p>
          <p>发货人 {facts.roles.shipper ?? "未知"} · 报关代理 {facts.roles.customs_agent ?? "未知"} · 美国 IOR {facts.roles.us_ior ?? "未知"}</p>
          <p>制造国 {facts.manufacturing_country ?? "未知"} · 声明原产国 {facts.declared_origin_country ?? "未知"} · 发运国 {facts.dispatch_country ?? "未知"}</p>
          <p>转运国 {facts.transit_countries.join("、") || "未知"} · 采伐国 {facts.material_harvest_country ?? "未知"} · 筛查 {check.screening}</p>
        </details>
        {facts.descriptionNeedsClarification && <p>邮件概称和同票箱单细分并存，待业务澄清。</p>}
        {check.separate.length > 0 && <p role="status">以下附件独立核对 · {check.separate.map(source => source.label + "（PO " + (source.po ?? "未知") + "）").join("、")}</p>}
        {groups.map(group => {
          const groupTotal = findings.filter(finding => finding.group === group).length;
          const groupShown = shown.filter(finding => finding.group === group);
          return <section aria-label={group} key={group}>
            <h3>{group}（{groupTotal}）</h3>
            {groupShown.length === 0 && <p className={styles.groupHint}>
              {groupTotal === 0 ? "当前无命中" : `已命中 ${groupTotal} 项，点击下方「展开其余风险」查看`}
            </p>}
            {groupShown.map(finding => {
              const key = findingFingerprint(check.inquiryId, finding);
              const references = entries.filter(entry => finding.refs.includes(entry.id));
              const first = references[0];
              return <article key={key} className={styles.finding} data-priority={finding.priority}>
                <strong>{finding.id} · {finding.item_ids?.length ? finding.item_ids.join("、") + " " : ""}{finding.title}</strong>
                <p>{finding.reason}</p><p>责任人 {finding.owner} · 暂缓 {finding.restricted}</p>
                {finding.staged_docs ? <>
                  <p>首轮问什么 · {finding.staged_docs.first_round.join("、")}</p>
                  <p>什么情况下再要 · {finding.staged_docs.when_updated} · {finding.staged_docs.conditional.join("、")}</p>
                </> : <p>{finding.next}</p>}
                <details><summary>原文证据</summary>{finding.evidence.map((item, index) =>
                  <blockquote key={index}><strong>{item.label}</strong> · {item.quote}</blockquote>)}
                  <p>{finding.refs.filter(id => entries.some(entry => entry.id === id)).join("、") || "适用依据待核"} · 核验日 {check.as_of_date}</p>
                </details>
                <details name="desk-policy" className={layout.policy}>
                  <summary>政策与案例{references.length > 0 && " · " + references.length}</summary>
                  <div>
                    {first ? <>
                      <strong>{first.id} · {first.title}</strong>
                      <p>{first.summary}</p>
                      <small className="muted">{first.agency} · 核验日 {check.as_of_date}</small>
                    </> : <p className="muted">适用依据待核。</p>}
                    <button className="inline-action" onClick={event => openReferences(event.currentTarget, key)}>
                      查看完整依据 <ArrowRight size={14} />
                    </button>
                  </div>
                </details>
              </article>;
            })}
          </section>;
        })}
        {ranked.length > 3 && <Button variant="secondary" size="sm" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? "收起其余风险" : `展开其余 ${ranked.length - shown.length} 项风险（共 ${ranked.length} 项）`}
        </Button>}
      </Card>
      {!findings.length && <p className={styles.noFindings}>
        <strong>未识别到专项风险不代表通过。</strong>请按文件清单核实货物和申报资料。
      </p>}
      <Card className={`${styles.card} ${styles.documents}`} id="desk-documents">
        <div className={styles.heading}><h2>文件清单与补问</h2><Button size="sm" data-tour-target={onAdopt && check.questions.length ? "desk-adopt" : undefined} disabled={!onAdopt || !check.questions.length} onClick={onAdopt}>采纳缺项到双语草稿</Button></div>
        <p className="muted">核验记录限本浏览器本票。更换证据后重新核验。</p>
        {edited && <p role="status">证据已更新，请复核已编辑或采纳的草稿。</p>}
        <div className={styles.table}><table>
          <thead><tr><th scope="col">文件及条件</th><th scope="col">核验原因与状态</th><th scope="col">核验依据</th></tr></thead>
          <tbody>{check.docs.map(doc => <tr key={doc.id}>
            <td><strong>{doc.name}</strong><br />{doc.category} · {doc.provider}<br />{doc.condition}</td>
            <td>
              <div className={styles.review}>
                <input aria-label={doc.name + "核验原因"} placeholder="填写核验原因" value={reasons[doc.id] ?? ""} maxLength={200}
                  onChange={event => setReasons(current => ({ ...current, [doc.id]: event.target.value }))} />
                <select aria-label={doc.name + "状态"} value={doc.status}
                  onChange={event => {
                    const status = event.target.value as ReviewRecord["status"];
                    onReview(doc.id, { status, reason: reasons[doc.id]?.trim() || "业务员手动更新状态", at: new Date().toISOString() });
                  }}>
                  {fileStates.map(status => <option key={status} disabled={status === "人工已核" && !reasons[doc.id]?.trim()}>{status}</option>)}
                </select>
              </div>
              {doc.review && <small>{doc.review.reason} · {new Date(doc.review.at).toLocaleString("zh-CN")}</small>}
            </td>
            <td>
              {!doc.source_refs.length && !doc.evidence_quote.length && <small className="muted">待补证</small>}
              {doc.source_refs.length > 0 && <small>{doc.source_refs.join("、")}</small>}
              {doc.evidence_quote.map((item, index) => <small key={index}>{item.label} · {item.quote}</small>)}
            </td>
          </tr>)}</tbody>
        </table></div>
      </Card>
    </div>
    {viewingReferences && <Card className={`${styles.card} ${layout.detail}`} role="region" aria-label="政策与案例">
      <div className={styles.heading}>
        <Button ref={back} variant="secondary" size="sm" onClick={() => setSelection(null)}><ArrowLeft size={15} />返回合规预审</Button>
        <h2>政策与案例</h2>
      </div>
      {selected ? <>
        <p>{selected.title} · {selected.owner}</p><p>{selected.reason}</p>
        {selected.evidence.map((item, index) => <blockquote key={index}><strong>{item.label}</strong> · {item.quote}</blockquote>)}
      </> : related.length > 0 && <p>以下依据来自本票风险和文件清单的引用，适用性仍需结合本票条件核对。</p>}
      <p className="muted">本地知识快照 · 核验日 {check.as_of_date}</p>
      {(["policy", "case"] as const).filter(kind => related.some(entry => entry.kind === kind)).map(kind => {
        const matches = related.filter(entry => entry.kind === kind && (!singleReference || entry.id === singleReference));
        if (singleReference && !matches.length) return null;
        return <section key={kind}><h3>{kind === "policy" ? "官方政策" : "执法案例"}</h3>
          {matches.map(entry => <Reference key={entry.id} entry={entry} />)}
        </section>;
      })}
      {!singleReference && !related.length && <p className="muted">{selected ? "这条风险暂无已匹配的公开政策或案例。" : "本票暂无已匹配的公开政策或案例。"}请结合风险提示和文件清单继续核对。</p>}
      {!singleReference && <small className="muted">暂无已核实的相关行业动态。</small>}
    </Card>}
  </>;
}

function Reference({ entry }: { entry: PublicCompliance }) {
  return <article className={styles.reference}>
    <strong>{entry.id} · {entry.title}</strong>
    <p>{entry.agency} · {entry.published_on ?? "发布日未知"}{entry.actor ? " · 责任主体 " + entry.actor : ""}</p>
    <p>{entry.summary}</p>
    {entry.citation && <p>{entry.citation}</p>}
    {entry.version_notes && <p>{entry.version_notes}</p>}
    {entry.official_sources.map(source => <a className="inline-action" key={source.url} href={source.url} rel="noreferrer" target="_blank">{source.label}</a>)}
  </article>;
}
