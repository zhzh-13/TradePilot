"use client";

import Link from "next/link";
import { ArrowLeft, BookMarked, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { chargeableWeightSnippet, insertChineseSnippet, insertEnglishSnippet, type ReplyDraft } from "@/lib/desk-draft";
import { reportMode, type RunMode } from "@/lib/run-mode";
import { topicTitle } from "@/lib/knowledge-index";
import { jfkExperienceReply, type JfkExperience } from "@/lib/jfk-experiences";
import { cards, zhihuCache, type ZhihuAnchor } from "@/lib/seed-data";
import type { InquiryAnalysis, ZhihuRef } from "@/shared/schema";
import { Badge, Button } from "./ui";
import { MascotBadge } from "./mascot-badge";
import styles from "./zhihu-results.module.css";

function Summary({ text }: { text: string }) {
  const id = useId();
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const element = paragraph.current;
    if (!element || expanded) return;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);

  return <div>
    <p id={id} ref={paragraph} className={styles.summary} data-expanded={expanded}>{text}</p>
    {(overflows || expanded) && <button type="button" className={styles.toggle} aria-controls={id}
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "收起摘要" : "展开摘要"}<ChevronDown size={14} aria-hidden="true" />
    </button>}
  </div>;
}

export function resolveZhihuSnippetZh(anchor: ZhihuAnchor, snippetZh?: string) {
  return snippetZh?.trim() || zhihuCache.find((entry) => entry.anchor_id === anchor.id)?.adoptable_snippet_zh
    || `请核对${anchor.aliases[0]}相关要求，并确认适用条件。`;
}

