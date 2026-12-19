"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Textarea } from "@/components/ui";
import { getUserAiHeaders } from "@/lib/client-ai";
import { addKnowledgeCard, listKnowledgeCards } from "@/lib/local-store";
import { JFK_CASE_ID, jfkExamples, jfkFollowUp, jfkOpening, jfkRisks, jfkSensitiveText, jfkSource, jfkSteps, jfkTitle, jfkActionsSchema, protectJfkActions, protectJfkRawActions, protectJfkRound, runJfkTraining, type JfkAction } from "@/lib/jfk-training";
import { jfkDemoReview, jfkDemoReviewSource, jfkReviewGroups, legacyFullReviewSummary } from "@/lib/jfk-demo-review";
import styles from "./jfk-workspace.module.css";

const storageKey = "tradepilot.simulator." + JFK_CASE_ID;
type StandardStage = "risk" | "business";
type Round = { actions: JfkAction[]; draft: string; standardDraft?: StandardStage; cardId?: string };
const empty: Round = { actions: [], draft: "" };
let draftInTab = "";

function readRound(): Round | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return draftInTab ? { ...empty, draft: draftInTab } : null;
    const saved = JSON.parse(raw);
    const actions = jfkActionsSchema.safeParse(saved?.actions);
    if (!actions.success || typeof saved.draft !== "string" || saved.draft.length > 1600) {
      sessionStorage.removeItem(storageKey);
      return null;
    }
    const clean: Round = restoreDraftMetadata(protectJfkRound({ actions: actions.data, draft: saved.draft }), saved);
    const serialized = JSON.stringify(clean);
    if (raw !== serialized) sessionStorage.setItem(storageKey, serialized);
    return draftInTab && draftInTab !== clean.draft ? { ...clean, draft: draftInTab, standardDraft: undefined } : clean;
  } catch {
    try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be disabled. */ }
    return null;
  }
}

function restoreDraftMetadata(round: Round, saved: { standardDraft?: unknown; cardId?: unknown }) {
  const stage = saved.standardDraft;
  const standardDraft: StandardStage | undefined = (stage === "risk" || stage === "business") && round.draft === jfkExamples[stage].en ? stage : undefined;
  const cardId = typeof saved.cardId === "string" && /^review-jfk-training-[a-f0-9-]{36}$/.test(saved.cardId) ? saved.cardId : undefined;
  return { ...round, standardDraft, cardId };
}

