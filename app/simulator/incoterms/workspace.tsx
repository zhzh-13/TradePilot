"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@/components/ui";
import { COMMON_TERMS, EVENTS, ICC_SOURCE, type RoleId, type Term } from "@/lib/rules/incoterms";
import type { CaseId } from "@/lib/data/incotermsCases";
import { Exercise, FeeList, emptyAttempt, type Attempt } from "./exercise";
import { choices, describe, more, routeFor, samples, type Choice, type Scenario } from "./presentation";
import { RouteChart, TermBasis } from "./route-chart";
import styles from "./workspace.module.css";

export function IncotermsWorkspace({ active, lookup = false }: { active: boolean; lookup?: boolean }) {
  const [term, setTerm] = useState<Term>("FOB");
  const [second, setSecond] = useState<Term | "">("");
  const [otherPlace, setOtherPlace] = useState(false);
  const [scenario, setScenario] = useState<Scenario>("ocean");
  const [practice, setPractice] = useState(false);
  const [attempts, setAttempts] = useState<Partial<Record<CaseId, Attempt>>>({});
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [role, setRole] = useState<RoleId>("all");
  const [filter, setFilter] = useState("all");
  const graph = useRef<HTMLDivElement>(null);
  const route = routeFor(scenario);
  const { sample } = route;
  const attempt = sample && attempts[sample.id] || emptyAttempt;
  const practicing = Boolean(sample && practice && sample.term === term);
  const hidden = practicing && !attempt.result;
  const playingNow = active && playing && step < 5;
  const primary = describe(term, route, otherPlace);
  const rows = [primary, ...(second && !practicing ? [describe(second, route, otherPlace)] : [])];

  useEffect(() => {
    if (!active || step === 5) setPlaying(false);
  }, [active, step]);
  useEffect(() => {
    if (!playingNow) return;
    const timer = window.setInterval(() => setStep(n => Math.min(5, n + 1)), 1650);
    return () => window.clearInterval(timer);
  }, [playingNow]);

  function update(change: Partial<Attempt>) {
    if (sample) setAttempts(current => ({ ...current, [sample.id]: { ...emptyAttempt, ...current[sample.id], ...change } }));
  }
  function jump(index: number) {
    setPlaying(false);
    setStep(index);
  }
  function revealGraph() {
    graph.current?.scrollIntoView({ block: "start" });
    graph.current?.focus({ preventScroll: true });
  }
  function chooseTerm(next: Term) {
    if (next === second) setSecond(term);
    setTerm(next);
    setFilter("all");
  }
  function choose(point: Choice) {
    if (point !== "clarify") jump(Math.round(EVENTS[point].position));
    update({ point, result: undefined });
  }
  function chooseScenario(value: Scenario) {
    const selected = routeFor(value).sample;
    setScenario(value);
    setPractice(!!selected);
    setTerm(selected?.term ?? (value === "air" ? "FCA" : "FOB"));
    setSecond(""); setOtherPlace(false); setFilter("all"); setRole("all");
    jump(0);
  }
  function togglePlay() {
    if (step === 5) setStep(0);
    setPlaying(!playingNow);
  }

  return <div className={styles.workspace}>
    <section className="panel" aria-label="贸易术语沙盘">
      <div className={styles.title}>
        <h2>{route.origin} <ArrowRight size={17} aria-hidden="true" /> {route.destination}
          <small>{route.air ? "空运" : "海运"} · Incoterms® 2020</small>
        </h2>
        {!lookup && <select value={scenario} aria-label="教学路线或案例" onChange={e => chooseScenario(e.target.value as Scenario)}>
          <option value="ocean">通用教学 · 海运</option>
          <option value="air">通用教学 · 空运</option>
          <optgroup label="案例练习（基于真实货盘改编）">
            {samples.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </optgroup>
        </select>}
      </div>
      <div className={styles.body}>
        <div className={styles.controls}>
          <div className={styles.terms} role="group" aria-label="贸易术语" data-tour-target="incoterms-terms">
            {COMMON_TERMS.map(code => <Button key={code} size="sm" variant="secondary" aria-pressed={term === code}
              onClick={() => chooseTerm(code)}>{code}</Button>)}
            <select aria-label="更多术语" value={more.includes(term) ? term : ""} onChange={e => chooseTerm(e.target.value as Term)}>
              <option value="" disabled>更多术语</option>
              {more.map(code => <option key={code}>{code}</option>)}
            </select>
          </div>
          <label className={styles.mobileTerm}>术语
            <select aria-label="选择术语" data-tour-target="incoterms-terms" value={term} onChange={e => chooseTerm(e.target.value as Term)}>
              {choices.map(code => <option key={code}>{code}</option>)}
            </select>
          </label>
          {!practicing && <label>对照
            <select aria-label="对照术语" value={second} onChange={e => setSecond(e.target.value as Term | "")}>
              <option value="">不对照</option>
              {choices.filter(t => t !== term).map(code => <option key={code}>{code}</option>)}
            </select>
          </label>}
          {rows.some(row => row.rule.term === "FCA") && <label>FCA 指定点
            <select value={otherPlace ? "terminal" : "factory"} onChange={e => setOtherPlace(e.target.value === "terminal")}>
              <option value="factory">工厂</option><option value="terminal">外部指定地</option>
            </select>
          </label>}
          {sample && <div className={styles.options} role="group" aria-label="案例模式">
            <Button size="sm" variant="secondary" aria-pressed={!practicing} onClick={() => setPractice(false)}>教学</Button>
            <Button size="sm" variant="secondary" aria-pressed={practicing} onClick={() => { chooseTerm(sample.term); setPractice(true); }}>练习</Button>
          </div>}
        </div>
        {sample && <details className={styles.case} key={sample.id} open={practicing}>
          <summary>{sample.id} · {sample.cargo.name} · 询盘术语 {sample.rawTerm} · {sample.label}</summary>
          <p lang="en">{sample.body}</p><p className="muted">{sample.assumptions}</p>
        </details>}
        <div className={styles.focus} ref={graph} tabIndex={-1}>
          <div className={styles.playback} aria-label="播放控件" data-tour-target="incoterms-playback">
            <div className={styles.options}>
              <Button size="sm" variant="secondary" aria-label="上一步" disabled={!step} onClick={() => jump(step - 1)}>
                <SkipBack size={14} aria-hidden="true" /></Button>
              <Button size="sm" onClick={togglePlay}>
                {playingNow ? <Pause size={15} aria-hidden="true" /> : step === 5
                  ? <RotateCcw size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                {playingNow ? "暂停" : step === 5 ? "重播" : "播放"}
              </Button>
              <Button size="sm" variant="secondary" aria-label="下一步" disabled={step === 5} onClick={() => jump(step + 1)}>
                <SkipForward size={14} aria-hidden="true" /></Button>
            </div>
            <input aria-label="路线进度" aria-valuetext={step + 1 + "/6 " + route.labels[step]}
              type="range" min={0} max={5} step={1} value={step} onPointerDown={() => setPlaying(false)}
              onChange={e => jump(e.target.valueAsNumber)} />
            <span aria-live="polite"><span className={styles.long}>当前步骤 </span><strong>{step + 1}/6</strong> · {route.labels[step]}</span>
          </div>
          <RouteChart route={route} rows={hidden ? [] : rows} step={step} role={role} setRole={setRole}
            jump={i => { jump(i); setFilter("step"); }} choose={hidden ? choose : undefined} answer={attempt.point} />
        </div>
        {!hidden && <div className={styles.bases}>{rows.map(row => <TermBasis key={row.rule.term} row={row} />)}</div>}
        {!hidden && <a className="inline-action" href={ICC_SOURCE} target="_blank" rel="noreferrer">
          <BookOpen size={14} aria-hidden="true" /> ICC 官方规则图</a>}
      </div>
    </section>
    {sample && practicing && <Exercise key={sample.id + ":" + attempt.point} item={sample} attempt={attempt} update={update}
      returnToGraph={revealGraph} />}
    {(!practicing || attempt.result?.details) && <FeeList row={primary} step={step}
      jump={next => { jump(next); revealGraph(); }} filter={filter} setFilter={setFilter} />}
  </div>;
}
