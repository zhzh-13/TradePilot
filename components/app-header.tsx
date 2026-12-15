"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Archive, BookOpen, FlaskConical, Inbox, Radio, RotateCcw, Route } from "lucide-react";
import { Badge, Button, Dialog } from "@/components/ui";
import { ApiSettings } from "@/components/api-settings";
import { ZhihuLoginControl } from "@/components/zhihu-login-control";
import { resetDemoState, useLocalAssets } from "@/lib/local-store";
import { modeEvent, type RunMode } from "@/lib/run-mode";

const links = [
  { path: "/desk", label: "询盘工作台", shortLabel: "询盘", icon: Inbox },
  { path: "/simulator", label: "出海实战沙盘", shortLabel: "沙盘", icon: FlaskConical },
  { path: "/hub", label: "知识与外部资源库", shortLabel: "资源库", icon: BookOpen },
  { path: "/timeline", label: "履约时间线", shortLabel: "履约", icon: Route },
];

export function AppHeader() {
  const path = usePathname();
  const home = path === "/";
  const [scrolled, setScrolled] = useState(false);
  const { externalRoutes, knowledgeCards, orders } = useLocalAssets();
  const [configured, setConfigured] = useState({ llm: false, zhihu: false });
  const [observed, setObserved] = useState<Partial<Record<"llm" | "zhihu", RunMode>>>({});
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState("");
  const live = (observed.llm ? observed.llm === "live" : configured.llm)
    && (observed.zhihu ? observed.zhihu === "live" : configured.zhihu);
  const total = externalRoutes.length + knowledgeCards.length + orders.length;

  function closeAssets() {
    setOpen(false);
    setConfirmReset(false);
    setError("");
  }

  async function clearAssets() {
    setResetting(true);
    setError("");
    try {
      await resetDemoState();
      closeAssets();
    } catch {
      setError("未完成本地资产清空。请检查浏览器存储权限后重试。");
    } finally {
      setResetting(false);
    }
  }

  useEffect(() => {
    if (!home) return;
    const update = () => setScrolled(window.scrollY > 24);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [home]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/mode", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((value) => {
        if (value) setConfigured({ llm: value.llm === true, zhihu: value.zhihu === true });
      })
      .catch(() => {});
    const update = (event: Event) => {
      const { service, mode } = (event as CustomEvent<{ service: "llm" | "zhihu"; mode: RunMode }>).detail;
      setObserved((current) => ({ ...current, [service]: mode }));
    };
    window.addEventListener(modeEvent, update);
    return () => {
      controller.abort();
      window.removeEventListener(modeEvent, update);
    };
  }, []);

  return (
    <header className="topbar" data-home={home || undefined} data-scrolled={home && scrolled || undefined}>
      <a href="#main-content" className="skip-link">跳转到工作区</a>
      <div className="header-inner">
        <Link className="brand" href="/" prefetch={false} aria-label="TradePilot 贸航首页">
          <Image className="brand-mark" src="/assets/tradepilot.png" alt="" width={34} height={34} unoptimized />
          <b>TradePilot</b><span className="brand-cn">贸航</span>
        </Link>
        <nav className="main-nav" aria-label="主导航">
          {links.map(({ path: href, label, shortLabel, icon: Icon }) => (
            <Link key={href} href={href} aria-label={label}
              aria-current={path === href ? "page" : path.startsWith(href + "/") ? "location" : undefined}>
              <Icon size={16} aria-hidden="true" /><span className="nav-label">{label}</span>
              <span className="nav-short-label" aria-hidden="true">{shortLabel}</span>
            </Link>
          ))}
        </nav>
        <div className="header-controls">
          <Badge className="mode-badge" tone={live ? "accent" : "warning"}>
            <Radio size={13} aria-hidden="true" /><span>{live ? "Live" : "Demo"}<span className="mode-suffix"> Mode</span></span>
          </Badge>
          <ApiSettings />
          <button className="asset-trigger" type="button" aria-haspopup="dialog" title="本地资产" onClick={() => { setError(""); setOpen(true); }}>
            <Archive size={15} /><span>本地资产</span><strong>{total}</strong>
          </button>
          <ZhihuLoginControl />
        </div>
      </div>
      <Dialog open={open} onClose={() => { if (!resetting) closeAssets(); }} title="本地资产">
        <dl className="asset-detail">
          <div><dt>外部航线</dt><dd>{externalRoutes.length}</dd></div>
          <div><dt>复盘知识卡</dt><dd>{knowledgeCards.length}</dd></div>
          <div><dt>演示订单</dt><dd>{orders.length}</dd></div>
        </dl>
        {error && <p className="error-text" role="alert">{error}</p>}
        {confirmReset ? <>
          <p>将清除 {externalRoutes.length} 条外部航线、{knowledgeCards.length} 张复盘卡、{orders.length} 票订单及本浏览器保存的全部履约凭证文件。</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" autoFocus disabled={resetting} onClick={() => { setConfirmReset(false); setError(""); }}>取消</Button>
            <Button variant="danger" disabled={resetting} onClick={() => void clearAssets()}>{resetting ? "清空中…" : "确认清空"}</Button>
          </div>
        </> : <Button variant="danger" onClick={() => setConfirmReset(true)}><RotateCcw size={15} />重置演示资产</Button>}
      </Dialog>
    </header>
  );
}
