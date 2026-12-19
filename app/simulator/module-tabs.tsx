"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Button, Tabs } from "@/components/ui";
import { WorkspaceTour } from "@/components/workspace-tour";
import { ASK_HANDOVER, type HandoffOffer, type NegotiationPort } from "@/lib/rules/incotermsHandoff";
import { SimulatorWorkspace } from "./workspace";
import { simulatorCaseEvent } from "@/components/docky-context";
import styles from "./workspace.module.css";

const IncotermsWorkspace = dynamic(() => import("./incoterms/workspace").then(module => module.IncotermsWorkspace), {
  loading: () => <p role="status">正在打开贸易术语…</p>,
});
const JfkWorkspace = dynamic(() => import("./jfk-workspace").then(module => module.JfkWorkspace));

type Mode = "negotiation" | "incoterms";
const preference = "tradepilot.simulator.module";
const modules: { value: Mode; label: string }[] = [
  { value: "negotiation", label: "商务谈判" },
  { value: "incoterms", label: "贸易术语" },
];

function readMode(value: string | null): Mode | undefined {
  return value === "incoterms" || value === "negotiation" ? value : undefined;
}
function remember(mode: Mode) {
  try { localStorage.setItem(preference, mode); } catch {}
}

export function SimulatorModules({ initialMode, launchJfk, subtitle, date, negotiation }: {
  initialMode?: Mode; launchJfk: boolean; subtitle: string; date: string; negotiation: ComponentProps<typeof SimulatorWorkspace>;
}) {
  const [mode, setMode] = useState<Mode>(initialMode ?? "negotiation");
  const [caseMode, setCaseMode] = useState<"ocean" | "jfk">(launchJfk ? "jfk" : "ocean");
  const [showJfk, setShowJfk] = useState(launchJfk);
  const jfkVisible = mode === "negotiation" && caseMode === "jfk";
  useLayoutEffect(() => {
    window.dispatchEvent(new Event(simulatorCaseEvent));
  }, [jfkVisible]);
  const [showIncoterms, setShowIncoterms] = useState(initialMode === "incoterms");
  const [fromNegotiation, setFromNegotiation] = useState(false);
  const handoff = useRef<NegotiationPort>(null);
  const [offer, setOffer] = useState<HandoffOffer | null>(null);
  const [notice, setNotice] = useState("");
  const [copyOnly, setCopyOnly] = useState(false);
  const question = offer?.question ?? ASK_HANDOVER;
  const firstMode = useRef<Mode>(initialMode ?? "negotiation");

  useEffect(() => {
    function restoreLocation(first = false) {
      const query = new URLSearchParams(window.location.search);
      let restored = first && launchJfk ? "negotiation" as const : readMode(query.get("mode"));
      if (first && !restored) {
        try { restored = readMode(localStorage.getItem(preference)); } catch {}
      }
      const next = restored ?? firstMode.current;
      if (first) firstMode.current = next;
      // A URL or browser history entry is never authority to edit the negotiation.
      setOffer(null);
      setNotice("");
      setMode(next);
      if (next === "incoterms" && query.get("context") !== "negotiation") setShowIncoterms(true);
      setFromNegotiation(next === "incoterms" && query.get("context") === "negotiation");
      if (!(first && launchJfk)) remember(next);
    }
    const onPop = () => restoreLocation();
    restoreLocation(true);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [launchJfk]);

  function select(next: Mode, lookup = false) {
    if (next === mode && !lookup) return;
    const url = new URL(window.location.href);
    url.searchParams.set("mode", next);
    if (lookup) url.searchParams.set("context", "negotiation");
    else url.searchParams.delete("context");
    setOffer(lookup && mode === "negotiation" ? handoff.current?.capture() ?? null : null);
    setNotice("");
    setCopyOnly(false);
    window.history.pushState(null, "", url);
    setMode(next);
    if (next === "incoterms" && !lookup) setShowIncoterms(true);
    setFromNegotiation(lookup);
    remember(next);
  }

  function adopt() {
    if (copyOnly || !offer || !fromNegotiation || mode !== "incoterms") return;
    const status = handoff.current?.adopt(offer) ?? "stale";
    if (status === "inserted") setNotice("补问已追加到原谈判草稿，未发送。");
    if (status === "duplicate") setNotice("原草稿已有这句补问，未重复追加。");
    if (status === "tooLong" || status === "stale") {
      setCopyOnly(true);
      if (status === "stale") setOffer(null);
      setNotice(status === "tooLong" ? "追加后超过 1600 字，原稿未改。请复制补问或精简草稿后重试。" : "本轮已变化，请从当前谈判重新查责任。");
    }
  }

  return <>
    <div className={styles.moduleBar} data-tour-target="simulator-modules">
      <Tabs items={modules} value={mode} onChange={select} label="沙盘模块" idPrefix="simulation-module" />
      {mode === "negotiation" && <div className={styles.caseOptions} role="group" aria-label="商务谈判案例">
        <Button size="sm" variant={caseMode === "ocean" ? "primary" : "secondary"} aria-pressed={caseMode === "ocean"} onClick={() => setCaseMode("ocean")}>海运谈判</Button>
        <Button size="sm" variant={caseMode === "jfk" ? "primary" : "secondary"} aria-pressed={caseMode === "jfk"} onClick={() => { setShowJfk(true); setCaseMode("jfk"); }}>JFK 空运专项</Button>
      </div>}
      <WorkspaceTour />
      <div id="simulator-docky-entry" hidden={jfkVisible} />
    </div>
    <section role="tabpanel" id="simulation-module-panel-negotiation" aria-labelledby="simulation-module-tab-negotiation"
      hidden={mode !== "negotiation"} tabIndex={0}>
      <div hidden={caseMode !== "ocean"}>
        <div className={styles.moduleIntro}>
          <div><h2>商务谈判</h2><p>{subtitle}</p><p className="muted">演练业务日 {date}</p></div>
          <div className={styles.moduleTools}>
            <Button size="sm" variant="secondary" onClick={() => select("incoterms", true)}>查责任</Button>
            <details className={styles.toolsMenu}>
              <summary>演练工具</summary>
              <Link href="/simulator/cases" className="inline-action">压力验收用例（B01–B15）</Link>
            </details>
          </div>
        </div>
        <SimulatorWorkspace {...negotiation} handoff={handoff} active={mode === "negotiation" && caseMode === "ocean"} />
      </div>
      {showJfk && <div data-jfk-training hidden={!jfkVisible}><JfkWorkspace presentation={launchJfk} /></div>}
    </section>
    <section role="tabpanel" id="simulation-module-panel-incoterms" aria-labelledby="simulation-module-tab-incoterms"
      hidden={mode !== "incoterms"} tabIndex={0}>
      {fromNegotiation && <div className={styles.lookup}>
        <div>
          <strong>{offer ? "当前谈判 · 盐田 → 洛杉矶 · 1 × 40HQ" : "教学参考 · 仅可复制"}</strong>
          <p className="muted">切换术语只作对照，不更改谈判事实。</p>
          <p lang="en">{question}</p>
        </div>
        <div className={styles.moduleTools}>
          {offer && !copyOnly && <Button size="sm" onClick={adopt}>采纳补问到谈判草稿</Button>}
          <Button size="sm" variant="secondary" onClick={async () => {
            try { await navigator.clipboard.writeText(question); setNotice("已复制补问。"); }
            catch { setNotice("复制不可用，请手动选取上方英文。"); }
          }}>复制补问</Button>
          <Button size="sm" variant="secondary" onClick={() => select("negotiation")}>返回谈判草稿</Button>
        </div>
        {notice && <p role="status">{notice}</p>}
      </div>}
      {showIncoterms && <div hidden={fromNegotiation}><IncotermsWorkspace active={mode === "incoterms" && !fromNegotiation} /></div>}
      {fromNegotiation && <IncotermsWorkspace active={mode === "incoterms"} lookup />}
    </section>
  </>;
}
