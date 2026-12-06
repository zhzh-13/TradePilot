"use client";

import { CircleHelp, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { dockyTourEvent, type DockyTourUpdate, type TourRect } from "@/components/docky-context";
import { MascotBadge, type DockyPose } from "@/components/mascot-badge";
import { Button } from "@/components/ui";

type TourRoute = "desk" | "simulator" | "hub" | "timeline";
type TourStep = { title: string; body: string; target: string; fallback?: string };
type Tour = { title: string; steps: TourStep[] };
type Position = { top: number; left: number };

const skipAllKey = "tradepilot.tour.skip_all";
const poses: DockyPose[] = ["wave", "scan", "alert", "carry", "cheer"];
const tours: Record<TourRoute, Tour> = {
  desk: {
    title: "询盘工作台",
    steps: [
      { title: "询盘原文与输入区", body: "粘贴客户邮件、切换测试询盘，或拖入 PDF 与截图。", target: "desk-inquiry" },
      { title: "解析与 AI 诊断", body: "解析后查看字段证据、待确认项和成单诊断。模型不可用时仍可用本地规则。", target: "desk-analysis" },
      { title: "航线资源与内部策略", body: "这里查看航线、报价策略和内部协查或主管特批，内部信息不要直接发给客户。", target: "desk-routes" },
      { title: "对外双语回信", body: "英文和中文草稿用于客户沟通，发送前核对确认条件，内部审批只留在工作流内。", target: "desk-reply" },
    ],
  },
  simulator: {
    title: "出海实战沙盘",
    steps: [
      { title: "六阶段轨迹", body: "沿着进度条完成接询盘、核货况、匹配方案、谈价、订舱和复盘。", target: "simulator-stages" },
      { title: "采购对话区", body: "在这里和 Jordan 对话，所有发送内容都会经过原有规则检查。", target: "simulator-dialogue" },
      { title: "拦截后的合规改写", body: "发送触发拦截后，改写入口会出现在回复框下方。核对建议后再手动发送。", target: "simulator-rewrite", fallback: "simulator-composer" },
      { title: "操作与待核项", body: "根据货况推进操作，补齐待核字段和核验提醒。", target: "simulator-operations", fallback: "simulator-stages" },
      { title: "结束复盘与经验卡", body: "结束演练后查看评分、AI 带教点评、原话改写和可保存的经验卡。", target: "simulator-review", fallback: "simulator-finish" },
    ],
  },
  hub: {
    title: "知识与外部资源库",
    steps: [
      { title: "航线筛选与对比", body: "在航线资源视图按运输方式或关键词筛选，再对比时效和指导价。", target: "hub-compare", fallback: "hub-views" },
      { title: "录入外部航线", body: "点击这里打开录入表单，粘贴同行报价后让 AI 填表，再人工核对。", target: "hub-route-entry" },
      { title: "航线资源表", body: "在航线资源视图核对港口、服务、日期、箱型和费用。", target: "hub-route-table", fallback: "hub-views" },
      { title: "前辈怎么说与知识卡", body: "在知识卡视图查看前辈经验，再回到工作台继续处理。", target: "hub-knowledge", fallback: "hub-views" },
    ],
  },
  timeline: {
    title: "履约时间线",
    steps: [
      { title: "订单与运输计划", body: "从这里选择订单或载入订舱演示单，先核对 ETD、ETA 和运输计划。", target: "timeline-order" },
      { title: "节点登记与凭据白名单", body: "登记实际节点和凭据，并明确哪些凭据允许用于对客播报。", target: "timeline-execution" },
      { title: "对客进度播报", body: "选定订单后，可按计划和实际节点生成双语播报，再人工核对。", target: "timeline-progress", fallback: "timeline-order" },
      { title: "单票复盘与经验卡", body: "有实际记录后生成复盘，核对公开内容并保存可复用经验卡。", target: "timeline-review" },
    ],
  },
};

function readFlag(key: string) {
  try { return window.localStorage.getItem(key) === "1"; } catch { return false; }
}

function writeFlag(key: string) {
  try { window.localStorage.setItem(key, "1"); } catch {}
}

function findTarget({ target, fallback }: TourStep) {
  for (const name of [target, fallback]) {
    if (!name) continue;
    const element = document.querySelector<HTMLElement>(`[data-tour-target="${name}"]`);
    if (element?.offsetWidth && element.offsetHeight) return element;
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function placeCard(rect: TourRect, width: number, height: number): Position | null {
  const margin = 14;
  const topMargin = 76;
  const gap = 16;
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight;
  const left = clamp(rect.left + (rect.width - width) / 2, margin, viewportWidth - width - margin);
  if (rect.top + rect.height + gap + height <= viewportHeight - margin) return { top: Math.max(topMargin, rect.top + rect.height + gap), left };
  if (rect.top - gap - height >= topMargin) return { top: rect.top - gap - height, left };
  if (rect.left + rect.width + gap + width <= viewportWidth - margin) {
    return { top: clamp(rect.top, topMargin, viewportHeight - height - margin), left: rect.left + rect.width + gap };
  }
  if (rect.left - gap - width >= margin) {
    return { top: clamp(rect.top, topMargin, viewportHeight - height - margin), left: rect.left - gap - width };
  }
  return null;
}

export function WorkspaceTour() {
  const route = usePathname().split("/")[1] as TourRoute;
  const tour = tours[route];
  const seenKey = `tradepilot.tour.${route}.seen`;
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [ready, setReady] = useState(false);
  const [layout, setLayout] = useState<{ step: TourStep; spotlight: { rect: TourRect; position: Position } | null } | null>(null);
  const titleId = useId();
  const stepTitleId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const current = tour?.steps[step];

  useEffect(() => {
    setReady(true);
    setStep(0);
    setOpen(Boolean(tour && !readFlag(skipAllKey) && !readFlag(seenKey)));
  }, [route, seenKey, tour]);

  const modalOpen = open && !!current;
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!modalOpen || !layer) return;
    closeRef.current?.focus({ preventScroll: true });
    const background = Array.from(document.body.children)
      .filter((node): node is HTMLElement => node instanceof HTMLElement && node !== layer && !node.inert);
    background.forEach(node => { node.inert = true; });
    return () => {
      background.forEach(node => { node.inert = false; });
      window.dispatchEvent(new CustomEvent<DockyTourUpdate>(dockyTourEvent, { detail: { active: false } }));
      triggerRef.current?.focus({ preventScroll: true });
    };
  }, [modalOpen, route]);

  useEffect(() => {
    if (!open || !current) { setLayout(null); return; }
    let frame = 0;
    let needsScroll = false;
    const refresh = (scroll = false) => {
      needsScroll ||= scroll;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const shouldScroll = needsScroll;
        needsScroll = false;
        const element = findTarget(current);
        const card = cardRef.current;
        if (!card) return;
        if (!element) { setLayout({ step: current, spotlight: null }); return; }
        if (shouldScroll) element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        const bounds = element.getBoundingClientRect();
        const top = Math.max(0, bounds.top);
        const left = Math.max(0, bounds.left);
        const width = Math.min(document.documentElement.clientWidth, bounds.right) - left;
        const height = Math.min(window.innerHeight, bounds.bottom) - top;
        const rect = { top, left, width, height };
        const position = width > 1 && height > 1 ? placeCard(rect, card.offsetWidth, card.offsetHeight) : null;
        setLayout({ step: current, spotlight: position ? { rect, position } : null });
      });
    };
    const onScroll = () => refresh();
    const onResize = () => refresh(true);
    const observer = new ResizeObserver(onScroll);
    if (cardRef.current) observer.observe(cardRef.current);
    const element = findTarget(current);
    if (element) observer.observe(element);
    refresh(true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [current, open]);

  const spotlight = layout?.step === current ? layout?.spotlight : null;
  useLayoutEffect(() => {
    if (!modalOpen || !tour || !layout || layout.step !== current || !cardRef.current) return;
    const { left, top, width, height } = cardRef.current.getBoundingClientRect();
    window.dispatchEvent(new CustomEvent<DockyTourUpdate>(dockyTourEvent, { detail: {
      active: true, step, total: tour.steps.length, targetRect: spotlight?.rect ?? null,
      cardRect: { left, top, width, height }, pose: poses[step],
    } }));
  }, [current, layout, modalOpen, spotlight, step, tour]);

  if (!tour || !ready || !current) return null;

  function finish() {
    writeFlag(seenKey);
    setOpen(false);
  }

  function skipAll() {
    writeFlag(skipAllKey);
    writeFlag(seenKey);
    setOpen(false);
  }

  function onDialogKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
    if (event.key !== "Tab") return;
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if ((event.shiftKey && event.target === first) || (!event.shiftKey && event.target === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }

  return <div className="workspace-tour">
    <Button ref={triggerRef} variant="ghost" size="sm" aria-haspopup="dialog" onClick={() => { setStep(0); setOpen(true); }}>
      <CircleHelp size={15} aria-hidden="true" />使用指引 <MascotBadge pose="wave" />
    </Button>
    {open && createPortal(<div ref={layerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="dialog tour-dialog" onKeyDown={onDialogKey}>
      <div className="panel-heading">
        <h2 id={titleId}>使用指引 · {tour.title}</h2>
        <Button ref={closeRef} variant="ghost" size="sm" onClick={() => setOpen(false)} title="关闭" aria-label="关闭"><X size={17} aria-hidden="true" /></Button>
      </div>
      {spotlight ? <div className="tour-spotlight" aria-hidden="true" style={spotlight.rect} />
        : <div className="tour-dim" aria-hidden="true" />}
      <div ref={cardRef} className={`tour-card${spotlight ? "" : " tour-card-centered"}`} style={spotlight?.position}>
        <div className="tour-progress" role="status" aria-live="polite">步骤 {step + 1} / {tour.steps.length}</div>
        <section className="tour-step" aria-labelledby={stepTitleId}>
          <h3 id={stepTitleId}>{current.title}</h3>
          <p>{current.body}</p>
        </section>
        <div className="tour-actions">
          <Button variant="secondary" size="sm" disabled={step === 0} aria-label="上一步" onClick={() => {
            if (step === 1) closeRef.current?.focus({ preventScroll: true });
            setStep(step - 1);
          }}>上一步</Button>
          <Button size="sm" aria-label={step < tour.steps.length - 1 ? "下一步" : "我已了解，下次不再弹出"}
            onClick={step < tour.steps.length - 1 ? () => setStep(step + 1) : finish}>
            {step < tour.steps.length - 1 ? "下一步" : "我已了解（下次不再自动弹出）"}
          </Button>
          <Button variant="ghost" size="sm" className="tour-skip" onClick={skipAll}>全站跳过全部引导</Button>
        </div>
      </div>
    </div>, document.body)}
  </div>;
}
