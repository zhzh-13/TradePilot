import Link from "next/link";
import { ArrowRight, BookMarked, CalendarDays, ChevronRight, ListTree, MessageSquareText, Radio, Scale, Search, Ship } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge, Input, Tabs } from "@/components/ui";
import { matchesTopic, topicGroups, topicTitle } from "@/lib/knowledge-index";
import type { ZhihuAnchor } from "@/lib/seed-data";
import type { InquiryAnalysis } from "@/shared/schema";
import styles from "./workspace.module.css";

const icons: Record<string, typeof Ship> = {
  ambiguous_date: CalendarDays, imperial_units: Scale, fcc: Radio, incoterm: Ship,
};

export function TopicIndex({ anchors, suggested, analysis, onOpen, children }: {
  anchors: ZhihuAnchor[];
  suggested: ZhihuAnchor[];
  analysis?: InquiryAnalysis;
  onOpen: (id: string) => void;
  children: ReactNode;
}) {
  const [scope, setScope] = useState("related");
  const [search, setSearch] = useState("");
  const related = analysis && scope === "related";
  const shown = (related ? suggested : anchors).filter(anchor => matchesTopic(anchor, search));
  const cards = new Set(suggested.map(anchor => anchor.card_id).filter(Boolean));
  return <>
    <div className={styles.indexHead}>
      <h3><ListTree size={17} />话题索引</h3>
      {analysis && <Tabs label="话题范围" value={scope} onChange={setScope} items={[
        { value: "related", label: `本票相关 ${suggested.length}` },
        { value: "all", label: `全部话题 ${anchors.length}` },
      ]} />}
      <label><Search size={16} /><Input type="search" aria-label="搜索话题" placeholder="搜索话题、英文缩写或关键词"
        value={search} onChange={event => setSearch(event.target.value)} /></label>
    </div>
    <div className={styles.scroll} key={scope}>
      <div className={styles.topicList}>
        {!shown.length && <p className="muted">{related ? "暂无匹配话题，可切换到全部话题。" : "没有匹配的话题，请更换关键词。"}</p>}
        {related ? shown.map(anchor => {
          const Icon = icons[anchor.id] ?? MessageSquareText;
          const evidence = analysis.warnings.find(item => item.code === anchor.id)?.evidence_text
            ?? (anchor.id === "incoterm" ? analysis.incoterm?.evidence_text : undefined);
          return <button className={styles.question} key={anchor.id} onClick={() => onOpen(anchor.id)}>
            <Icon size={19} /><span><strong>{topicTitle(anchor)}</strong>
              <small>{anchor.aliases[0]}{evidence && " · " + evidence}</small></span><ChevronRight size={16} />
          </button>;
        }) : Object.entries(topicGroups).map(([name, ids], index) => {
          const group = shown.filter(anchor => ids.includes(anchor.id));
          return group.length > 0 && <details key={name + search} open={!!search.trim() || index === 0}>
            <summary>{name}<span>{group.length}</span></summary>
            {group.map(anchor => <button key={anchor.id} onClick={() => onOpen(anchor.id)}>
              {anchor.aliases[0]}{suggested.includes(anchor) && <Badge tone="info">本票相关</Badge>}
            </button>)}
          </details>;
        })}
        {!search.trim() && children}
      </div>
    </div>
    <div className={styles.foot}>
      <strong><BookMarked size={16} />关联知识卡 {cards.size}</strong>
      <Link href="/hub?view=cards#categories" className="inline-action">按分类查看 <ArrowRight size={14} /></Link>
    </div>
  </>;
}
