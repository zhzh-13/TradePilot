"use client";

import Link from "next/link";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { ChevronLeft, ChevronRight, ListTree, Layers, RotateCcw } from "lucide-react";
import type { ZhihuAnchor } from "@/lib/seed-data";
import { CardExperience, CardSources, KnowledgeLibrary } from "./knowledge-library";
import { Badge, Button } from "@/components/ui";
import type { KnowledgeCard } from "@/shared/schema";
import { animateLayout, readGallery, ringPose } from "./gallery-motion";
import shared from "../workspace-modules.module.css";
import css from "./hub.module.css";

const wrap = (n: number, length: number) => length ? (n % length + length) % length : 0;
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function KnowledgeGallery({ tools, cards, initialCard, anchors }: {
  tools: HTMLDivElement | null; cards: KnowledgeCard[]; initialCard?: string; anchors: ZhihuAnchor[];
}) {
  const [layout, setLayout] = useState<"category" | "grid" | "ring">("category");
  const classified = layout === "category";
  const ring = layout === "ring";
  const [experience, setExperience] = useState<ZhihuAnchor>();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(initialCard);
  const [position, setPosition] = useState(0);
  const [width, setWidth] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const motion = useRef<Animation[]>([]);
  const drag = useRef<{ id: number; x: number; y: number; start: number; last: number; time: number; speed: number; moved: boolean } | null>(null);
  const suppressClick = useRef(0);
  const linked = useRef(false);
  const linkedTile = useRef<HTMLElement>(null);
  const term = search.trim().toLowerCase();
  const shown = cards.filter(c => [c.title, c.summary, c.content, ...c.tags].join(" ").toLowerCase().includes(term));
  const linkedIndex = initialCard ? shown.findIndex(c => c.id === initialCard) : -1;
  const count = shown.length;
  const front = wrap(Math.round(position), count);
  const current = shown[front];

  function stopLayout() {
    motion.current.forEach(a => a.cancel());
    motion.current = [];
  }
  useLayoutEffect(() => {
    if (initialCard || location.hash === "#categories") return;
    try {
      const saved = sessionStorage.getItem("tp.knowledge.layout");
      if (saved === "grid" || saved === "ring") setLayout(saved);
    } catch {}
  }, [initialCard]);
  useLayoutEffect(() => {
    if (classified) return;
    const el = stage.current!;
    let previous = el.clientWidth;
    setWidth(previous);
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === previous) return;
      previous = el.clientWidth;
      stopLayout();
      setWidth(previous);
    });
    observer.observe(el);
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => { cancelAnimationFrame(frame.current); stopLayout(); };
    const snap = () => { stop(); setPosition(Math.round); };
    preference.addEventListener("change", snap);
    return () => { stop(); observer.disconnect(); preference.removeEventListener("change", snap); };
  }, [classified]);
  useLayoutEffect(() => {
    if (classified || linkedIndex < 0 || linked.current) return;
    setPosition(linkedIndex);
    setOpen(initialCard);
    const frame = requestAnimationFrame(() => {
      const tile = linkedTile.current;
      if (!tile) return;
      linked.current = true;
      tile.scrollIntoView({ block: "center", behavior: reduced() ? "instant" : "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [classified, initialCard, linkedIndex]);

  function switchLayout(next: typeof layout) {
    if (next === layout) return;
    try { sessionStorage.setItem("tp.knowledge.layout", next); } catch {}
    setExperience(undefined);
    const el = stage.current;
    if (!el || next === "category") {
      setLayout(next);
      return;
    }
    const before = !reduced() && count ? readGallery(el) : null;
    cancelAnimationFrame(frame.current);
    drag.current = null;
    stopLayout();
    flushSync(() => { setLayout(next); setPosition(front); });
    if (before) motion.current = animateLayout(el, before);
  }
  function settle(target: number) {
    cancelAnimationFrame(frame.current);
    stopLayout();
    setOpen(undefined);
    if (reduced() || position === target) { setPosition(target); return; }
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 245);
      setPosition(target - (target - position) * (1 - t) ** 3);
      if (t < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x;
    if (!d.moved) {
      if (Math.max(Math.abs(dx), Math.abs(e.clientY - d.y)) < 6) return;
      if (Math.abs(e.clientY - d.y) > Math.abs(dx)) { drag.current = null; return; }
      e.currentTarget.setPointerCapture(e.pointerId);
      d.moved = true;
      setOpen(undefined);
    }
    const stride = Math.max(72, Math.min(width * .35, 174));
    d.speed = (e.clientX - d.last) / Math.max(8, e.timeStamp - d.time) / stride;
    d.last = e.clientX; d.time = e.timeStamp;
    setPosition(d.start - dx / stride);
  }
  function release(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) return;
    suppressClick.current = performance.now() + 350;
    const coast = !reduced() && e.type === "pointerup" && e.timeStamp - d.time < 100 ? Math.max(-2, Math.min(2, d.speed * 145)) : 0;
    settle(Math.round(position - coast));
  }

  function body(card: KnowledgeCard) {
    return <>
      <details className={shared.cardDetails} open={open === card.id}>
        <summary onClick={e => { e.preventDefault(); setOpen(open === card.id ? undefined : card.id); }}>业务要点</summary>
        <p>{card.content}</p>
        {card.review_details?.english && <blockquote lang="en">{card.review_details.english}</blockquote>}
        {!!card.review_details?.topics.length && <p className="muted">{card.review_details.topics.join(" · ")}</p>}
      </details>
      <div className={shared.knowledgeLinks}>
        {(!card.tags.includes("出海合规") || anchors.some(anchor => anchor.card_id === card.id)) && <Button size="sm" variant="secondary" onClick={() => {
          setOpen(card.id);
          setExperience(anchors.find(anchor => anchor.card_id === card.id)
            ?? anchors.find(anchor => anchor.id === (card.tags.includes("海运") || card.tags.includes("ocean") ? "ocean-cutoff-vgm-si-cy" : "terminals")));
          requestAnimationFrame(() => document.getElementById("card-experience")?.scrollIntoView({ block: "nearest" }));
        }}>看前辈经验</Button>}
        <CardSources card={card} />
      </div>
    </>;
  }
  function select(i: number) {
    if (ring && performance.now() < suppressClick.current) return;
    if (ring && i !== front) {
      const delta = wrap(i - position, count);
      settle(position + (delta > count / 2 ? delta - count : delta));
      return;
    }
    const id = shown[i].id;
    setPosition(i);
    setOpen(open === id ? undefined : id);
    if (ring && open !== id) requestAnimationFrame(() => detail.current?.scrollIntoView({ block: "nearest" }));
  }

  return <>
    {tools && createPortal(<>
        <div role="group" aria-label="知识卡陈列方式" className={css.segment}>
          <button data-tour-target="hub-card-category" aria-pressed={classified} onClick={() => switchLayout("category")}><ListTree size={15} />分类</button>
          <button data-tour-target="hub-card-layout" aria-pressed={!classified && !ring} onClick={() => switchLayout("grid")}><Layers size={15} />平铺</button>
          <button aria-pressed={!classified && ring} onClick={() => switchLayout("ring")}><RotateCcw size={15} />环形</button>
        </div>
        <input type="search" aria-label="搜索知识卡" data-tour-target="hub-card-search" placeholder="搜索标题、标签或正文" value={search} onChange={e => {
          stopLayout(); cancelAnimationFrame(frame.current); setExperience(undefined); setSearch(e.target.value); setPosition(0); setOpen(undefined);
        }} />
    </>, tools)}
    {classified ? <KnowledgeLibrary key={term} cards={shown} anchors={anchors} initialCard={term ? undefined : initialCard} searching={!!term} /> : <>
    <section className={css.gallery} aria-label="知识卡">
      <div ref={stage} className={css.stage} data-layout={ring && count ? "ring" : "grid"}
        tabIndex={ring && count ? 0 : undefined} aria-label={ring ? "环形知识卡" : undefined}
        onKeyDown={e => {
          if (!ring || !count) return;
          const target = { ArrowLeft: Math.round(position) - 1, ArrowRight: Math.round(position) + 1, Home: 0, End: count - 1 }[e.key];
          if (target !== undefined) { e.preventDefault(); stage.current?.focus({ preventScroll: true }); settle(target); }
        }}
        onPointerDown={e => {
          if (!ring || count < 2 || !e.isPrimary || e.button !== 0) return;
          stopLayout(); cancelAnimationFrame(frame.current);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: position, last: e.clientX, time: e.timeStamp, speed: 0, moved: false };
        }}
        onPointerMove={move} onPointerUp={release} onPointerCancel={release}
        onPointerLeave={() => { if (!drag.current?.moved) drag.current = null; }}
        style={ring && count ? { height: width < 600 ? 318 : 400 } : undefined}>
        {shown.map((card, i) => <article key={card.id} ref={card.id === initialCard ? linkedTile : undefined}
          data-card={card.id} data-front={ring && i === front || undefined}
          className={css.tile} style={ring ? ringPose(i, position, count, width) : undefined} aria-hidden={ring && i !== front || undefined}
          onClick={ring ? () => select(i) : undefined}>
          <small className={css.topic}>{card.tags[0]}</small>
          <h2><button type="button" aria-expanded={open === card.id} tabIndex={ring && i !== front ? -1 : 0} onClick={ring ? undefined : () => select(i)}>{card.title}</button></h2>
          {card.source_type === "user_review" && <Badge tone="accent">来自你的复盘经验</Badge>}
          <p>{card.summary}</p>
          {!ring && open === card.id && body(card)}
        </article>)}
      </div>
      {!count && <p className="muted">没有匹配的知识卡。</p>}
      {ring && count > 0 && <div className={css.pager}>
        <button aria-label="上一张知识卡" disabled={count < 2} onClick={() => settle(Math.round(position) - 1)}><ChevronLeft /></button>
        <output>{String(front + 1).padStart(2, "0")} / {String(count).padStart(2, "0")}</output>
        <button aria-label="下一张知识卡" disabled={count < 2} onClick={() => settle(Math.round(position) + 1)}><ChevronRight /></button>
      </div>}
      {ring && current && open === current.id && <div ref={detail} className={css.detail}><h2>{current.title}</h2>{body(current)}</div>}
    </section>
    {experience && <section className="panel" id="card-experience" data-tour-target="hub-knowledge">
      <div className="panel-heading"><h2>前辈怎么说</h2><Link className="inline-action" href="/desk">返回工作台</Link></div>
      <div className="section-body"><CardExperience anchor={experience} /></div>
    </section>}
    </>}
  </>;
}
