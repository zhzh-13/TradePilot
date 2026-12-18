"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import { ArrowRight, Copy, FilePenLine, GripHorizontal, Lightbulb, Minus, Send, X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Button } from "@/components/ui";
import { getUserAiHeaders } from "@/lib/client-ai";
import { redactDockyText, type DockyRoute } from "@/lib/docky-privacy";
import { useLocalAssets } from "@/lib/local-store";
import {
  computeTourDockOffset, dockyOpenEvent, dockyTourEvent, fitDockOffset, readDockyContext, readSimulatorDocky,
  simulatorCaseEvent, simulatorDockyKey, simulatorFillEvent, type DockyTourStep, type DockyTourUpdate, type SimulatorDockyUpdate,
} from "./docky-context";
import styles from "./docky-pet.module.css";

const DockyModel = dynamic(() => import("./docky-model"), {
  ssr: false,
  loading: () => <Image src="/assets/mascot/docky-3d.png" alt="" fill sizes="140px" unoptimized />,
});
const routes: Record<string, DockyRoute | undefined> = {
  "/": "home", "/desk": "desk", "/simulator": "simulator", "/simulator/cases": "simulator", "/hub": "hub", "/timeline": "timeline",
};
const scenes = {
  home: ["首页", "30 秒了解贸航怎么用"],
  desk: ["询盘工作台", "标出这票最急 3 个缺口", "白话解释当前风险预警", "写一句温和催客补资料短句"],
  simulator: ["出海实战沙盘", "客户压价/催保舱怎么回不踩红线？", "给我 6 阶段必查防踩坑口诀"],
  hub: ["资源库", "快船 vs 空运怎么按急缓推荐？", "把专业条款翻成客户口语"],
  timeline: ["履约时间线", "排查下阶段最易漏截点（SI/VGM/ISF）", "生成进度更新安抚短讯"],
};
const tips = [
  "ISF 10+2 通常要在美线海运货物装船前至少 24 小时完成申报。",
  "普通空运按 1 m³ 约 167 kg 换算体积重，再与毛重比较取较大值，具体系数以承运人规则为准。",
  "LCL 是拼箱，FCL 是整柜。拼箱还要核对集货仓截点。",
];
type Mood = "wave" | "scan" | "alert" | "cheer";
type Turn = { question: string; reply: string; copyText?: string | null };
type Result = { ok: true; mood: Mood; reply: string; copyText: string | null } | { ok: false; error: string };
type Point = { x: number; y: number };
const origin: Point = { x: 0, y: 0 };
const positionKey = "tradepilot.docky.position";
const greetingKey = "tradepilot.docky.greeted";
const collapsedKey = "tradepilot.docky.collapsed";
const mobileQuery = "(max-width: 640px)";