export function JfkWorkspace({ presentation }: { presentation: boolean }) {
  const [round, setRound] = useState(empty);
  const [resume, setResume] = useState<Round | null>(null);
  const [coachOpen, setCoachOpen] = useState(true);
  const [notice, setNotice] = useState("");
  const [replacement, setReplacement] = useState<{ text: string; standardDraft?: StandardStage } | null>(null);
  const [aiText, setAiText] = useState<{ zh: string; en?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const presetPanel = useRef<HTMLDivElement>(null);
  const savedCardId = round.cardId;
  const run = runJfkTraining(round.actions);
  const preset = run.stage === "review" ? jfkDemoReview(round.actions) : undefined;
  const presetSummary = preset?.summary;
  const fullReview = preset?.score === 100;
  const stageIndex = run.stage === "risk" ? 0 : run.stage === "business" ? 1 : 2;
  const step = run.passedRisk ? "business" : "risk";
  const suggestion = jfkExamples[step];
  const last = run.attempts.at(-1);
  const blockedCount = run.attempts.filter(x => x.blocked.length).length;
  const missingCount = run.attempts.filter(x => !x.blocked.length && x.missing.length).length;

  useEffect(() => {
    const saved = readRound();
    if (saved && (saved.actions.length || saved.draft.trim())) {
      if (presentation) setResume(saved);
      else setRound(saved);
    }
    return () => request.current?.abort();
  }, [presentation]);

  useLayoutEffect(() => {
    const panel = presetPanel.current;
    if (!presetSummary || !panel?.getClientRects().length) return;
    const { top, bottom, height } = panel.getBoundingClientRect();
    const viewport = document.documentElement.clientHeight;
    if (top < 0 || bottom > viewport) {
      panel.scrollIntoView({ block: height > viewport ? "start" : "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [presetSummary]);

  useEffect(() => {
    if (!fullReview || !presetSummary || !savedCardId) return;
    const saved = listKnowledgeCards().find(card => card.id === savedCardId);
    if (saved?.summary !== legacyFullReviewSummary) return;
    try {
      addKnowledgeCard({ ...saved, summary: presetSummary, content: saved.content.replace(legacyFullReviewSummary, presetSummary) });
    } catch { /* An unavailable card store must leave the recap usable. */ }
  }, [fullReview, presetSummary, savedCardId]);

  function save(value: Round) {
    setRound(value);
    draftInTab = jfkSensitiveText(value.draft) ? "" : value.draft;
    try { sessionStorage.setItem(storageKey, JSON.stringify(restoreDraftMetadata(protectJfkRound(value), value))); }
    catch { setNotice("浏览器无法保存本轮练习，请保留当前页面。"); }
  }

  function fill(text: string, standardDraft?: StandardStage) {
    if (resume || run.stage === "review") return;
    if (round.draft.trim() && round.draft !== text) {
      setReplacement({ text, standardDraft });
      setNotice("回复框已有草稿，请确认是否替换。");
      return;
    }
    save({ ...round, draft: text, standardDraft });
    setNotice("已填入回复框，可编辑后再发送。");
  }

  function submit(action: JfkAction) {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setReplacement(null);
    setAiText(null);
    setNotice("");
    const actions = protectJfkRawActions([...round.actions, action]);
    const next = runJfkTraining(actions).attempts.at(-1);
    save({ actions, draft: action.kind !== "finish" && !next?.blocked.length ? "" : round.draft });
    setCoachOpen(true);
  }

  async function getCoaching() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setAiText(null);
    setNotice("");
    try {
      const response = await fetch("/api/simulator/jfk", {
        method: "POST", headers: { "Content-Type": "application/json", ...getUserAiHeaders() },
        body: JSON.stringify({ actions: protectJfkActions(round.actions) }), signal: controller.signal,
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (response.ok && data.ok) setAiText(data.coaching);
      else setNotice(data.error ?? "AI 辅导暂不可用。");
    } catch {
      if (!controller.signal.aborted) setNotice("AI 辅导暂不可用。");
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("已复制英文回复。");
    } catch { setNotice("无法访问剪贴板。请选中英文建议手动复制。"); }
  }

  function saveCard() {
    const summary = preset?.summary ?? "按箱单核实品名、材质、用途和专项要求。询价可同步进行，舱位等书面确认。";
    const review_details = {
      scenario: "JFK 空运询盘 · 模糊品名与合规风险",
      evidence: "脱敏训练案例 TP-JFK-01。装箱单列有铝型材、电机与无线遥控器。",
      actions: "共练习 " + run.attempts.length + " 次，其中 " + blockedCount + " 次被拦截，" + missingCount + " 次补问不完整。",
      outcome: preset ? jfkDemoReviewSource + " · " + preset.score + "/100。 " + preset.impact + " " + preset.next : [
        run.passedRisk ? "已完成询盘风险应对。" : "询盘风险应对仍待完成。",
        run.passedBusiness ? "已完成 KJ 询价沟通，并说明舱位待书面确认。" : "KJ 商务推进仍待完成。",
      ].join(""),
      english: suggestion.en,
      topics: ["空运", "合规预审", "客户沟通"],
    };
    try {
      const id = "review-jfk-training-" + crypto.randomUUID();
      addKnowledgeCard({ id, title: "JFK 空运 · " + (run.passedBusiness ? "风险核验与商务推进" : "风险补问练习"),
        summary, content: [review_details.evidence, review_details.actions, review_details.outcome, summary].join("\n"),
        tags: ["air", "JFK", "合规预审"], review_details, source_type: "user_review", official_url: null, zhihu_url: null });
      save({ ...round, cardId: id });
      setNotice("已保存脱敏经验卡。");
    } catch { setNotice("经验卡未保存，请检查浏览器存储权限。"); }
  }

  return <article className={styles.case}>
    <header className={styles.header}>
      <div><div className={styles.source}>{jfkSource}</div><h2>{jfkTitle}</h2></div>
      <Link href="/desk" className="inline-action">← 返回询盘工作台</Link>
    </header>
    <ol className={styles.stages} aria-label="训练阶段">{jfkSteps.map((label, index) =>
      <li key={label} aria-current={index === stageIndex ? "step" : undefined}>{label}</li>)}</ol>
    <div className={styles.layout}>
      <section className={styles.mail} aria-label="模拟客户邮件">
        <h3 data-tour-target={run.stage === "business" ? "jfk-business-mail" : "jfk-mail"}>模拟客户邮件</h3>
        <p className={styles.subject} lang="en">{jfkOpening.subject}</p>
        {step === "risk" || run.stage === "review" ? <>
          <p lang="en">We need your best air freight rates to JFK for two packages of <mark>industrial frame parts and accessories</mark>. The shipment includes <mark>aluminum profiles, small motors and wireless remote controllers</mark>. Please see the attached packing list. These are just ordinary accessories. <mark>Can you ship everything as general cargo and guarantee there will be no additional duties in the US?</mark> We need your quotation today.</p>
          <details><summary>中文对照</summary><p>{jfkOpening.zh}</p></details>
          <details><summary>随附装箱单 · 三项待核明细</summary><p>A1 中国原产 6063-T5 挤压铝型材 · A5 小型电机 · A6 无线遥控器。两件外包装。</p></details>
        </> : <>
          <p lang="en">{jfkFollowUp.en}</p>
          <details><summary>中文对照</summary><p>{jfkFollowUp.zh}</p></details>
        </>}
        {run.stage !== "review" && <form className={styles.editor} onSubmit={event => {
          event.preventDefault();
          if (!round.draft.trim() || resume || round.actions.length >= 59) return;
          const standard = round.standardDraft === step && round.draft === suggestion.en;
          submit(standard ? { kind: "standard-reply", stage: step } : { kind: "reply", text: round.draft.trim() });
        }}>
          {resume && <div className={styles.resume}>
            <p>当前展示首关。浏览器保留上次练习进度，自写草稿仅在当前标签页保留。</p>
            <div className={styles.actions}>
              <Button size="sm" data-tour-target="jfk-resume" onClick={() => { setRound(resume); setResume(null); }}>继续上次练习</Button>
              <Button size="sm" variant="secondary" onClick={() => { setResume(null); save(empty); }}>清空旧记录并开始新练习</Button>
            </div>
          </div>}
          <label htmlFor="jfk-draft">你的回复</label>
          <Textarea id="jfk-draft" rows={3} maxLength={1600} value={round.draft} ref={editor}
            placeholder="可用中文或英文自由回复" disabled={!!resume || round.actions.length >= 59}
            onChange={event => { setReplacement(null); save({ ...round, draft: event.target.value, standardDraft: undefined }); }} />
          <div className={styles.actions}>
            <Button size="sm" type="submit" data-tour-target={!resume ? "jfk-send" : undefined} disabled={!!resume || !round.draft.trim() || round.actions.length >= 59}>模拟发送</Button>
            <Button size="sm" variant="secondary" disabled={!!resume || round.actions.length >= 59} onClick={() => fill(suggestion.wrong)}>试填常见错误</Button>
            <Button size="sm" variant="secondary" data-tour-target={!resume ? "jfk-finish" : undefined} disabled={!!resume} onClick={() => submit({ kind: "finish" })}>结束并复盘</Button>
          </div>
          {replacement && <div className={styles.actions}>
            <Button size="sm" onClick={() => { save({ ...round, draft: replacement.text, standardDraft: replacement.standardDraft }); setReplacement(null); setNotice("已替换草稿，可编辑后再发送。"); }}>确认替换草稿</Button>
            <Button size="sm" variant="secondary" onClick={() => { setReplacement(null); setNotice("当前草稿已保留。"); }}>保留当前草稿</Button>
          </div>}
        </form>}
        {run.stage === "review" && <section className={styles.editor} aria-label="训练复盘">
          <h3 data-tour-target="jfk-review">训练复盘</h3>
          {preset ? <div ref={presetPanel} className={styles.recap} aria-label="预存复盘">
            <div className={styles.recapHeader}>
              <p className={styles.recapScore}><strong>{preset.score}</strong><span> / 100</span></p>
              <h4>Docky 带教评分</h4>
            </div>
            <div className={styles.recapGroups}>
              {Object.entries(jfkReviewGroups).map(([group, label]) => {
                const items = preset.items.filter(item => item.group === group);
                const earned = items.reduce((total, item) => total + item.earned, 0);
                const maximum = items.reduce((total, item) => total + item.points, 0);
                return <details key={group}>
                  <summary><span>{label}</span><strong>{earned} / {maximum}</strong></summary>
                  <ul>{items.map(item => <li key={item.label}><span>{item.label}</span>
                    <span>{item.earned} / {item.points} 分</span></li>)}</ul>
                </details>;
              })}
            </div>
            <div className={styles.recapNotes}>
              <div>
                <h4>复盘要点</h4>
                <p>{preset.summary}</p>
                <p>{preset.impact}</p>
              </div>
              <div><h4>下一步建议</h4><p>{preset.next}</p></div>
            </div>
          </div> : <p>{run.passedRisk ? "已完成品名、专项风险和下一步的客户沟通。" : "本轮尚未完成风险应对。"}
            {run.passedBusiness ? " 已向 KJ 询价，舱位仍待承运人书面确认。" : " 商务推进仍待完成。"}</p>}
          <p>提交 {run.attempts.length} 次 · 拦截 {blockedCount} 次 · 补问提醒 {missingCount} 次</p>
          <ol>{run.attempts.map((attempt, index) => <li key={index}>
            第 {index + 1} 次 · {jfkSteps[attempt.stage === "risk" ? 0 : 1]} · {attempt.blocked.length
              ? attempt.blocked.join(" ") : attempt.missing.length ? "待补充 " + attempt.missing.join("、") : "已通过"}
          </li>)}</ol>
          <div className={styles.actions}>
            <Button size="sm" disabled={(!preset && !run.attempts.length) || !!savedCardId} onClick={saveCard}>保存脱敏经验卡</Button>
            {!preset && <Button size="sm" variant="secondary" disabled={!run.attempts.length || busy} onClick={getCoaching}>AI 点评本轮</Button>}
            <Button size="sm" variant="secondary" onClick={() => { setAiText(null); setReplacement(null); setNotice(""); save(empty); }}>开始下一轮</Button>
            {savedCardId && <Link className="inline-action" href={"/hub?card=" + savedCardId}>查看本轮经验卡</Link>}
          </div>
        </section>}
        {notice && <p role="status" className={styles.notice}>{notice}</p>}
      </section>
      <aside className={styles.coach} aria-label="Docky 带教">
        <header className={styles.coachHeader} data-tour-target="jfk-coach">
          <img src="/assets/mascot/docky-3d.png" alt="" width={44} height={44} />
          <div><h3>Docky 带教</h3><span>本关参考 · {jfkSteps[stageIndex]}</span></div>
          <Button size="sm" variant="secondary" aria-expanded={coachOpen} aria-controls="jfk-coach-content" onClick={() => setCoachOpen(!coachOpen)}>{coachOpen ? "收起" : "展开"}</Button>
        </header>
        <div id="jfk-coach-content" hidden={!coachOpen}>
          {run.stage === "risk" && <><ul className={styles.risks}>{jfkRisks.map(([title, text]) =>
            <li key={title}><b>{title}</b> {text}</li>)}</ul>
            <p className={styles.caution}>可同步询运费。承运条件与进口税费待核，不能先承诺全部普货或无额外税费。</p></>}
          {run.stage === "business" && <p className={styles.caution}>向 KJ 询价与班期，等承运人书面确认舱位，主动给出下次更新时间。</p>}
          {last && (last.blocked.length > 0 || last.missing.length > 0) && <div className={styles.feedback} role="status">
            <strong>{last.blocked.length ? "已拦截 · 未发送" : "补问提醒 · 本关待完成"}</strong>
            <ul>{(last.blocked.length ? last.blocked : last.missing).map(item => <li key={item}>{item}</li>)}</ul>
            {run.stage !== "review" && <Button size="sm" variant="secondary" disabled={busy} onClick={getCoaching}>AI 辅导改写</Button>}
          </div>}
          <div className={styles.suggestion}>
            <h4>英文建议</h4><p lang="en">{suggestion.en}</p>
            <details><summary>中文对照</summary><p>{suggestion.zh}</p></details>
            <div className={styles.actions}>
              <Button size="sm" data-tour-target={!resume && run.stage !== "review" ? "jfk-fill" : undefined} disabled={!!resume || run.stage === "review"} onClick={() => { fill(suggestion.en, step); editor.current?.focus({ preventScroll: true }); }}>一键填入</Button>
              <Button size="sm" variant="secondary" onClick={() => void copy(suggestion.en)}>复制英文</Button>
            </div>
          </div>
          {busy && <p role="status">正在生成 AI 辅导…</p>}
          {aiText && <div className={styles.feedback}><h4>AI 辅导</h4>
            <p>{aiText.zh}</p>{aiText.en && <><p lang="en">{aiText.en}</p><Button size="sm" onClick={() => fill(aiText.en!)}>采纳 AI 建议</Button></>}
          </div>}
        </div>
      </aside>
    </div>
  </article>;
}
