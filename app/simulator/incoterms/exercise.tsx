"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardList, MessageCircle } from "lucide-react";
import { Badge, Button, Textarea } from "@/components/ui";
import { insertEnglishSnippet } from "@/lib/desk-draft";
import { getUserAiHeaders } from "@/lib/client-ai";
import { getFees, getRule, type FeeId } from "@/lib/rules/incoterms";
import type { TrainingCase } from "@/lib/data/incotermsCases";
import { choiceLabel, type Choice, type Row } from "./presentation";
import styles from "./workspace.module.css";

type Feedback = {
  id: string; risk: string; correct: Choice; explanation: string; evidence: string; nodeEvidence: string;
  details?: { missingFees: FeeId[]; extra: FeeId[]; checks: string[]; reply: string; focus: number | null };
};
export type Attempt = {
  point?: Choice; result?: Feedback; fees: FeeId[]; draft: string; hint: boolean;
};
export const emptyAttempt: Attempt = { fees: [], draft: "", hint: false };

export function FeeList({ row, step, jump, filter, setFilter }: {
  row: Row; step: number; jump: (next: number) => void; filter: string; setFilter: (value: string) => void;
}) {
  const fees = getFees(row.rule.rawTerm, row.options);
  const shown = fees.filter(fee => filter === "all" || filter === "pending" || filter === "step" && fee.node === step);
  const labels = [["all", "全部"], ["step", "本段应核"], ["listed", "报价已列"], ["pending", "待询"], ["included", "已含／排除"]];
  return <section className="panel" aria-label="费用核对">
    <div className="panel-heading"><h2><ClipboardList size={17} aria-hidden="true" /> {row.rule.term} · 费用核对</h2><Badge>金额待询</Badge></div>
    <div className={styles.body}>
      <div className={styles.options} role="group" aria-label="费用筛选">
        {labels.map(([value, label]) => <Button key={value} size="sm" variant="secondary" aria-pressed={filter === value}
          onClick={() => setFilter(value)}>{label}</Button>)}
      </div>
      <p className="muted">仅列核价范围，未匹配有效报价。展开费项查看凭据、委托与结算对象。</p>
      {shown.length > 0 ? <div className={styles.fees}>
        <div className={styles.feeHead}><span>费用项目</span><span>合同承担</span><span>价格状态</span></div>
        {shown.map(fee => <details key={fee.id}>
          <summary><span>{fee.label}</span><span>{fee.bearer.replace("卖方", "交货方侧").replace("买方", "接货方侧")}</span><span>{fee.status}</span></summary>
          <div><p>{fee.reason}</p><p>凭据：{fee.evidence}。计价单位：{fee.unit}。</p>
            <p>委托方：{fee.commissionedBy}。收款对象：{fee.billTo}。</p>
            <Button size="sm" variant="ghost" onClick={() => jump(fee.node)}>定位第 {fee.node + 1} 步</Button>
          </div>
        </details>)}
      </div> : <p>{filter === "step" ? "本步骤暂无核价项，切回全部可查看完整清单。" : "本题没有匹配的报价记录。"}</p>}
    </div>
  </section>;
}

