"use client";

import Link from "next/link";
import { BookOpen, ClipboardList, FilePenLine, MessageCircle, Send, ShieldAlert, Sparkles } from "lucide-react";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type Ref } from "react";
import { handoffOffer, mergeHandoff, NEGOTIATION_LIMIT, type NegotiationPort, type NegotiationSource } from "@/lib/rules/incotermsHandoff";
import { Badge, Button, Textarea } from "@/components/ui";
import { MascotBadge } from "@/components/mascot-badge";
import { dockyOpenEvent, simulatorDockyKey, simulatorFillEvent, type SimulatorDockyUpdate } from "@/components/docky-context";
import { ReviewCardForm, ReviewCards } from "@/components/review-card";
import { getUserAiHeaders } from "@/lib/client-ai";
import { matchingReviews } from "@/lib/fulfillment";
import { useLocalAssets } from "@/lib/local-store";
import type { SimulatorCoaching, SimulatorResult } from "@/app/api/simulator/route";
import type { Exercise, Operation, SimulatorAction } from "@/lib/state-machine";
import type { SimulatorHint } from "@/lib/simulator-guide";
import type { SimulatorDockyProgress } from "@/lib/docky-privacy";
import type { KnowledgeCard } from "@/shared/schema";
import styles from "./workspace.module.css";

type Props = {
  active?: boolean;
  source: NegotiationSource;
  handoff?: Ref<NegotiationPort>;
  opening: string;
  stages: { id: string; title: string }[];
  operationNames: Record<Operation, string>;
  knowledge: Record<string, string>;
  reviewTags: string[];
  initialHint: SimulatorHint;
  initialProgress: SimulatorDockyProgress;
};
const missingNames: Record<string, string> = {
  pieces: "件数", gross_weight: "毛重", volume: "体积或尺寸", cargo_ready_date: "明确货好日",
  incoterm: "条款和指定地点", special_cargo: "无线、带电及磁性", isf_filer: "ISF 申报责任方",
};
const roleNames = { buyer: "Jordan Reed · 美国采购经理", learner: "你 · 销售", operation: "演练操作回执" };
const dockyTips: Record<string, [tip: string, card: string, label: string]> = {
  inquiry_received: ["先问清货好日、件重尺与交接点，再开报价。", "fob-vs-fca", "FOB 与 FCA 交接"],
  clarification: ["问清谁负责 ISF 申报，并约定拿回执的时间。", "isf-10-plus-2", "ISF 10+2 申报"],
  solution_matching: ["先核补料、称重、进港三个截点，再比较船期。", "ocean-cutoff-vgm-si-cy", "美线截单三件套"],
  quote_negotiation: ["想用首单成本价，先核特批范围、货好日和航次。", "first-shipment-approval", "首单成本价特批"],
  booking_confirmation: ["等同航次的舱位和船期回执，再对客户确认。", "planned-and-actual-milestones", "核对履约时间"],
  review: ["写下这轮的原话、核验动作和可复用回信。", "sourcing-privacy", "同行外采与客户脱敏"],
};
type CoachMode = "rewrite" | "review";
type Rewrite = { rewrite: string; rewriteZh?: string | null };
type CoachResponse = { ok: false; error: string } | ({ ok: true } & Rewrite) | { ok: true; coaching: SimulatorCoaching };

type Rehearsal = {
  exercise: Exercise;
  actions: SimulatorAction[];
  session: SimulatorResult | null;
  rewritten: Record<number, string>;
  draft: string;
  suggestion: Rewrite | null;
  coaching: SimulatorCoaching | null;
  cardExample?: KnowledgeCard;
  request?: { controller: AbortController; coach?: CoachMode };
  error: string;
  coachError: string;
  reminder: string;
};

// This in-memory rehearsal belongs to the browser tab and outlives the route.
const emptyRehearsal: Rehearsal = { exercise: "guide", actions: [], session: null, rewritten: {},
  draft: "", suggestion: null, coaching: null, error: "", coachError: "", reminder: "" };
