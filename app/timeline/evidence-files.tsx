"use client";

import { FileText, Paperclip, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { EVIDENCE_ACCEPT, evidenceChanged, getEvidenceDocuments, saveWithEvidence, type EvidenceDocument } from "@/lib/timeline-evidence";
import styles from "./timeline.module.css";

export function EvidencePicker({ file, pick, disabled }: { file: File | null; pick: (file: File | null) => void; disabled: boolean }) {
  const help = useId();
  const input = useRef<HTMLInputElement>(null);
  return <div className={styles.localFile}>
    <label className={styles.formField}>
      <span><Paperclip size={15} aria-hidden="true" /> 选择凭证文件（可选）</span>
      <input ref={input} type="file" className="input" accept={EVIDENCE_ACCEPT} aria-describedby={help} disabled={disabled}
        onChange={event => {
          const selected = event.currentTarget.files?.[0];
          if (selected) pick(selected);
        }} />
    </label>
    <p id={help} className="muted">PDF、JPG 或 PNG，单个不超过 5 MB。点击保存后仅在此浏览器留存，不上传服务器或发送给客户。</p>
    {file && <div className={styles.localFileItem}>
      <span><FileText size={15} aria-hidden="true" /> {file.name}</span>
      <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => { if (input.current) input.current.value = ""; pick(null); }}>
        <X size={14} aria-hidden="true" /> 移除待上传
      </Button>
    </div>}
  </div>;
}

function FileLinks({ item }: { item: EvidenceDocument }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const local = URL.createObjectURL(item.blob);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [item.blob]);
  return <li className={styles.localFileItem}>
    <span><FileText size={15} aria-hidden="true" /> {item.title} · {Math.max(1, Math.ceil(item.bytes / 1024))} KB</span>
    {url && <div>
      <a href={url} target="_blank" rel="noopener noreferrer" aria-label={"查看凭证文件 " + item.title}>预览</a>
      <a href={url} download={item.title} aria-label={"下载 " + item.title}>下载</a>
    </div>}
  </li>;
}

export function EvidenceFiles({ scope, supplement = false, isCurrent }: { scope: string; supplement?: boolean; isCurrent?: () => boolean }) {
  const [documents, setDocuments] = useState<EvidenceDocument[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    let cancelled = false;
    let version = 0;
    function refresh(event?: Event) {
      if (event && (event as CustomEvent).detail !== scope) return;
      const request = ++version;
      void getEvidenceDocuments(scope).then(
        files => { if (!cancelled && request === version) setDocuments(files); },
        () => { if (!cancelled && request === version) setError("本地附件暂无法读取。"); },
      );
    }
    refresh();
    window.addEventListener(evidenceChanged, refresh);
    return () => { cancelled = true; window.removeEventListener(evidenceChanged, refresh); };
  }, [scope]);
  async function save() {
    if (!file || active.current) return;
    active.current = true; setBusy(true); setError("");
    const stillCurrent = () => {
      if (isCurrent && !isCurrent()) throw new RangeError("该凭证记录已变更，请刷新后重新选择。");
    };
    try {
      stillCurrent();
      await saveWithEvidence(file, scope, stillCurrent);
      setFile(null); setAdding(false);
    } catch (cause) {
      setError(cause instanceof RangeError ? cause.message : "凭证未保存，请重试。");
    } finally { active.current = false; setBusy(false); }
  }
  return <>
    {documents.length > 0 && <details className={styles.localDocList}>
      <summary>本地附件（{documents.length}）</summary>
      <ul>{documents.map(item => <FileLinks item={item} key={item.id} />)}</ul>
    </details>}
    {supplement && <div className={styles.supplement}>
      {!adding && <Button size="sm" variant="secondary" type="button" onClick={() => { setAdding(true); setError(""); }}>补传凭证文件</Button>}
      {adding && <>
        <EvidencePicker file={file} pick={next => { setFile(next); setError(""); }} disabled={busy} />
        <Button size="sm" type="button" disabled={!file || busy} onClick={() => void save()}>{busy ? "保存中…" : "保存凭证文件"}</Button>
        <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => { setAdding(false); setFile(null); setError(""); }}>取消</Button>
      </>}
    </div>}
    {error && <p className="muted" role="status">{error}</p>}
  </>;
}