export function Exercise({ item, attempt, update, returnToGraph }: {
  item: TrainingCase; attempt: Attempt; update: (change: Partial<Attempt>) => void; returnToGraph: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  const { point, result, fees, draft } = attempt;
  const details = result?.details;
  const menu = getFees(item.rawTerm, { mode: item.mode });
  const labels = (ids: FeeId[]) => menu.filter(fee => ids.includes(fee.id)).map(fee => fee.label).join("、");
  async function submit(stage: "risk" | "fees" | "coach") {
    if (!point || busy) return;
    const req = new AbortController();
    task.current = req;
    setBusy(true);
    setNotice("");
    try {
      const res = await fetch("/api/simulator/incoterms", {
        method: "POST", headers: { "Content-Type": "application/json",
          ...(stage === "coach" ? getUserAiHeaders() : {}) },
        body: JSON.stringify({ id: item.id, point, fees: stage === "risk" ? undefined : fees, coach: stage === "coach" }),
        signal: req.signal,
      });
      if (!res.ok) throw new Error("feedback");
      const response: Feedback = await res.json();
      if (req.signal.aborted || response.id !== item.id) return;
      update({ result: response });
      if (stage === "coach" && response.details?.focus == null) setNotice("AI 未配置或响应不可用，保留预设反馈。");
    } catch {
      if (req.signal.aborted) return;
      if (stage === "risk") {
        const rule = getRule(item.rawTerm, { mode: item.mode });
        const correct = rule.risk?.id ?? "clarify";
        update({ result: { id: item.id, risk: point === correct ? "正确" : "错误", correct, explanation: rule.basis,
          evidence: item.rawTerm, nodeEvidence: rule.risk?.evidence ?? rule.warning } });
      }
      setNotice("当前使用本地规则。选项和草稿已保留，可重试提交。");
    } finally { if (!req.signal.aborted) setBusy(false); }
  }
  function adopt() {
    if (!details) return;
    const next = insertEnglishSnippet(draft, details.reply);
    if (next.length > 2500) { setNotice("稿件太长，请先精简或复制补问。"); return; }
    setNotice(next === draft ? "补问已在本题草稿中。" : "已采纳到本题草稿。");
    update({ draft: next });
  }
  return <section className="panel" aria-label="术语练习">
    <div className="panel-heading"><h2><MessageCircle size={17} aria-hidden="true" /> {item.id} · 单票练习</h2>
      <Badge>{details?.focus != null ? "AI 选取核对重点" : "本地规则 · 预设反馈"}</Badge></div>
    <div className={styles.body}>
      <h3>1. 确认风险交接</h3>
      <div className={styles.options}>
        <span>{point ? "已选：" + choiceLabel(point) : "请先在图中选择交接位置"}</span>
        {!result && <>
          <Button size="sm" disabled={!point || busy} onClick={() => void submit("risk")}>提交交接点</Button>
          <Button size="sm" variant="secondary" onClick={() => update({ hint: !attempt.hint })}>查看询盘线索</Button>
        </>}
        {result && <Button size="sm" variant="secondary" disabled={busy} onClick={() => {
          update({ result: undefined, point: undefined }); setNotice(""); returnToGraph();
        }}>重新选择</Button>}
      </div>
      {attempt.hint && !result && <p className="muted">{item.hint}</p>}
      {result && <>
        <div className={styles.feedback}>
          <strong>{result.risk} · {choiceLabel(result.correct)}</strong>
          <p>{result.explanation}</p><p>核实：{result.nodeEvidence}</p>
          <p>题面依据：<span lang="en">{result.evidence}</span></p>
          <Button size="sm" variant="ghost" onClick={returnToGraph}>回到风险图</Button>
        </div>
        <h3>2. 勾选这封询盘应优先核对的费用</h3>
        <p className="muted">区分本题重点与仍需确认适用条件的项目。多选不会自动算作全部答对。</p>
        <div className={styles.checks}>
          {menu.map(fee => <label key={fee.id}><input type="checkbox" disabled={busy} checked={fees.includes(fee.id)}
            onChange={e => { update({ fees: e.target.checked ? [...fees, fee.id] : fees.filter(f => f !== fee.id),
              result: { ...result, details: undefined } }); setNotice(""); }} /> {fee.label}</label>)}
        </div>
        <div><Button size="sm" disabled={!fees.length || busy} onClick={() => void submit("fees")}>核对费用</Button></div>
        {details && <>
          <div className={styles.feedback}>
            <strong>{details.missingFees.length ? "待补：" + labels(details.missingFees) : "题目重点已覆盖"}</strong>
            {details.extra.length > 0 && <p>非本题优先项，另核适用条件：{labels(details.extra)}</p>}
            <p>核价条件：{details.checks.join("；")}。</p>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void submit("coach")}>AI 选取核对重点</Button>
            {details.focus !== null && <p>优先追问：{details.checks[details.focus]}</p>}
          </div>
          <h3>3. 回应客户追问</h3>
          <p lang="en">{item.question}</p>
          <label>本题英文草稿
            <Textarea lang="en" maxLength={2500} rows={4} value={draft} onChange={e => { update({ draft: e.target.value }); setNotice(""); }} />
          </label>
          <details className={styles.feedback}><summary>查看参考补问</summary>
            <p lang="en">{details.reply}</p>
            <div className={styles.options}>
              <Button size="sm" onClick={adopt}>采纳到本题草稿</Button>
              <Button size="sm" variant="secondary" onClick={async () => {
                try { await navigator.clipboard.writeText(details.reply); setNotice("已复制英文补问。"); }
                catch { setNotice("复制不可用，可手动选中补问。"); }
              }}>复制英文补问</Button>
            </div>
          </details>
        </>}
      </>}
      {(busy || notice) && <p role="status">{busy ? "核对中…" : notice}</p>}
    </div>
  </section>;
}
