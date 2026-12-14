"use client";

import Link from "next/link";
import { ArrowLeft, BookMarked, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { insertChineseSnippet, insertEnglishSnippet, type ReplyDraft } from "@/lib/desk-draft";
import { reportMode, type RunMode } from "@/lib/run-mode";
import { topicTitle } from "@/lib/knowledge-index";
import { cards, zhihuCache, type ZhihuAnchor } from "@/lib/seed-data";
import type { ZhihuRef } from "@/shared/schema";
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

export function ZhihuResults({ anchor, onAdopt, canAdopt, draft, onMerge, canMerge, onBack }: {
  anchor: ZhihuAnchor;
  onAdopt: (snippetEn: string, snippetZh?: string) => string;
  canAdopt: boolean;
  draft: ReplyDraft | null;
  onMerge?: (ref: ZhihuRef, signal: AbortSignal) => Promise<string>;
  canMerge?: boolean;
  onBack?: () => void;
}) {
  const [refs, setRefs] = useState<ZhihuRef[] | null>(null);
  const [page, setPage] = useState(0);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState("");
  const [merge, setMerge] = useState<{ message: string; pending?: boolean; tip?: boolean }>();
  const mergeRequest = useRef<AbortController>(null);
  useEffect(() => () => mergeRequest.current?.abort(), []);
  useEffect(() => {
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
        setRefs(data.refs);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [anchor.id, retry]);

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

  const ref = refs?.[page];
  const online = ref?.source_type === "zhihu";
  const snippetZh = resolveZhihuSnippetZh(anchor, ref?.adoptable_snippet_zh);
  const adopted = ref && draft
    && insertEnglishSnippet(draft.en, ref.adoptable_snippet) === draft.en
    && insertChineseSnippet(draft.zh, snippetZh) === draft.zh;
  const card = onBack && cards.find(item => item.id === anchor.card_id);

  function turn(next: number) {
    setPage(next);
    setNotice("");
    setMerge(undefined);
  }

  return <div className={styles.results}>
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
    {!refs && !error && <p className="muted" role="status">正在检索知乎经验…</p>}
    {error && <div><p className="error-text" role="alert">检索未完成。</p>
      <Button size="sm" variant="secondary" onClick={() => { setError(false); setRetry(retry + 1); }}>重试</Button></div>}
    {refs?.length === 0 && <p className="muted">暂无相关经验。</p>}
    {ref && <>
      <article className={styles.reference} key={page}>
        <h3>{topicTitle(anchor)}</h3>
        <div className={styles.actions}>
          <Badge tone={online ? "info" : "neutral"}>{online ? "知乎原帖摘要" : "本地精选 · 离线回退"}</Badge>
          <span className="muted">{ref.author}</span>
          <a className="inline-action" href={ref.url} target="_blank" rel="noreferrer">
            {online ? "查看原帖" : "打开知乎搜索"} <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
        <Summary text={ref.summary} />
        {ref.pitfall_tip && <p className={styles.pitfall}><strong>避坑提示</strong> {ref.pitfall_tip}</p>}
        <div className={styles.snippet}>
          <h4>可采纳话术</h4>
          <blockquote lang="en">{ref.adoptable_snippet}</blockquote>
          <p lang="zh-CN" className={styles.translation}>{snippetZh}</p>
        </div>
        {online && <p className={styles.attribution}>避坑提示与可采纳话术由 TradePilot 知识库整理。</p>}
        {card && <Link className="inline-action" href={`/hub?card=${card.id}`}><BookMarked size={15} />{card.title} · 查看知识卡</Link>}
      </article>
      <div className={styles.footer}>
        {merge && <p role="status" className={merge.tip ? styles.pitfall : "muted"}>
          {merge.tip && <><MascotBadge pose="scan" /> <strong>已写入双语草稿 · 本票避坑条件 </strong></>}{merge.message}
        </p>}
        {notice && <p className="muted" role="status">{notice}</p>}
        {!canAdopt && <p className="muted">在工作台解析询盘后即可采纳。</p>}
        <div className={styles.actions}>
          <Button disabled={!canAdopt || !!adopted || merge?.pending} onClick={() => {
            setMerge(undefined);
            setNotice(onAdopt(ref.adoptable_snippet, ref.adoptable_snippet_zh));
          }}>{adopted ? "已采纳" : "一键采纳话术"}</Button>
          {onMerge && <Button variant="secondary" disabled={!canMerge || merge?.pending}
            onClick={() => { setNotice(""); void mergeReference(ref); }}><Sparkles size={14} />AI 结合本票融稿</Button>}
        </div>
      </div>
    </>}
  </div>;
}