export function DockyPet({ has3dModel }: { has3dModel: boolean }) {
  const pathname = usePathname();
  const route = routes[pathname];
  const inSimulator = pathname === "/simulator";
  const assets = useLocalAssets();
  const panelId = useId();
  const dock = useRef<HTMLElement>(null);
  const visual = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const guideButton = useRef<HTMLButtonElement>(null);
  const simulatorTrigger = useRef<HTMLElement>(null);
  const [simulatorEntry, setSimulatorEntry] = useState<HTMLElement | null>(null);
  const [jfkActive, setJfkActive] = useState(false);
  const expandButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const saved = useRef<Point>(origin);
  const position = useRef<Point>(origin);
  const drag = useRef<{ pointer: number; start: Point; position: Point; moved: boolean }>(null);
  const ignoreClick = useRef(false);
  const tourLocked = useRef(false);
  const clickTimer = useRef<number>(undefined);
  const pending = useRef<AbortController>(null);
  const tipIndex = useRef(0);
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState<boolean | null>(null);
  const [paused, setPaused] = useState(true);
  const [mood, setMood] = useState<Mood>("wave");
  const [bubble, setBubble] = useState("");
  const [bounce, setBounce] = useState(0);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [simulator, setSimulator] = useState<SimulatorDockyUpdate | null>(null);
  const [tour, setTour] = useState<DockyTourStep | "returning" | null>(null);
  const [tourOrbit, setTourOrbit] = useState<string>();
  const touring = tour !== null;
  const floating = !inSimulator || open || touring;
  const activeTour = tour === "returning" ? null : tour;
  const tourStep = activeTour?.step;

  const openPanel = useCallback(() => {
    if (tourLocked.current) return;
    window.clearTimeout(clickTimer.current);
    simulatorTrigger.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setBubble("");
    setCollapsed(false);
    setOpen(true);
    try { localStorage.removeItem(collapsedKey); } catch {}
    requestAnimationFrame(() => closeButton.current?.focus({ preventScroll: true }));
  }, []);

  useLayoutEffect(() => {
    const updateTour = (event: Event) => {
      const update = (event as CustomEvent<DockyTourUpdate>).detail;
      if (!update.active) {
        setTour(current => current ? "returning" : null);
        return;
      }
      if (!tourLocked.current) {
        tourLocked.current = true;
        window.clearTimeout(clickTimer.current);
        drag.current = null;
        setOpen(false);
        setBubble("");
      }
      setTour(update);
    };
    window.addEventListener(dockyTourEvent, updateTour);
    return () => window.removeEventListener(dockyTourEvent, updateTour);
  }, []);

  useLayoutEffect(() => {
    const update = () => {
      setSimulatorEntry(inSimulator ? document.getElementById("simulator-docky-entry") : null);
      const active = inSimulator && !!document.querySelector("[data-jfk-training]:not([hidden])");
      setJfkActive(active);
      if (active) setOpen(false);
    };
    update();
    window.addEventListener(simulatorCaseEvent, update);
    return () => window.removeEventListener(simulatorCaseEvent, update);
  }, [inSimulator]);

  useEffect(() => {
    setSimulator(inSimulator ? readSimulatorDocky() : null);
  }, [inSimulator]);

  useEffect(() => {
    if (!inSimulator) return;
    const hint = (event: Event) => {
      const update = (event as CustomEvent<SimulatorDockyUpdate | null>).detail;
      setSimulator(update);
      if (!update?.reminder || open || collapsed || tourLocked.current || document.hidden
        || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      setBounce(value => value + 1);
    };
    window.addEventListener(simulatorDockyKey, hint);
    window.addEventListener(dockyOpenEvent, openPanel);
    return () => {
      window.removeEventListener(simulatorDockyKey, hint);
      window.removeEventListener(dockyOpenEvent, openPanel);
    };
  }, [inSimulator, open, collapsed, openPanel]);

  function place(offset: Point) {
    const element = dock.current;
    if (!element) return;
    position.current = fitDockOffset({ left: element.offsetLeft, top: element.offsetTop }, offset);
    element.style.transform = "translate(" + position.current.x + "px, " + position.current.y + "px)";
    const figure = visual.current;
    if (figure) {
      const rect = figure.getBoundingClientRect();
      element.toggleAttribute("data-near-top", rect.top < 115);
      element.toggleAttribute("data-near-left", rect.right < 200);
    }
  }

  useLayoutEffect(() => {
    if (!tour) {
      tourLocked.current = false;
      return;
    }
    const element = dock.current;
    if (!element) {
      setTour(null);
      setTourOrbit(undefined);
      return;
    }
    if (tour === "returning") {
      element.removeAttribute("data-tour-unplaced");
      place(saved.current);
      setTourOrbit(undefined);
      const finish = () => setTour(current => current === "returning" ? null : current);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        finish();
        return;
      }
      const ended = (event: TransitionEvent) => {
        if (event.target === element && event.propertyName === "transform") finish();
      };
      const timeout = window.setTimeout(finish, 580);
      element.addEventListener("transitionend", ended);
      return () => {
        window.clearTimeout(timeout);
        element.removeEventListener("transitionend", ended);
      };
    }
    const base = { left: element.offsetLeft, top: element.offsetTop, width: element.offsetWidth, height: element.offsetHeight };
    const viewport = { width: document.documentElement.clientWidth, height: window.innerHeight };
    const offset = computeTourDockOffset(viewport, tour.cardRect, tour.targetRect, base, base);
    element.toggleAttribute("data-tour-unplaced", !offset);
    if (!offset) return;
    element.style.transform = `translate(${offset.x}px, ${offset.y}px)`;
    const focus = tour.targetRect ?? tour.cardRect;
    const dx = focus.left + focus.width / 2 - (base.left + offset.x + base.width / 2);
    const dy = focus.top + focus.height / 2 - (base.top + offset.y + base.height / 2);
    const yaw = Math.max(-32, Math.min(32, -dx / 8));
    const pitch = Math.max(68, Math.min(93, 80 - dy / 22));
    setTourOrbit(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? undefined : `${yaw.toFixed(1)}deg ${pitch.toFixed(1)}deg auto`);
  }, [tour, route, paused]);

  useEffect(() => {
    const mobileMedia = window.matchMedia(mobileQuery);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const update = () => {
      setMobile(mobileMedia.matches);
      setPaused(document.hidden || reduced.matches);
    };
    update();
    try {
      const stored = JSON.parse(localStorage.getItem(positionKey) ?? "null");
      if (Number.isFinite(stored?.x) && Number.isFinite(stored?.y)) saved.current = stored;
      const isCollapsed = localStorage.getItem(collapsedKey) === "1";
      if (isCollapsed) setCollapsed(true);
      if (!sessionStorage.getItem(greetingKey)) {
        sessionStorage.setItem(greetingKey, "1");
        if (!isCollapsed && !mobileMedia.matches) {
          setBubble("嗨，我是 Docky。今天哪票需要搭把手？");
          setBounce((value) => value + 1);
        }
      }
    } catch {}
    let frame = 0;
    let pointer: Point = origin;
    function look(event: globalThis.PointerEvent) {
      if (document.hidden || reduced.matches || mobileMedia.matches || !fine.matches || drag.current || tourLocked.current) return;
      pointer = { x: event.clientX, y: event.clientY };
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!visual.current || document.hidden || reduced.matches || drag.current || tourLocked.current) return;
        const rect = visual.current.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const nx = Math.max(-1, Math.min(1, (pointer.x - cx) / Math.max(window.innerWidth * 0.45, 220)));
        const ny = Math.max(-1, Math.min(1, (pointer.y - cy) / Math.max(window.innerHeight * 0.45, 220)));
        const x = nx * 18;
        const y = ny * 8;
        visual.current.style.setProperty("--look-x", x + "deg");
        visual.current.style.setProperty("--look-y", -y + "deg");
        if (dock.current?.dataset.open !== "true") {
          visual.current.querySelector("model-viewer")?.setAttribute("camera-orbit", (-x).toFixed(2) + "deg " + (80 - y).toFixed(2) + "deg auto");
        }
      });
    }
    mobileMedia.addEventListener("change", update);
    reduced.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pointermove", look, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(clickTimer.current);
      mobileMedia.removeEventListener("change", update);
      reduced.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pointermove", look);
    };
  }, []);

  useEffect(() => {
    if (!dock.current || touring) return;
    if (collapsed) {
      dock.current.style.transform = "";
      return;
    }
    const fit = () => { if (!drag.current && !tourLocked.current) place(saved.current); };
    const observer = new ResizeObserver(fit);
    observer.observe(dock.current);
    window.addEventListener("resize", fit);
    fit();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [route, collapsed, touring, floating, jfkActive]);

  useEffect(() => {
    setTurns([]);
    setQuestion("");
    setNotice("");
    setMood("wave");
    setBusy(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [route]);

  useEffect(() => {
    if (!bubble) return;
    const dismiss = () => setBubble("");
    const timer = window.setTimeout(dismiss, 6000);
    if (route === "desk") {
      window.addEventListener("scroll", dismiss, true);
      window.addEventListener("pointerdown", dismiss);
    }
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("pointerdown", dismiss);
    };
  }, [bubble, bounce, route]);

  useEffect(() => {
    if (!bounce || paused || tourLocked.current) return;
    const motion = visual.current?.animate([
      { transform: "translateY(0) scale(0.92, 1.08)", offset: 0 },
      { transform: "translateY(-16px) scale(1.04, 0.97)", offset: 0.35 },
      { transform: "translateY(0) scale(0.96, 1.03)", offset: 0.68 },
      { transform: "translateY(-3px)", offset: 0.85 },
      { transform: "translateY(0)", offset: 1 },
    ], { duration: 560, easing: "ease-out" });
    const cue = guideButton.current?.animate(
      [{ transform: "translateY(0)" }, { transform: "translateY(-5px)" }, { transform: "translateY(0)" }],
      { duration: 360, easing: "ease-out" },
    );
    return () => { motion?.cancel(); cue?.cancel(); };
  }, [bounce, paused]);

  useEffect(() => {
    if (tourStep === undefined || paused) return;
    const motion = visual.current?.animate(
      [{ transform: "translateY(0)" }, { transform: "translateY(-6px)" }, { transform: "translateY(0)" }],
      { duration: 350, easing: "ease-in-out" },
    );
    return () => motion?.cancel();
  }, [tourStep, paused]);

  function startDrag(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current || tourLocked.current) return;
    ignoreClick.current = false;
    window.clearTimeout(clickTimer.current);
    drag.current = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, position: position.current, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    const x = event.clientX - current.start.x;
    const y = event.clientY - current.start.y;
    if (!current.moved && Math.hypot(x, y) < 4) return;
    current.moved = true;
    place({ x: current.position.x + x, y: current.position.y + y });
  }

  function stopDrag(event: PointerEvent<HTMLElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    const { moved } = drag.current;
    drag.current = null;
    if (!moved) return;
    ignoreClick.current = true;
    saved.current = position.current;
    try { localStorage.setItem(positionKey, JSON.stringify(saved.current)); } catch {}
  }

  const dragEvents = { onPointerDown: startDrag, onPointerMove: moveDrag, onPointerUp: stopDrag, onLostPointerCapture: stopDrag };

  function restoreSimulatorFocus() {
    const trigger = simulatorTrigger.current;
    const target = trigger?.isConnected && trigger.getClientRects().length ? trigger : guideButton.current;
    target?.focus({ preventScroll: true });
  }

  function close() {
    setOpen(false);
    setBubble("");
    requestAnimationFrame(() => {
      if (inSimulator) restoreSimulatorFocus();
      else launcher.current?.focus({ preventScroll: true });
    });
  }

  function collapse() {
    setOpen(false);
    setBubble("");
    setCollapsed(true);
    try { localStorage.setItem(collapsedKey, "1"); } catch {}
    requestAnimationFrame(() => {
      if (inSimulator) restoreSimulatorFocus();
      else expandButton.current?.focus({ preventScroll: true });
    });
  }

  function expand() {
    setCollapsed(false);
    try { localStorage.removeItem(collapsedKey); } catch {}
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
  }

  function showTip() {
    setBubble(tips[tipIndex.current++ % tips.length]);
    setBounce((value) => value + 1);
  }

  function toggle() {
    if (open) close();
    else openPanel();
  }

  async function ask(text: string) {
    if (!route || pending.current || !text.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setNotice("");
    setBubble("");
    const cleaned = redactDockyText(text.trim()).slice(0, 500);
    let turn: Turn;
    try {
      const response = await fetch("/api/ai/assist", {
        method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json", ...getUserAiHeaders() },
        body: JSON.stringify({ action: "mascot_help", route, question: cleaned,
          contextSummary: readDockyContext(route, assets, pathname === "/simulator" ? simulator?.progress : undefined) }),
      });
      const result: Result = await response.json();
      if (controller.signal.aborted) return;
      if (result.ok) {
        setMood(result.mood);
        turn = { question: cleaned, reply: result.reply, copyText: result.copyText };
      } else {
        setMood("alert");
        turn = { question: cleaned, reply: result.error };
      }
    } catch {
      if (controller.signal.aborted) return;
      setMood("alert");
      turn = { question: cleaned, reply: "暂时无法连接 Docky，请稍后重试。" };
    }
    pending.current = null;
    setBusy(false);
    setTurns((current) => [...current.slice(-2), turn]);
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("话术已复制");
    } catch {
      setNotice("无法访问剪贴板，可选中话术手动复制");
    }
  }

  if (!route || (inSimulator && jfkActive)) return null;
  const compact = (route === "desk" || route === "hub") && !touring && !open;
  if (collapsed && !touring && !inSimulator) {
    return <aside className={styles.dock} ref={dock} aria-label="Docky 副驾驶" data-compact={compact || undefined} data-collapsed="true">
      <button ref={expandButton} type="button" className={styles.pill}
        aria-label="展开 Docky 桌宠" onClick={expand}>
        <Image src="/assets/mascot/docky-3d.png" alt="" width={24} height={24} unoptimized />
        <span>Docky</span>
      </button>
    </aside>;
  }
  const [scene, ...shortcuts] = scenes[route];
  const pose = activeTour?.pose ?? (busy ? "scan" : mood);
  // Keep WebGL startup off the workspace navigation path.
  const showModel = has3dModel && (open || (mobile === false && (route === "home" || touring)));
  const hint = inSimulator ? simulator?.hint : undefined;
  const guideLabel = simulator?.reminder ?? hint?.bubble;
  const inlineEntry = inSimulator && simulatorEntry ? createPortal(
    <button ref={guideButton} type="button" className={`${styles.pill} ${styles.guideButton}`}
      aria-expanded={open} aria-controls={open ? panelId : undefined}
      aria-label={guideLabel ? "Docky · " + guideLabel : undefined} disabled={touring}
      data-emphasis={Boolean(simulator?.reminder)} onClick={open ? close : openPanel}>
      <Lightbulb size={16} aria-hidden="true" /><span>{guideLabel ?? "打开 Docky"}</span>
    </button>, simulatorEntry,
  ) : null;
  if (!floating) return inlineEntry;

  return <>{inlineEntry}<aside className={styles.dock} ref={dock} aria-label="Docky 副驾驶" aria-hidden={touring || undefined}
    data-open={open} data-compact={compact || undefined} data-paused={paused} data-tour={touring || undefined}>
    {open && <section id={panelId} className={styles.panel} aria-label="向 Docky 提问" onKeyDown={(event) => {
      if (event.key === "Escape") { event.stopPropagation(); close(); }
    }}>
      <header className={styles.heading}>
        <div><h2>Docky</h2><span>{scene}</span></div>
        <div className={styles.headingActions}>
          <Button variant="ghost" size="sm" aria-label="收起 Docky 桌宠" title="收起桌宠" onClick={collapse}><Minus size={16} aria-hidden="true" /></Button>
          <Button ref={closeButton} variant="ghost" size="sm" aria-label="关闭 Docky" title="关闭面板" onClick={close}><X size={18} aria-hidden="true" /></Button>
        </div>
      </header>
      {hint && <section className={styles.guide} aria-label="本关通关提示">
        <h3>本关通关提示</h3>
        <strong>{hint.stageTitle}</strong>
        <p>{hint.summary}</p>
        <ol>{hint.nextSteps.map(step => <li key={step}>{step}</li>)}</ol>
        {hint.sampleEn && <div className={styles.guideMail}>
          <strong>英文参考邮件</strong>
          <p lang="en">{hint.sampleEn}</p>
          {hint.sampleZh && <><strong>中文对照</strong><p lang="zh-CN">{hint.sampleZh}</p></>}
          <div className={styles.guideActions}>
            <Button size="sm" disabled={!simulator?.canFill} onClick={() => {
              setOpen(false);
              setBubble("");
              window.dispatchEvent(new CustomEvent(simulatorFillEvent));
            }}><FilePenLine size={14} aria-hidden="true" />一键填入回复框</Button>
            <Button variant="secondary" size="sm" onClick={() => void copy(hint.sampleEn!)}><Copy size={14} aria-hidden="true" />复制英文</Button>
          </div>
        </div>}
      </section>}
      <div className={styles.shortcuts}>
        {shortcuts.map((text) => <Button key={text} variant="secondary" size="sm" disabled={busy} onClick={() => void ask(text)}>{text}</Button>)}
        {route === "home" && <Link className="inline-action" href="/desk" onClick={close}>刚收到询盘，直接去开工 <ArrowRight size={15} aria-hidden="true" /></Link>}
      </div>
      {(turns.length > 0 || busy) && <div className={styles.turns} role="log" aria-label="最近三轮问答">
        {turns.map((turn, index) => <div key={index}>
          <p className={styles.question}>{turn.question}</p>
          <p>{turn.reply}</p>
          {turn.copyText && <div className={styles.phrase}><p>{turn.copyText}</p>
            <Button variant="ghost" size="sm" onClick={() => void copy(turn.copyText!)}><Copy size={14} aria-hidden="true" />一键复制话术</Button>
          </div>}
        </div>)}
        {busy && <p className="muted">Docky 正在查找建议…</p>}
      </div>}
      <form className={styles.form} onSubmit={(event) => {
        event.preventDefault();
        if (!question.trim()) return;
        void ask(question);
        setQuestion("");
      }}>
        <input className="input" value={question} onChange={(event) => setQuestion(event.target.value)} aria-label="给 Docky 的问题"
          placeholder="问 Docky…" maxLength={500} />
        <Button type="submit" size="sm" disabled={busy || !question.trim()} aria-label="发送问题"><Send size={16} aria-hidden="true" /></Button>
      </form>
      <span className={styles.notice} role="status">{notice}</span>
    </section>}
    <div className={styles.launcher} data-model={showModel}>
      {!inSimulator && !touring && bubble && <p className={styles.bubble} role="status">{bubble}</p>}
      <div className={styles.figure} ref={visual} data-mood={pose} data-busy={!touring && busy || undefined} data-feedback={!touring && turns.length > 0 || undefined}>
        <div className={styles.motion}>
          {showModel ? <DockyModel paused={paused} interactive={open} tourOrbit={tourOrbit} /> : (
            <Image className={styles.pose} src="/assets/mascot/docky-3d.png" alt="" fill sizes="(max-width: 640px) 48px, 140px" unoptimized />
          )}
        </div>
      </div>
      {!touring && <><button ref={launcher} className={styles.trigger} type="button" aria-label={open ? "收起 Docky" : "打开 Docky"}
        aria-expanded={open} aria-controls={open ? panelId : undefined} {...(mobile ? dragEvents : {})}
        onClick={(event) => {
          if (ignoreClick.current) { ignoreClick.current = false; return; }
          if (mobile || event.detail === 0) toggle();
          else if (event.detail === 1) {
            window.clearTimeout(clickTimer.current);
            clickTimer.current = window.setTimeout(toggle, 250);
          }
        }} onDoubleClick={() => {
          window.clearTimeout(clickTimer.current);
          if (!ignoreClick.current) showTip();
        }} />
      <div className={styles.controls}>
        <div className={styles.base} title="拖动 Docky" {...dragEvents}><GripHorizontal size={18} aria-hidden="true" /></div>
        <button type="button" className={styles.hide} aria-label="收起 Docky 桌宠" title="收起 Docky" onClick={collapse}>
          <Minus size={14} aria-hidden="true" />
        </button>
      </div></>}
    </div>
  </aside></>;
}