let currentRehearsal = emptyRehearsal;
const listeners = new Set<() => void>();
const subscribeRehearsal = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
function updateRehearsal(changes: Partial<Rehearsal>) {
  currentRehearsal = { ...currentRehearsal, ...changes };
  listeners.forEach(listener => listener());
}

export function SimulatorWorkspace({ active = true, source, handoff, opening, stages, operationNames, knowledge, reviewTags, initialHint, initialProgress }: Props) {
  const { exercise, actions, session, rewritten, draft, error, coachError, suggestion, coaching, cardExample, request, reminder }
    = useSyncExternalStore(subscribeRehearsal, () => currentRehearsal, () => emptyRehearsal);
  const busy = Boolean(request && !request.coach);
  const coachMode = request?.coach ?? null;
  const [fillNotice, setFillNotice] = useState("");
  const { knowledgeCards } = useLocalAssets();
  const log = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const track = useRef<HTMLOListElement>(null);
  const stage = session?.state.stage ?? stages[0].id;
  const turns = session?.turns ?? [{ role: "buyer" as const, text: opening }];
  const review = session?.review;
  const done = stage === "review";
  const atLimit = actions.length >= 59;
  const processing = busy || coachMode !== null;
  const hint = session?.hint ?? initialHint;
  const canFill = !processing && !atLimit && !done && Boolean(hint.sampleEn);

  // The action list is replaced on every submitted turn and on restart, even at the same stage.
  const revision = useMemo(() => Symbol("negotiation-turn"), [actions, exercise]);
  useImperativeHandle(handoff, () => {
    const snapshot = () => currentRehearsal.request || processing || atLimit || done ? null
      : handoffOffer(source, revision, session?.state.known_fields);
    return {
      capture: () => active ? snapshot() : null,
      adopt(offer) {
        if (active) return "stale";
        const { status, draft: next } = mergeHandoff(draft, offer, snapshot());
        if (status === "inserted") {
          updateRehearsal({ draft: next });
          setFillNotice("已追加同票补问，未发送。请核对后再发送。");
        }
        return status;
      },
    };
  });

  useEffect(() => {
    if (!active) {
      try { sessionStorage.removeItem(simulatorDockyKey); } catch {}
      window.dispatchEvent(new CustomEvent(simulatorDockyKey, { detail: null }));
      return;
    }
    const update: SimulatorDockyUpdate = {
      hint, progress: session?.progress ?? { ...initialProgress, exercise }, canFill,
    };
    try { sessionStorage.setItem(simulatorDockyKey, JSON.stringify(update)); } catch {}
    window.dispatchEvent(new CustomEvent<SimulatorDockyUpdate>(simulatorDockyKey, {
      detail: { ...update, reminder: reminder || undefined },
    }));
  }, [active, hint, session, initialProgress, exercise, canFill, reminder]);

  useEffect(() => {
    if (!active) return;
    const fill = () => {
      if (!currentRehearsal.request && canFill && hint.sampleEn) {
        updateRehearsal({ draft: hint.sampleEn });
        setFillNotice("已填入英文参考邮件，核对后可发送。");
        editor.current?.focus();
      }
    };
    window.addEventListener(simulatorFillEvent, fill);
    return () => window.removeEventListener(simulatorFillEvent, fill);
  }, [active, hint, canFill]);

  useEffect(() => () => {
    try { sessionStorage.removeItem(simulatorDockyKey); } catch {}
    window.dispatchEvent(new CustomEvent(simulatorDockyKey, { detail: null }));
  }, []);

  useEffect(() => {
    if (log.current && session && !session.status) log.current.scrollTop = log.current.scrollHeight;
  }, [session]);

  useEffect(() => {
    const strip = track.current;
    const active = strip?.querySelector('[aria-current="step"]');
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    const item = active.getBoundingClientRect();
    const view = strip.getBoundingClientRect();
    if (item.left < view.left) strip.scrollLeft += item.left - view.left;
    else if (item.right > view.right) strip.scrollLeft += item.right - view.right;
  }, [stage]);

  async function requestSimulation(snapshot: Rehearsal, next: SimulatorAction[], controller: AbortController, coach?: CoachMode) {
    const response = await fetch("/api/simulator", {
      method: "POST", headers: { "Content-Type": "application/json", ...getUserAiHeaders() },
      body: JSON.stringify({ exercise: snapshot.exercise, actions: next, coach }), signal: controller.signal,
    });
    if (!response.ok) throw new Error();
    return response.json();
  }

  async function submit(action: SimulatorAction) {
    const snapshot = currentRehearsal;
    if (snapshot.request || done) return;
    const next = [...snapshot.actions, action];
    const controller = new AbortController();
    updateRehearsal({ request: { controller }, error: "", coachError: "", suggestion: null, reminder: "" });
    setFillNotice("");
    try {
      const result: SimulatorResult = await requestSimulation(snapshot, next, controller);
      if (currentRehearsal.request?.controller !== controller) return;
      const reminder = action.kind === "send" && (result.blocked || result.state.stage === stage)
        ? result.blocked ? "回复被拦，点我看提示与参考邮件" : "还在本关，点我看提示与参考邮件" : "";
      updateRehearsal({
        actions: next, session: result, request: undefined, reminder,
        rewritten: result.buyerReply ? { ...snapshot.rewritten, [result.turns.length - 1]: result.buyerReply } : snapshot.rewritten,
        draft: action.kind === "send" && !result.blocked ? "" : currentRehearsal.draft,
      });
    } catch {
      if (currentRehearsal.request?.controller === controller) {
        updateRehearsal({ request: undefined, error: "本轮未提交。草稿已保留，请重试。" });
      }
    }
  }

  async function requestCoach(mode: CoachMode) {
    const snapshot = currentRehearsal;
    if (snapshot.request) return;
    const controller = new AbortController();
    updateRehearsal({ request: { controller, coach: mode }, coachError: "" });
    try {
      const result: CoachResponse = await requestSimulation(snapshot, snapshot.actions, controller, mode);
      if (currentRehearsal.request?.controller !== controller) return;
      if (!result.ok) updateRehearsal({ request: undefined, coachError: result.error });
      else if ("rewrite" in result) updateRehearsal({ request: undefined, suggestion: result });
      else updateRehearsal({ request: undefined, coaching: result.coaching });
    } catch {
      if (currentRehearsal.request?.controller === controller) {
        updateRehearsal({ request: undefined, coachError: "AI 带教暂不可用，请稍后重试。" });
      }
    }
  }

  function fillReviewCard() {
    if (!coaching || !review) return;
    const { highlights, checklist, examples } = coaching;
    updateRehearsal({ cardExample: {
      id: "simulator-coaching-example", title: "盐田至洛杉矶 · 本轮沙盘复盘",
      summary: checklist.join("；").slice(0, 300), content: highlights.join("\n"), tags: reviewTags,
      source_type: "user_review", zhihu_url: null, official_url: null,
      review_details: {
        scenario: "盐田至洛杉矶 · 海运询价与订舱演练",
        evidence: highlights.join("\n") + "\n原话出处 " + examples.map(({ label }) => label).join("、"),
        actions: checklist.join("\n").slice(0, 400), outcome: review.outcome, english: examples[0].rewrite, topics: [],
      },
    } });
  }

  const knowledgeLink = (id: string) => (
    <Link key={id} href={`/hub?card=${encodeURIComponent(id)}`} className="inline-action">{knowledge[id] ?? id}</Link>
  );
  const tip = dockyTips[stage];
  const help = tip && <details>
    <summary>向 Docky 求助</summary>
    <MascotBadge pose="scan" bubble={tip[0]} />
    <p><Link href={`/hub?card=${tip[1]}`} className="inline-action">{tip[2]}</Link></p>
  </details>;

  return <div className={styles.workspace}>
    <ol className={styles.stages} ref={track} aria-label="业务进度" tabIndex={0} data-tour-target="simulator-stages">
      {stages.map(({ id, title }, index) => {
        const current = id === stage;
        const complete = !current && !!session?.visitedStages.some(visited => visited === id);
        return <li key={id} data-complete={complete} aria-current={current ? "step" : undefined}>
          <span className={styles.stepNumber}>{String(index + 1).padStart(2, "0")} / {String(stages.length).padStart(2, "0")}</span>
          <strong>{title}</strong>
          <span className={styles.stepStatus}>{current ? "当前阶段" : complete ? "已完成" : "待进入"}</span>
        </li>;
      })}
    </ol>
    <section className={`panel ${done ? styles.fullWidth : ""}`} aria-label="采购对话">
      <div className="panel-heading"><h2><MessageCircle size={18} aria-hidden="true" /> 采购对话</h2></div>
      <ReviewCards cards={matchingReviews(knowledgeCards, [reviewTags])} />
      <div className={styles.log} ref={log} tabIndex={0} aria-label="对话记录">
        {turns.map((turn, index) => <article className={styles.turn} data-role={turn.role} key={index} data-tour-target={index === 0 ? "simulator-dialogue" : undefined}>
          <strong><span>{index + 1} · </span>{roleNames[turn.role]}</strong>
          <p lang={turn.role === "buyer" ? "en" : undefined}>{rewritten[index] ?? turn.text}</p>
        </article>)}
      </div>
      {!done && <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); void submit({ kind: "send", text: draft }); }}>
        <label htmlFor="learner-message">给 Jordan 的回复</label>
        <p id="simulator-next-step" className="muted" aria-live="polite">{session?.nextStep ?? "先和 Jordan 核对 12/02 的货好日及缺少的货况。"}</p>
        <Textarea id="learner-message" ref={editor} rows={4} maxLength={NEGOTIATION_LIMIT} value={draft} disabled={busy || atLimit} data-tour-target="simulator-composer"
          aria-describedby="simulator-next-step" onChange={(event) => { updateRehearsal({ draft: event.target.value }); setFillNotice(""); }} placeholder="可用中文或英文练习" />
        {fillNotice && <p className="muted" role="status">{fillNotice}</p>}
        {session?.status && <div className={styles.feedback} role="alert">
          <strong><ShieldAlert size={17} aria-hidden="true" />{session.blocked ? "发送已拦截" : "操作暂不可用"}</strong>
          <p>{session.status}</p>
          {session.blocked && <code>{session.blocked.code}</code>}
        </div>}
        {session?.blocked && !atLimit && <div className={styles.coach}>
          <div className={styles.actions} data-tour-target="simulator-rewrite">
            <MascotBadge pose="alert" bubble="这句踩到承诺／泄密红线了。" />
            <Button size="sm" variant="secondary" disabled={processing} onClick={() => void requestCoach("rewrite")}>
              <Sparkles size={15} aria-hidden="true" />{coachMode === "rewrite" ? "生成改写中…" : "AI 帮我合规改写"}
            </Button>
          </div>
          {suggestion && <div className={styles.suggestion}>
            <strong>英文回复（回填发送用）</strong>
            <p lang="en">{suggestion.rewrite}</p>
            {suggestion.rewriteZh && <><strong>中文对照</strong><p lang="zh-CN">{suggestion.rewriteZh}</p></>}
            <Button size="sm" variant="secondary" disabled={processing} onClick={() => {
              updateRehearsal({ draft: suggestion.rewrite });
              setFillNotice("已回填英文，核对后可发送。");
              editor.current?.focus();
            }}><FilePenLine size={15} aria-hidden="true" />回填英文到输入框</Button>
          </div>}
          {coachError && <p className="muted" role="status">{coachError} 草稿已保留。</p>}
        </div>}
        {error && <p className="error-text" role="alert">{error}</p>}
        {atLimit && <p className="muted">本轮已达练习上限，可结束并查看复盘。</p>}
        <div className={styles.actions}>
          <Button type="submit" disabled={processing || !draft.trim() || atLimit}><Send size={15} aria-hidden="true" />{busy ? "处理中…" : "发送回复"}</Button>
          <Button type="button" variant="secondary" disabled={processing} data-tour-target="simulator-finish" onClick={() => void submit({ kind: "finish" })}>结束并复盘</Button>
        </div>
      </form>}
    </section>

    {!done && <aside className="panel" aria-label="操作与待核项">
      <div className="panel-heading"><h2><ClipboardList size={18} aria-hidden="true" /> 操作与待核项</h2></div>
      <div className={styles.operations} data-tour-target="simulator-operations">
        <Button variant="secondary" size="sm" onClick={() => window.dispatchEvent(new CustomEvent(dockyOpenEvent))}>
          <BookOpen size={15} aria-hidden="true" />打开 Docky · 看本关提示与参考邮件
        </Button>
        {help}
        {actions.length === 0 && <label>
          <span>演练方式</span>
          <select value={exercise} onChange={(event) => updateRehearsal({ exercise: event.target.value === "approval" ? "approval" : "guide" })} disabled={processing}>
            <option value="guide">标准指导价</option><option value="approval">首单审批回放</option>
          </select>
        </label>}
        {session?.state.known_fields.cargo_ready_date && <p className={styles.readyDate}>确认货好日 <strong>{session.state.known_fields.cargo_ready_date.value}</strong></p>}
        {session?.state.missing_fields.length ? <div className={styles.pendingFields}><strong>待核字段</strong><div className={styles.actions}>
          {session.state.missing_fields.map((field) => <Badge key={field} tone="warning">{missingNames[field] ?? field}</Badge>)}
        </div></div> : null}
        {session?.warnings.map((warning) => <p className="muted" key={warning.code}>{warning.message}</p>)}
        {session?.operations.length ? <div className={styles.actions}>
          {session.operations.map((event) => <Button variant={hint.recommendedOperation === event ? "primary" : "secondary"} size="sm" key={event}
            aria-describedby={hint.recommendedOperation === event ? "recommended-operation" : undefined} disabled={processing || atLimit}
            onClick={() => void submit({ kind: "operation", event })}>{operationNames[event]}</Button>)}
          {hint.recommendedOperationLabel && <p id="recommended-operation" className="muted">建议先完成「{hint.recommendedOperationLabel}」。</p>}
        </div> : null}
      </div>
    </aside>}

    {review && <section className={`panel ${styles.fullWidth}`} aria-label="本轮复盘">
      <div className="panel-heading"><h2><BookOpen size={18} aria-hidden="true" /> 本轮复盘</h2></div>
      <div className={styles.reviewBody}>
        <div className={styles.scoreSummary} data-tour-target="simulator-composer">
          {review.answered ? <div className={styles.ring} style={{ "--score": `${review.total}%` } as CSSProperties}
            role="meter" aria-label="本轮总分" aria-valuemin={0} aria-valuemax={100} aria-valuenow={review.total}>
            <span><b>{review.total}</b> / 100</span>
          </div> : <Badge tone="neutral">未作答</Badge>}
          <div><strong>{review.outcome}</strong><div className={styles.actions}>
            <Badge tone={review.blocks.length ? "warning" : "neutral"}>拦截尝试 {review.blocks.length}</Badge>
            <Badge tone={review.sentViolations ? "warning" : "neutral"}>已发送违规 {review.sentViolations}</Badge>
          </div></div>
        </div>
        <section className={styles.coach} aria-label="AI 带教点评">
          <div className={styles.actions} data-tour-target="simulator-review">
            <MascotBadge pose={review.total >= 80 ? "cheer" : "scan"} size="md" />
            <h3>AI 带教点评</h3>
          </div>
          {!coaching && <div className={styles.actions}>
            <Button variant="secondary" size="sm" disabled={processing || !(review.sentences.length || review.blocks.length)}
              onClick={() => void requestCoach("review")}><Sparkles size={15} aria-hidden="true" />
              {coachMode === "review" ? "生成点评中…" : "生成 AI 带教点评"}
            </Button>
          </div>}
          {coachError && <p className="muted" role="status">{coachError}</p>}
          {coaching && <>
            <div className={styles.coachLists}>
              <div><h4>优缺点总结</h4><ol>{coaching.highlights.map((text, index) => <li key={index}>{text}</li>)}</ol></div>
              <div><h4>查漏补缺清单</h4><ul>{coaching.checklist.map((text, index) => <li key={index}>{text}</li>)}</ul></div>
            </div>
            {coaching.examples.length > 0 && <div><h4>学员原话与改写对照</h4>
              {coaching.examples.map(({ ref, label, original, rewrite, rewriteZh }) => <article key={ref} className={styles.reviewLine}>
                <blockquote>{label} · {original}</blockquote><p lang="en">{rewrite}</p>
                {rewriteZh && <p lang="zh-CN">中文对照 · {rewriteZh}</p>}
              </article>)}
            </div>}
          </>}
        </section>
        <div className={styles.scores}>
          {review.dimensions.map(({ key, name, items }) => {
            const score = review.scores[key as keyof typeof review.scores];
            return <details key={key}>
              <summary><strong>{name}</strong><span>{score} / 25</span>
                <progress max={25} value={score} aria-label={name} />
              </summary>
              <ol>{items.map((item) => <li key={item.label}><strong>{item.label} · {item.points} 分</strong>
                <p>{item.turn && `记录 ${item.turn} · `}{item.evidence}</p></li>)}</ol>
            </details>;
          })}
        </div>
        {review.blocks.length > 0 && <section>
          <h3 data-tour-target="simulator-rewrite">发送前拦截</h3>
          {review.blocks.map((block, index) => <article className={styles.reviewLine} key={index}>
            <blockquote>{block.attempt_text}</blockquote><p>{block.message}</p>
            <p lang="en">{block.rewrite}</p>{knowledgeLink(block.card)}
          </article>)}
        </section>}
        <section>
          <h3>逐句反馈</h3>
          {review.sentences.length === 0 && <p className="muted">可从澄清货好日和装箱信息开始下一轮。</p>}
          {review.sentences.map((sentence, index) => <article className={styles.reviewLine} key={index}>
            <blockquote>{sentence.number} · {sentence.line}</blockquote><p>{sentence.note}</p>
            {"rewrite" in sentence && <p lang="en">{sentence.rewrite}</p>}
            {sentence.card && knowledgeLink(sentence.card)}
          </article>)}
        </section>
        {session.warnings.length > 0 && <details><summary>本轮出现过的核验提醒</summary>
          <ul>{session.warnings.map(({ code, message }) => <li key={code}>{message}</li>)}</ul>
        </details>}
        <section><h3>关联知识卡</h3><div className={styles.actions}>{review.cardIds.map(knowledgeLink)}</div></section>
        {help}
        <section>
          <h3>保存本轮经验</h3>
          {coaching && !cardExample && <Button size="sm" variant="secondary" onClick={fillReviewCard}>
            <FilePenLine size={15} aria-hidden="true" />用点评填写经验卡
          </Button>}
          <ReviewCardForm key={cardExample?.id ?? "manual"} tags={reviewTags} example={cardExample} />
        </section>
        <Button variant="secondary" disabled={processing} onClick={() => {
          currentRehearsal.request?.controller.abort();
          updateRehearsal({ ...emptyRehearsal, exercise, request: undefined, cardExample: undefined });
          setFillNotice("");
        }}>再练一轮</Button>
      </div>
    </section>}
  </div>;
}
