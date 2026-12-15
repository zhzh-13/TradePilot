"use client";

import { useEffect, useId, useLayoutEffect, useRef, type ComponentProps, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";

export function MainContent({ children }: { children: ReactNode }) {
  const isHome = usePathname() === "/";
  return <main id="main-content" tabIndex={-1} className={isHome ? "home-view" : "workspace"}>{children}</main>;
}

export function Button({
  className, variant = "primary", size = "md", type = "button", ...props
}: ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
}) {
  return <button {...props} type={type} className={`button button-${variant} button-${size} ${className ?? ""}`} />;
}

export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={`panel ${className ?? ""}`} />;
}

export function Badge({
  className, tone = "neutral", ...props
}: ComponentProps<"span"> & { tone?: "neutral" | "accent" | "warning" | "danger" | "info" }) {
  return <span {...props} className={`badge badge-${tone} ${className ?? ""}`} />;
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input {...props} className={`input ${className ?? ""}`} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea {...props} className={`input textarea ${className ?? ""}`} />;
}

export function Tabs<T extends string>({ value, onChange, items, label, idPrefix }: {
  value: T;
  onChange: (value: T) => void;
  items: { value: T; label: ReactNode }[];
  label?: string;
  idPrefix?: string;
}) {
  const tabs = useRef<HTMLDivElement>(null);
  return (
    <div className="tabs" role="tablist" aria-label={label} ref={tabs}>
      {items.map((item, index) => (
        <button key={item.value} type="button" role="tab" aria-selected={item.value === value}
          id={idPrefix ? `${idPrefix}-tab-${item.value}` : undefined}
          aria-controls={idPrefix ? `${idPrefix}-panel-${item.value}` : undefined}
          tabIndex={item.value === value ? 0 : -1} onClick={() => onChange(item.value)}
          onKeyDown={(event) => {
            const nextIndex = {
              ArrowRight: (index + 1) % items.length, ArrowLeft: (index - 1 + items.length) % items.length,
              Home: 0, End: items.length - 1,
            }[event.key];
            if (nextIndex === undefined) return;
            event.preventDefault();
            onChange(items[nextIndex].value);
            tabs.current?.querySelectorAll("button")[nextIndex]?.focus();
          }}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function useModalFocus(root: RefObject<HTMLElement | null>, layer: number, returnFocus: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const background = Array.from(document.body.children).filter((node): node is HTMLElement =>
      node instanceof HTMLElement && node !== element && !node.inert && Number(node.dataset.modalLayer ?? 0) < layer);
    background.forEach(node => { node.inert = true; });
    element.querySelector<HTMLElement>("[data-dialog-focus]")?.focus({ preventScroll: true });
    return () => {
      background.forEach(node => { node.inert = false; });
      returnFocus.current?.focus({ preventScroll: true });
    };
  }, [root, layer, returnFocus]);
}

export function modalKeys(event: KeyboardEvent<HTMLElement>, close: () => void) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    close();
  }
  if (event.key !== "Tab") return;
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href]")]
    .filter(node => !node.matches(":disabled") && node.tabIndex >= 0 && node.getClientRects().length > 0);
  const first = controls[0], last = controls.at(-1);
  if (event.shiftKey ? event.target === first : event.target === last) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
  headingAction?: ReactNode;
  returnFocus?: RefObject<HTMLElement | null>;
};

export function Dialog({ open, returnFocus, ...props }: DialogProps) {
  if (returnFocus) return open ? <PortalDialog {...props} returnFocus={returnFocus} /> : null;
  return <NativeDialog {...props} open={open} />;
}

function dialogContent({ onClose, title, children, headingAction }: Omit<DialogProps, "open">, titleId: string) {
  return <>
    <div className="panel-heading">
      <h2 id={titleId}>{title}</h2>
      <div className="dialog-heading-controls">
        {headingAction}
        <Button data-dialog-focus variant="ghost" size="sm" onClick={onClose} title="关闭" aria-label="关闭"><X size={17} aria-hidden="true" /></Button>
      </div>
    </div>
    <div className="dialog-body">{children}</div>
  </>;
}

function PortalDialog({ returnFocus, ...props }: Omit<DialogProps, "open"> & { returnFocus: RefObject<HTMLElement | null> }) {
  const layer = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalFocus(layer, 50, returnFocus);
  return createPortal(<div ref={layer} className="dialog-layer" data-modal-layer="50">
    <div className={`dialog ${props.className ?? ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId}
      data-tour-scroll onKeyDown={event => modalKeys(event, props.onClose)}>
      {dialogContent(props, titleId)}
    </div>
  </div>, document.body);
}

function NativeDialog({ open, ...props }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (open && !element?.open) element?.showModal();
    if (!open && element?.open) element.close();
  }, [open]);
  return (
    <dialog ref={dialog} className={`dialog ${props.className ?? ""}`} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); props.onClose(); }}>
      {dialogContent(props, titleId)}
    </dialog>
  );
}
