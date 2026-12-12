"use client";

import { ChevronDown, ExternalLink, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { insertChineseSnippet, insertEnglishSnippet, type ReplyDraft } from "@/lib/desk-draft";
import { reportMode, type RunMode } from "@/lib/run-mode";
import { zhihuCache, type ZhihuAnchor } from "@/lib/seed-data";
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

export function ZhihuResults({ anchor, onAdopt, canAdopt, draft, onMerge, canMerge }: {
  anchor: ZhihuAnchor;
  onAdopt: (snippetEn: string, snippetZh?: string) => string;
  canAdopt: boolean;
  draft: ReplyDraft | null;
  onMerge?: (ref: ZhihuRef, signal: AbortSignal) => Promise<string>;
  canMerge?: boolean;
}) {
  const [refs, setRefs] = useState<ZhihuRef[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState("");
  const [merge, setMerge] = useState<{ url: string; message: string; pending?: boolean; tip?: boolean }>();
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
    setMerge({ url: ref.url, pending: true, message: "正在结合本票融稿…" });
    try {
      const tip = await onMerge(ref, controller.signal);
      if (!controller.signal.aborted) setMerge({ url: ref.url, message: tip, tip: true });
    } catch (error) {
      if (!controller.signal.aborted) setMerge({ url: ref.url, message: error instanceof TypeError
        ? "AI 融稿请求失败，原草稿已保留。" : error instanceof Error ? error.message : "AI 融稿失败，原草稿已保留。" });
    } finally {
      if (mergeRequest.current === controller) mergeRequest.current = null;
    }
  }

  return <div className={styles.results}>
    <h3>{anchor.aliases[0]}</h3>
    {!refs && !error && <p className="muted" role="status">正在检索知乎经验…</p>}
    {error && <div><p className="error-text" role="alert">检索未完成。</p>
      <Button size="sm" variant="secondary" onClick={() => { setError(false); setRetry(retry + 1); }}>重试</Button></div>}
    {refs?.map((ref) => {
      const online = ref.source_type === "zhihu";
      const snippetZh = resolveZhihuSnippetZh(anchor, ref.adoptable_snippet_zh);
      const adopted = draft
        && insertEnglishSnippet(draft.en, ref.adoptable_snippet) === draft.en
        && insertChineseSnippet(draft.zh, snippetZh) === draft.zh;
      return <article className={styles.reference} key={ref.url}>
        <div className={styles.actions}><strong>{ref.author}</strong><Badge tone={online ? "info" : "neutral"}>{online ? "知乎原帖摘要" : "本地精选 · 离线回退"}</Badge></div>
        <Summary text={ref.summary} />
        {ref.pitfall_tip && <p className={styles.pitfall}><strong>避坑提示</strong> {ref.pitfall_tip}</p>}
        <div className={styles.snippet}>
          <h4>可采纳话术</h4>
          <blockquote lang="en">{ref.adoptable_snippet}</blockquote>
          <p lang="zh-CN" className={styles.translation}>{snippetZh}</p>
        </div>
        {online && <p className={styles.attribution}>避坑提示与可采纳话术由 TradePilot 知识库整理。</p>}
        <div className={styles.actions}>
          <Button size="sm" variant="secondary" disabled={!canAdopt || !!adopted}
            onClick={() => setNotice(onAdopt(ref.adoptable_snippet, ref.adoptable_snippet_zh))}>
            {adopted ? "已采纳" : "一键采纳话术"}
          </Button>
          {onMerge && <Button size="sm" variant="secondary" disabled={!canMerge || merge?.pending}
            onClick={() => void mergeReference(ref)}><Sparkles size={14} />AI 结合本票融稿</Button>}
          <a className="inline-action" href={ref.url} target="_blank" rel="noreferrer">
            {online ? "查看原帖" : "打开知乎搜索"} <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
        {merge?.url === ref.url && <p role="status" className={merge.tip ? styles.pitfall : "muted"}>
          {merge.tip && <><MascotBadge pose="scan" /> <strong>已写入双语草稿 · 本票避坑条件 </strong></>}{merge.message}
        </p>}
        {!canAdopt && <p className="muted">在工作台解析询盘后即可采纳。</p>}
      </article>;
    })}
    {notice && <p className="muted" role="status">{notice}</p>}
  </div>;
}
