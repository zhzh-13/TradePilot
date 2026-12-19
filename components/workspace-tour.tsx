"use client";

import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { MascotBadge } from "@/components/mascot-badge";
import { Button } from "@/components/ui";
import { findTourTarget, SpotlightTour, type TourStep } from "@/components/spotlight-tour";

import { tourTitles, workspaceTourSteps, type TourRoute } from "./workspace-tour-steps";

const legacySkipKey = "tradepilot.tour.skip_all";
const dismissedInMemory = new Set<TourRoute>();
const seenKey = (route: TourRoute) => `tradepilot.tour.${route}.seen`;

function hasDismissed(route: TourRoute) {
  if (dismissedInMemory.has(route)) return true;
  try {
    if (localStorage.getItem(seenKey(route)) === "1" || localStorage.getItem(legacySkipKey) === "1") return true;
  } catch {}
  try { return sessionStorage.getItem(seenKey(route)) === "1"; }
  catch { return false; }
}

function dismiss(route: TourRoute) {
  dismissedInMemory.add(route);
  try { localStorage.setItem(seenKey(route), "1"); }
  catch {
    try { sessionStorage.setItem(seenKey(route), "1"); } catch {}
  }
}

export function WorkspaceTour() {
  const pathname = usePathname();
  const route = pathname.slice(1) as TourRoute;
  if (!Object.hasOwn(tourTitles, route)) return null;
  return <PageTour key={route} route={route} />;
}

function readSteps(route: TourRoute) {
  return workspaceTourSteps(route, target => Boolean(findTourTarget({ target })));
}

function PageTour({ route }: { route: TourRoute }) {
  const [steps, setSteps] = useState<TourStep[]>([]);
  const opened = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (steps.length || opened.current || hasDismissed(route)) return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const visibleSteps = readSteps(route);
        if (!visibleSteps.length) return;
        observer.disconnect();
        window.removeEventListener("resize", schedule);
        if (!hasDismissed(route)) {
          opened.current = true;
          setSteps(visibleSteps);
        }
      });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class", "data-tour-target"] });
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [steps.length, route]);

  useEffect(() => {
    const reset = () => setSteps([]);
    window.addEventListener("popstate", reset);
    return () => window.removeEventListener("popstate", reset);
  }, []);

  function close() {
    dismiss(route);
    setSteps([]);
  }

  return <div className="workspace-tour">
    <Button ref={triggerRef} variant="ghost" size="sm" aria-haspopup="dialog" onClick={() => {
      const visibleSteps = readSteps(route);
      if (visibleSteps.length) opened.current = true;
      setSteps(visibleSteps);
    }}>
      <CircleHelp size={15} aria-hidden="true" />使用指引 <MascotBadge pose="wave" />
    </Button>
    {steps.length > 0 && <SpotlightTour key={route} title={`使用指引 · ${tourTitles[route]}`} steps={steps} returnFocus={triggerRef}
      onClose={close} onSkip={close} finishLabel="我已了解" />}
  </div>;
}