export function ZhihuResults({ anchor, analysis, onAdopt, canAdopt, draft, onMerge, canMerge, onBack, offline = false, article, selectedReference, onViewInTopics }: {
  anchor: ZhihuAnchor;
  analysis?: InquiryAnalysis;
  onAdopt: (snippetEn: string, snippetZh?: string) => string;
  canAdopt: boolean;
  draft: ReplyDraft | null;
  onMerge?: (ref: ZhihuRef, signal: AbortSignal) => Promise<string>;
  canMerge?: boolean;
  onBack?: () => void;
  offline?: boolean;
  article?: JfkExperience;
  selectedReference?: ZhihuRef;
  onViewInTopics?: (ref: ZhihuRef) => void;
}) {
  const [refs, setRefs] = useState<ZhihuRef[] | null>(selectedReference ? [selectedReference] : null);
  const [page, setPage] = useState(0);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState("");
  const [writeFailed, setWriteFailed] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [merge, setMerge] = useState<{ message: string; pending?: boolean; tip?: boolean }>();
  const mergeRequest = useRef<AbortController>(null);
  useEffect(() => () => mergeRequest.current?.abort(), []);
  useEffect(() => {
    if (article) return;
    const selectFirst = (items: ZhihuRef[]) => {
      setRefs(selectedReference ? [selectedReference, ...items.filter(ref =>
        ref.url !== selectedReference.url || ref.author !== selectedReference.author)] : items);
    };
    if (offline) {
      const entry = zhihuCache.find(item => item.anchor_id === anchor.id);
      selectFirst(entry ? [{ anchor: anchor.id, author: "TradePilot 知识库", source_type: "local_playbook",
        summary: entry.senior_summary, url: "https://www.zhihu.com/search?type=content&q=" + encodeURIComponent(anchor.query),
        adoptable_snippet: entry.adoptable_snippet, adoptable_snippet_zh: entry.adoptable_snippet_zh, pitfall_tip: entry.pitfall_tip,
      }] : []);
      return;
    }
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/zhihu", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ anchor: anchor.id }), signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const data: { mode: RunMode; refs: ZhihuRef[] } = await response.json();
        if (controller.signal.aborted) return;
        reportMode("zhihu", data.mode);
        selectFirst(data.refs.filter(ref => ref.anchor === anchor.id && ref.author?.trim() && ref.summary?.trim()
          && ref.url?.trim() && (ref.source_type === "zhihu" || ref.source_type === "local_playbook")));
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [anchor.id, anchor.query, offline, retry, article, selectedReference]);

  async function mergeReference(ref: ZhihuRef) {
    if (!onMerge || mergeRequest.current) return;
    const controller = new AbortController();
    mergeRequest.current = controller;
    setMerge({ pending: true, message: "正在结合本票融稿…" });
    try {
      const tip = await onMerge(ref, controller.signal);
      if (!controller.signal.aborted) setMerge({ message: tip, tip: true });
    } catch (error) {
      if (!controller.signal.aborted) setMerge({ message: error instanceof TypeError
        ? "AI 融稿请求失败，原草稿已保留。" : error instanceof Error ? error.message : "AI 融稿失败，原草稿已保留。" });
    } finally {
      if (mergeRequest.current === controller) mergeRequest.current = null;
    }
  }

  const ref: ZhihuRef | undefined = article ? {
    anchor: anchor.id, author: article.author, source_type: "local_playbook", url: article.url,
    summary: article.summary, adoptable_snippet: article.en, adoptable_snippet_zh: article.zh, pitfall_tip: article.note,
  } : refs?.[page];
  const online = ref?.source_type === "zhihu";
  const weight = !article && anchor.id === "air_chargeable_weight" && (analysis || onBack) ? chargeableWeightSnippet(analysis) : null;
  const curated = article ? jfkExperienceReply(article) : undefined;
  const snippetEn = curated?.en ?? weight?.en ?? ref?.adoptable_snippet ?? "";
  const snippetZh = curated?.zh ?? weight?.zh ?? resolveZhihuSnippetZh(anchor, ref?.adoptable_snippet_zh);
  const adopted = ref && draft
    && insertEnglishSnippet(draft.en, snippetEn) === draft.en
    && insertChineseSnippet(draft.zh, snippetZh) === draft.zh;
  const copyOnly = weight && !adopted && (!canAdopt || !draft?.en.trim() || !draft.zh.trim() || writeFailed);
  const card = onBack && cards.find(item => item.id === anchor.card_id);

  async function copyWeightSnippet() {
    if (!weight) return;
    try {
      await navigator.clipboard.writeText(weight.en + "\n\n" + weight.zh);
      setCopyStatus("已复制双语话术。");
    } catch {
      setCopyStatus("无法使用剪贴板，请选中上方话术手动复制。");
    }
  }

  function turn(next: number) {
    setPage(next);
    setNotice("");
    setCopyStatus("");
    setWriteFailed(false);
    setMerge(undefined);
  }

  return <div className={styles.results} data-weight={!!weight}>
    <div className={styles.actions}>
      {onBack && <button className="inline-action" onClick={onBack}><ArrowLeft size={15} />话题索引</button>}
      {refs && refs.length > 0 && <div className={styles.pager}>
        <Button size="sm" variant="secondary" aria-label="上一条经验" disabled={!page || merge?.pending}
          onClick={() => turn(page - 1)}><ChevronLeft size={15} /></Button>
        <output>{page + 1} / {refs.length}</output>
        <Button size="sm" variant="secondary" aria-label="下一条经验" disabled={page + 1 === refs.length || merge?.pending}
          onClick={() => turn(page + 1)}><ChevronRight size={15} /></Button>
      </div>}
    </div>
    {!article && !refs && !error && <p className="muted" role="status">正在检索知乎经验…</p>}
    {error && <div><p className="error-text" role="alert">检索未完成。</p>
      <Button size="sm" variant="secondary" onClick={() => { setError(false); setRetry(retry + 1); }}>重试</Button></div>}
    {refs?.length === 0 && <p className="muted">暂无相关经验。</p>}
    {ref && <>
      <article className={styles.reference} key={page}>
        <h3>{article?.title ?? (weight ? anchor.aliases[0] : topicTitle(anchor))}</h3>
        {onViewInTopics && <Button size="sm" onClick={() => onViewInTopics(ref)}>
          在「前辈怎么说」查看此帖 <ChevronRight size={15} aria-hidden="true" />
        </Button>}
        <div className={styles.actions}>
          <Badge tone={online ? "info" : "neutral"}>{online ? "知乎原帖摘要" : "离线预整理"}{weight && " · 行业经验"}</Badge>
          <span className="muted">{ref.author}</span>
          <a className="inline-action" href={ref.url} target="_blank" rel="noreferrer">
            {online || article ? "查看原帖" : "知乎相关原帖搜索"} <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
        <div>
          {article && <h4 className={styles.sectionLabel}>帖子摘要 · {article.topic}</h4>}
          <Summary text={ref.summary} />
        </div>
        {article && <div>
          <h4 className={styles.sectionLabel}>本票应用</h4>
          <p>{article.application}</p>
        </div>}
        {ref.pitfall_tip && <p className={styles.pitfall}><strong>避坑提示</strong> {ref.pitfall_tip}</p>}
        <div className={styles.snippet}>
          <h4>{weight ? "本票话术预览 · TradePilot 知识库整理" : "可采纳话术"}</h4>
          <blockquote lang="en">{snippetEn}</blockquote>
          <p lang="zh-CN" className={styles.translation}>{snippetZh}</p>
          {article?.id === "reply" && <details className={styles.attribution}>
            <summary>能当天跟进时可补充</summary>
            <p lang="zh-CN">今天会先向您反馈进展。</p>
            <p lang="en">We’ll update you today.</p>
          </details>}
        </div>
        {online && !weight && <p className={styles.attribution}>避坑提示与可采纳话术由 TradePilot 知识库整理。</p>}
        {card && <Link className="inline-action" href={`/hub?card=${card.id}`}><BookMarked size={15} />{card.title} · 查看知识卡</Link>}
      </article>
      <div className={styles.footer}>
        {merge && <p role="status" className={merge.tip ? styles.pitfall : "muted"}>
          {merge.tip && <><MascotBadge pose="scan" /> <strong>已写入双语草稿 · 本票避坑条件 </strong></>}{merge.message}
        </p>}
        {weight && adopted && <p className={styles.added} role="status">已加入当前双语草稿</p>}
        {!weight && notice && <p className="muted" role="status">{notice}</p>}
        {!weight && !canAdopt && <p className="muted">在工作台解析询盘后即可采纳。</p>}
        {copyOnly ? <>
          <p className="muted" role="status">未写入当前双语草稿。{copyStatus}</p>
          <Button variant="secondary" onClick={copyWeightSnippet}>复制双语话术</Button>
        </> : <div className={styles.actions}>
          <Button disabled={!canAdopt || !!adopted || merge?.pending} onClick={() => {
            setMerge(undefined);
            try {
              setNotice(onAdopt(snippetEn, snippetZh));
            } catch {
              setWriteFailed(true);
              setNotice("未写入当前双语草稿。");
            }
          }}>{adopted ? "已采纳" : weight || article ? "采纳到当前双语草稿" : "一键采纳话术"}</Button>
          {onMerge && <Button variant="secondary" disabled={!canMerge || merge?.pending}
            onClick={() => { setNotice(""); void mergeReference(ref); }}><Sparkles size={14} />AI 结合本票融稿</Button>}
        </div>}
      </div>
    </>}
  </div>;
}
