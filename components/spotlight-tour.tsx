"use client";

import { X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { dockyTourEvent, type DockyTourUpdate, type TourRect } from "@/components/docky-context";
import type { DockyPose } from "@/components/mascot-badge";
import { Button, modalKeys, useModalFocus } from "@/components/ui";

export type TourStep = { title: string; body: string; target: string; fallback?: string };
type Position = { top: number; left: number };
const poses: DockyPose[] = ["wave", "scan", "alert", "carry", "cheer"];

export function findTourTarget({ target, fallback }: Pick<TourStep, "target" | "fallback">) {
  for (const name of [target, fallback]) {
    if (!name) continue;
    for (const element of document.querySelectorAll<HTMLElement>(`[data-tour-target="${name}"]`)) {
      if (element.offsetWidth && element.offsetHeight && getComputedStyle(element).visibility === "visible") return element;
    }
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

export function SpotlightTour({ title, steps, returnFocus, onClose, onFinish = onClose, onSkip, finishLabel = "完成" }: {
  title: string; steps: TourStep[]; returnFocus: RefObject<HTMLElement | null>;
  onClose: () => void; onFinish?: () => void; onSkip?: () => void; finishLabel?: string;
}) {
  const [step, setStep] = useState(0);
  const [layout, setLayout] = useState<{ step: TourStep; spotlight: { rect: TourRect; position: Position } | null } | null>(null);
  const titleId = useId();
  const stepTitleId = useId();
  const layerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const current = steps[step];
  useModalFocus(layerRef, 60, returnFocus);

  useLayoutEffect(() => () => {
    window.dispatchEvent(new CustomEvent<DockyTourUpdate>(dockyTourEvent, { detail: { active: false } }));
  }, []);

  useEffect(() => {
    let frame = 0;
    let needsScroll = false;
    const refresh = (scroll = false) => {
      needsScroll ||= scroll;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const shouldScroll = needsScroll;
        needsScroll = false;
        const element = findTourTarget(current);
        const card = cardRef.current;
        if (!card) return;
        if (!element) { setLayout({ step: current, spotlight: null }); return; }
        if (shouldScroll) element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        const bounds = element.getBoundingClientRect();
        const scroll = element.closest("[data-tour-scroll]");
        const clip = scroll?.getBoundingClientRect();
        const heading = scroll?.querySelector(".panel-heading")?.getBoundingClientRect();
        const top = Math.max(scroll ? 76 : 0, bounds.top, clip?.top ?? 0, heading?.bottom ?? 0);
        const left = Math.max(0, bounds.left, clip?.left ?? 0);
        const width = Math.min(document.documentElement.clientWidth, bounds.right, clip?.right ?? Infinity) - left;
        const height = Math.min(window.innerHeight, bounds.bottom, clip?.bottom ?? Infinity) - top;
        const rect = { top, left, width, height };
        const position = width > 1 && height > 1 ? placeCard(rect, card.offsetWidth, card.offsetHeight) : null;
        setLayout({ step: current, spotlight: position ? { rect, position } : null });
      });
    };
    const onScroll = () => refresh();
    const onResize = () => refresh(true);
    const observer = new ResizeObserver(onScroll);
    if (cardRef.current) observer.observe(cardRef.current);
    const element = findTourTarget(current);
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
  }, [current]);

  const spotlight = layout?.step === current ? layout?.spotlight : null;
  useLayoutEffect(() => {
    if (!layout || layout.step !== current || !cardRef.current) return;
    const { left, top, width, height } = cardRef.current.getBoundingClientRect();
    window.dispatchEvent(new CustomEvent<DockyTourUpdate>(dockyTourEvent, { detail: {
      active: true, step, total: steps.length, targetRect: spotlight?.rect ?? null,
      cardRect: { left, top, width, height }, pose: poses[Math.min(step, poses.length - 1)],
    } }));
  }, [current, layout, spotlight, step, steps]);

  return createPortal(<div ref={layerRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="dialog tour-dialog" data-modal-layer="60" onKeyDown={event => modalKeys(event, onClose)}>
      <div className="panel-heading">
        <h2 id={titleId}>{title}</h2>
        <Button ref={closeRef} variant="ghost" size="sm" data-dialog-focus onClick={onClose} title="关闭" aria-label="关闭"><X size={17} aria-hidden="true" /></Button>
      </div>
      {spotlight ? <div className="tour-spotlight" aria-hidden="true" style={spotlight.rect} />
        : <div className="tour-dim" aria-hidden="true" />}
      <div ref={cardRef} className={`tour-card${spotlight ? "" : " tour-card-centered"}`} style={spotlight?.position}>
        <div className="tour-progress" role="status" aria-live="polite">步骤 {step + 1} / {steps.length}</div>
        <section className="tour-step" aria-labelledby={stepTitleId}>
          <h3 id={stepTitleId}>{current.title}</h3>
          <p>{current.body}</p>
        </section>
        <div className="tour-actions">
          <Button variant="secondary" size="sm" disabled={step === 0} aria-label="上一步" onClick={() => {
            if (step === 1) closeRef.current?.focus({ preventScroll: true });
            setStep(step - 1);
          }}>上一步</Button>
          <Button size="sm" aria-label={step < steps.length - 1 ? "下一步" : finishLabel}
            onClick={step < steps.length - 1 ? () => setStep(step + 1) : onFinish}>
            {step < steps.length - 1 ? "下一步" : finishLabel}
          </Button>
          {onSkip && <Button variant="ghost" size="sm" onClick={onSkip}>跳过本页指引</Button>}
        </div>
      </div>
    </div>, document.body);
}
