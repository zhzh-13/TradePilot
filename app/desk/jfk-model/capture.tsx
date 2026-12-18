"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { getUserAiConfig, getUserAiHeaders, subscribeUserAiConfig } from "@/lib/client-ai";
import layout from "../layout.module.css";

type Receipt = { model: string; receivedAt: string };
type Pair = { mail: Receipt; packing: Receipt };

export function Capture({ initial }: { initial?: Pair }) {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState("");

  useEffect(() => {
    const check = () => {
      const { apiKey, model, baseUrl } = getUserAiConfig();
      setReady(Boolean(apiKey.trim() && model.trim() && baseUrl.trim()));
    };
    check();
    return subscribeUserAiConfig(check);
  }, []);

  async function capture() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { apiKey, baseUrl, model } = getUserAiConfig();
      const response = await fetch("/api/desk/jfk-model", { method: "POST", headers: getUserAiHeaders({ apiKey, baseUrl, model }) });
      const data = await response.json();
      if (!response.ok || !data.saved) setError(data.error ?? "录入未完成。");
      else setSaved({ mail: data.mail, packing: data.packing });
    } catch {
      setError("录入请求未完成。请刷新检查保存状态，再决定是否重试。");
    } finally { setBusy(false); }
  }

  return <div className={layout.page}>
    <section className="panel" style={{ display: "grid", gap: 14, padding: 24, maxWidth: 720, margin: "16px auto" }}>
      <h1>JFK 两阶段模型记录</h1>
      <ol style={{ marginInlineStart: 20 }}>
        <li>点击页顶「API 设置」，选择文本模型并填写服务地址、模型名和个人 API Key。点「保存生效」。</li>
        <li>点击下方按钮。程序从本机读取原件，只将核对后的脱敏运输字段交给模型，分别解析仅邮件和邮件加箱单。</li>
        <li>看到两个阶段保存后，返回询盘工作台，用原件验证复用。</li>
      </ol>
      <div><Button onClick={() => void capture()} disabled={!ready || busy}>
        {busy ? "正在录入两阶段…" : saved ? "重新录入两阶段" : "录入两阶段模型记录"}
      </Button></div>
      {!ready && <p className="muted">等待保存本机文本模型设置。</p>}
      {error && <p role="alert" className="error-text">{error}</p>}
      {saved && <div role="status">
        <p><strong>仅邮件已保存</strong> · {saved.mail.model} · <time>{saved.mail.receivedAt}</time></p>
        <p><strong>邮件加箱单已保存</strong> · {saved.packing.model} · <time>{saved.packing.receivedAt}</time></p>
      </div>}
      <Link className="inline-action" href="/desk">返回询盘工作台</Link>
    </section>
  </div>;
}
