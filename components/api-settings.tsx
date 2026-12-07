"use client";

import { useEffect, useRef, useState } from "react";
import { PlugZap, Save, Settings2, Trash2 } from "lucide-react";
import {
  applyZhipuVisionPresetConfig, effectiveVisionOrigin, emptyUserAiConfig, getUserAiConfig, getUserAiHeaders,
  saveUserAiConfig, subscribeUserAiConfig, updateTextBaseUrlConfig, updateVisionBaseUrlConfig, visionOrigin, type UserAiConfig,
} from "@/lib/client-ai";
import { Button, Dialog, Input } from "@/components/ui";
import { MascotBadge } from "@/components/mascot-badge";

const PROVIDERS = [
  ["DeepSeek", "https://api.deepseek.com/v1", "deepseek-flash"],
  ["OpenAI", "https://api.openai.com/v1", "gpt-4o-mini"],
  ["通义千问", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-plus"],
  ["智谱 GLM", "https://open.bigmodel.cn/api/paas/v4", "glm-4-flash"],
  ["Moonshot", "https://api.moonshot.cn/v1", "moonshot-v1-8k"],
  ["自定义", "", ""],
] as const;

export function ApiSettings() {
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState(emptyUserAiConfig);
  const [hasKey, setHasKey] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState("自定义");
  const textKeyOrigin = useRef("");
  const visionKeyOrigin = useRef("");

  useEffect(() => {
    const sync = () => setHasKey(Boolean(getUserAiConfig().apiKey.trim()));
    sync();
    return subscribeUserAiConfig(sync);
  }, []);

  function openSettings() {
    const saved = getUserAiConfig();
    setConfig(saved);
    textKeyOrigin.current = visionOrigin(saved.baseUrl);
    visionKeyOrigin.current = saved.visionApiKey?.trim() ? effectiveVisionOrigin(saved) : "";
    setProvider(PROVIDERS.find(([, baseUrl, model]) => baseUrl === saved.baseUrl && model === saved.model)?.[0] ?? "自定义");
    setStatus("");
    setOpen(true);
  }

  function changeTextBaseUrl(baseUrl: string, presetModel?: string) {
    const updated = updateTextBaseUrlConfig(config, baseUrl, textKeyOrigin.current);
    textKeyOrigin.current = updated.boundOrigin;
    const nextOrigin = visionOrigin(baseUrl);
    const clearVisionKey = !config.visionBaseUrl?.trim() && Boolean(config.visionApiKey?.trim())
      && Boolean(visionKeyOrigin.current) && Boolean(nextOrigin) && nextOrigin !== visionKeyOrigin.current;
    if (clearVisionKey) visionKeyOrigin.current = nextOrigin;
    setConfig({
      ...updated.config,
      ...(presetModel !== undefined && {
        model: presetModel,
        ...(config.visionBaseUrl?.trim() ? {} : { visionModel: "" }),
      }),
      ...(clearVisionKey && { visionApiKey: "" }),
    });
    const cleared = [updated.clearedKey && "文本", clearVisionKey && "视觉"].filter(Boolean).join("和");
    if (cleared) setStatus("服务商地址已切换，已清除旧" + cleared + " API Key，请重新填写。");
  }

  function update(field: keyof UserAiConfig, value: string) {
    if (field === "visionBaseUrl") {
      const updated = updateVisionBaseUrlConfig(config, value, visionKeyOrigin.current);
      visionKeyOrigin.current = updated.boundOrigin;
      setConfig(updated.config);
      if (updated.clearedKey) setStatus("视觉服务地址已切换域名，已清除旧视觉 API Key，请重新填写并保存。");
      return;
    }
    if (field === "visionApiKey") {
      if (value.trim()) {
        const origin = effectiveVisionOrigin(config);
        if (origin) visionKeyOrigin.current = origin;
      } else {
        visionKeyOrigin.current = "";
      }
      setConfig({ ...config, visionApiKey: value });
      return;
    }
    if (field === "baseUrl") {
      setProvider("自定义");
      changeTextBaseUrl(value);
      return;
    }
    if (field === "apiKey") textKeyOrigin.current = visionOrigin(config.baseUrl) || textKeyOrigin.current;
    setConfig({ ...config, [field]: value });
    if (field !== "apiKey" && field !== "visionModel") setProvider("自定义");
  }

  function selectProvider(name: string) {
    const selected = PROVIDERS.find(([label]) => label === name);
    if (!selected) return;
    const [, baseUrl, model] = selected;
    setProvider(name);
    changeTextBaseUrl(baseUrl, model);
  }

  async function testConnection() {
    setBusy(true);
    setStatus("正在测试连接…");
    try {
      const response = await fetch("/api/ai/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getUserAiHeaders(config) },
        body: JSON.stringify({ action: "test" }),
      });
      const result = await response.json().catch(() => null);
      if (result?.ok) {
        setStatus(`连接成功 · ${result.source === "byok" ? "自带 Key" : "内置服务"} · ${result.model} · ${result.latencyMs}ms`);
      } else {
        setStatus(result?.error || "连接失败。");
      }
    } catch {
      setStatus("连接失败，请检查网络或配置。");
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const next = {
      baseUrl: config.baseUrl.trim(),
      model: config.model.trim(),
      apiKey: config.apiKey.trim(),
      visionModel: config.visionModel?.trim() ?? "",
      visionBaseUrl: config.visionBaseUrl?.trim() ?? "",
      visionApiKey: config.visionApiKey?.trim() ?? "",
    };
    const nextEffective = effectiveVisionOrigin(next);
    const originChanged = Boolean(next.visionApiKey) && Boolean(visionKeyOrigin.current)
      && nextEffective !== visionKeyOrigin.current;
    if (originChanged) next.visionApiKey = "";
    if (!next.baseUrl || !next.model || !next.apiKey) {
      setStatus(`请填写${!next.baseUrl ? " Base URL" : !next.model ? " Model" : " API Key"}。`);
      return;
    }
    const textOrigin = visionOrigin(next.baseUrl);
    if (!textOrigin) {
      setStatus("请填写有效的 Base URL。");
      return;
    }
    try {
      saveUserAiConfig(next);
      setConfig(next);
      textKeyOrigin.current = textOrigin;
      visionKeyOrigin.current = next.visionApiKey ? nextEffective : "";
      setStatus(originChanged
        ? "已保存配置；检测到视觉服务商域名已切换，已自动清除旧视觉 Key。"
        : "已保存自带配置。");
    } catch {
      setStatus("浏览器未允许保存 API 设置。");
    }
  }

  function applyZhipuVisionPreset() {
    const updated = applyZhipuVisionPresetConfig(config, visionKeyOrigin.current);
    visionKeyOrigin.current = updated.boundOrigin;
    setConfig(updated.config);
    setStatus(updated.clearedKey
      ? "已填入智谱免费视觉预设（glm-4v-flash）并清除原服务商视觉 Key，请粘贴智谱 API Key 后保存生效。"
      : "已填入智谱免费视觉预设（glm-4v-flash），再粘贴智谱 API Key 并点保存生效即可解析图片。");
  }

  function clear() {
    try {
      saveUserAiConfig(null);
      setConfig(emptyUserAiConfig);
      textKeyOrigin.current = "";
      visionKeyOrigin.current = "";
      setProvider("自定义");
      setStatus("已清除，恢复默认服务端配置。");
    } catch {
      setStatus("浏览器未允许清除 API 设置。");
    }
  }

  return <>
    <Button variant="secondary" size="sm" className="api-settings-trigger" aria-haspopup="dialog" aria-label={hasKey ? "API 设置（已配置自带 Key）" : "API 设置"} onClick={openSettings}>
      <Settings2 size={15} aria-hidden="true" /><span>API 设置</span><span className="api-status-dot" data-configured={hasKey || undefined} aria-hidden="true" />
    </Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="API 设置">
      <div className="api-guide">
        <MascotBadge pose={status.startsWith("连接成功") ? "cheer" : "wave"} size="md"
          bubble="Key 只保存在当前浏览器，请求时由服务端转发，服务端不留存。" />
        <p><strong>3 步接入</strong></p>
        <ol>
          <li>选择或填写你的服务商。</li>
          <li>粘贴该服务商的 API Key。</li>
          <li>点测试连接并保存。</li>
        </ol>
      </div>
      <div className="api-settings-form">
        <label htmlFor="api-provider">服务商</label>
        <select id="api-provider" className="input" value={provider} onChange={(event) => selectProvider(event.target.value)}>
          {PROVIDERS.map(([name]) => <option key={name}>{name}</option>)}
        </select>
        <label htmlFor="api-base-url">Base URL</label>
        <Input id="api-base-url" value={config.baseUrl} onChange={(event) => update("baseUrl", event.target.value)} placeholder="https://api.example.com/v1" autoComplete="url" />
        <label htmlFor="api-model">Model</label>
        <Input id="api-model" value={config.model} onChange={(event) => update("model", event.target.value)} placeholder="model-name" />
        <label htmlFor="api-vision-model">视觉模型（可选，用于图片附件）</label>
        <Input id="api-vision-model" value={config.visionModel ?? ""} onChange={(event) => update("visionModel", event.target.value)} placeholder="如 qwen-vl-plus / glm-4v-flash / gpt-4o-mini（纯扫描 PDF 请手工补录）" />
        <label htmlFor="api-key">API Key</label>
        <Input id="api-key" type="password" value={config.apiKey} onChange={(event) => update("apiKey", event.target.value)} placeholder="sk-..." autoComplete="off" />
        <label htmlFor="api-vision-base-url">独立视觉 Base URL（主模型为 DeepSeek 等纯文本时可选）</label>
        <Input id="api-vision-base-url" value={config.visionBaseUrl ?? ""} onChange={(event) => update("visionBaseUrl", event.target.value)} placeholder="留空复用主服务商；如 https://open.bigmodel.cn/api/paas/v4" autoComplete="url" />
        <label htmlFor="api-vision-key">独立视觉 API Key（跨服务商时填写）</label>
        <Input id="api-vision-key" type="password" value={config.visionApiKey ?? ""} onChange={(event) => update("visionApiKey", event.target.value)} placeholder="留空复用主 Key；填对应视觉服务商 Key" autoComplete="off" />
      </div>
      <div className="api-settings-actions">
        <Button variant="secondary" size="sm" disabled={busy} onClick={testConnection}><PlugZap size={14} />测试连接</Button>
        <Button variant="secondary" size="sm" disabled={busy} onClick={applyZhipuVisionPreset}>一键填智谱免费视觉</Button>
        <Button size="sm" disabled={busy} onClick={save}><Save size={14} />保存生效</Button>
        <Button variant="danger" size="sm" disabled={busy} onClick={clear}><Trash2 size={14} />清除恢复默认</Button>
      </div>
      <p className="api-status" role="status" aria-live="polite">{status}</p>
    </Dialog>
  </>;
}
