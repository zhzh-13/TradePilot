import { ChevronDown, ExternalLink } from "lucide-react";
import type { PublicCompliance } from "@/lib/compliance-kb";
import { findingFingerprint, type Precheck } from "@/lib/rules/compliance-precheck";
import type { InquiryAnalysis } from "@/shared/schema";
import styles from "./risk-evidence.module.css";

export function RiskEvidence({ analysis, check, entries }: {
  analysis: InquiryAnalysis; check: Precheck; entries: PublicCompliance[];
}) {
  if (!check.findings.length) return null;
  const findings = [...check.findings].sort((a, b) => Number(b.priority === "high") - Number(a.priority === "high"));
  const items = analysis.cargo_items ?? check.cargo_items;
  return <div className={styles.list}>
    {findings.map(finding => {
      const item = items.find(row => finding.item_ids?.includes(row.item_key ?? row.line_id));
      const scope = finding.id === "TP-R13" && finding.refs.includes("US-11");
      const radio = finding.id === "TP-R15" && finding.group === "美国进口";
      const references = entries.filter(entry => finding.refs.includes(entry.id));
      return <details key={findingFingerprint(check.inquiryId, finding)} data-priority={finding.priority}
        onToggle={event => {
          const row = event.currentTarget;
          if (row.open) row.scrollIntoView({ block: "nearest" });
        }}>
        <summary>
          <b>{item?.line_id ?? finding.group}</b>
          <span>{scope ? "挤压铝型材双反适用范围待复核" : radio ? "遥控器射频与 FCC 授权待核" : finding.title}</span>
          <strong>{scope && item ? `看 ${item.line_id} 依据` : "看依据"}<ChevronDown size={15} aria-hidden="true" /></strong>
        </summary>
        <div className={styles.body}>
          {finding.evidence.map(({ label, quote }, index) => <blockquote key={index}>
            <small>{label}</small>{quote}
          </blockquote>)}
          <p><b>需补证</b>　{finding.next}</p>
          <p>{scope ? "请进口方或报关代理对照合金成分、加工状态及成品套件排除条件复核双反适用范围。进口税费待核。" : finding.reason}</p>
          {references.map(entry => <div className={styles.source} key={entry.id}>
            <b>{entry.kind === "policy" ? "官方政策依据" : "相关裁定"} · {entry.agency}</b>
            <p>{entry.title} · {entry.citation ?? entry.id}</p>
            {entry.official_sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">
              {source.label}<ExternalLink size={13} aria-hidden="true" />
            </a>)}
          </div>)}
          {!references.length && <p className="muted">本项暂无匹配的公开依据，请向{finding.owner}核实。</p>}
        </div>
      </details>;
    })}
  </div>;
}
