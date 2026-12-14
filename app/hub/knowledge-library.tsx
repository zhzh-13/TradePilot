import Link from "next/link";
import { ArrowLeft, ArrowUpRight, BookOpen, ChevronRight, ExternalLink, Globe, Library, ListTree, MessageSquareText, NotebookPen, Plane, ReceiptText, ShieldCheck, Ship } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, Card } from "@/components/ui";
import { resolveZhihuSnippetZh, ZhihuResults } from "@/components/zhihu-results";
import { insertChineseSnippet, insertEnglishSnippet, readDeskSession, writeDeskSession, type ReplyDraft } from "@/lib/desk-draft";
import { cardGroups, topicTitle } from "@/lib/knowledge-index";
import type { ZhihuAnchor } from "@/lib/seed-data";
import type { KnowledgeCard } from "@/shared/schema";
import css from "./hub.module.css";

export function CardSources({ card }: { card: KnowledgeCard }) {
  return <>
    {card.official_url && <a className="inline-action" href={card.official_url} target="_blank" rel="noreferrer">官方来源 <ExternalLink size={13} /></a>}
    {card.zhihu_url && <a className="inline-action" href={card.zhihu_url} target="_blank" rel="noreferrer">{card.zhihu_url.includes("/search?") ? "知乎搜索" : "知乎经验"} <ExternalLink size={13} /></a>}
  </>;
}

export function CardExperience({ anchor }: { anchor: ZhihuAnchor }) {
  const [draft, setDraft] = useState<ReplyDraft | null>(null);
  useEffect(() => setDraft(readDeskSession()?.draft ?? null), []);
  return <ZhihuResults key={anchor.id} anchor={anchor} canAdopt={draft !== null}
    draft={draft} onAdopt={(snippetEn, snippetZh) => {
      const session = readDeskSession();
      if (!session?.draft) return "当前没有双语草稿，请先在工作台解析询盘。";
      const updatedDraft = {
        en: insertEnglishSnippet(session.draft.en, snippetEn),
        zh: insertChineseSnippet(session.draft.zh, resolveZhihuSnippetZh(anchor, snippetZh)),
      };
      if (!writeDeskSession({ ...session, draft: updatedDraft })) return "当前浏览器无法保存草稿，请在工作台采纳。";
      setDraft(updatedDraft);
      return "已写入工作台的双语草稿。";
    }} />;
}

const groupIcons: Record<keyof typeof cardGroups, typeof BookOpen> = {
  询盘与条款: MessageSquareText, 商务与报价: ReceiptText, 海运与履约: Ship, 空运操作: Plane,
  美线合规: ShieldCheck, 中国出口: ShieldCheck, 欧洲合规: Globe, 业务风险: ListTree,
  执法案例: BookOpen, 港航代码速查: Globe,
};

export function KnowledgeLibrary({ cards, anchors, initialCard, searching }: {
  cards: KnowledgeCard[];
  anchors: ZhihuAnchor[];
  initialCard?: string;
  searching: boolean;
}) {
  const [category, setCategory] = useState<string>();
  const [selection, setSelection] = useState(initialCard);
  const [topic, setTopic] = useState<ZhihuAnchor>();
  const detail = useRef<HTMLDivElement>(null);
  const groups: Record<string, KnowledgeCard[]> = {
    全部知识卡: cards,
    ...Object.fromEntries(Object.entries(cardGroups).map(([name, ids]) =>
      [name, ids.flatMap(id => cards.find(card => card.id === id) ?? [])])),
    内置知识卡: cards.filter(card => card.source_type === "system"),
    我的复盘: cards.filter(card => card.source_type === "user_review"),
  };
  const linked = cards.find(item => item.id === initialCard);
  const linkedGroup = linked?.source_type === "user_review" ? "我的复盘"
    : linked && Object.entries(cardGroups).find(([, ids]) => ids.includes(linked.id))?.[0];
  const selectedGroup = category ?? (searching ? "全部知识卡" : linkedGroup ?? "询盘与条款");
  const visible = groups[selectedGroup];
  const card = visible.find(item => item.id === selection) ?? visible[0];
  const related = card ? anchors.filter(anchor => anchor.card_id === card.id) : [];
  const entry = (name: string, Icon: typeof BookOpen) =>
    <button key={name} aria-pressed={selectedGroup === name} onClick={() => {
      setCategory(name); setSelection(undefined); setTopic(undefined);
    }}><Icon size={16} />{name}<span>{groups[name].length}</span></button>;

  return <div id="categories" className={css.library}>
    <nav className={`panel ${css.categories}`} aria-label="知识卡分类">
      <div className="panel-heading"><h2><ListTree size={17} />知识卡分类</h2></div>
      {entry("全部知识卡", Library)}
      {Object.entries(groupIcons).map(([name, Icon]) => entry(name, Icon))}
      <p className="muted">来源</p>
      {entry("内置知识卡", BookOpen)}
      {entry("我的复盘", NotebookPen)}
    </nav>
    <Card className={css.directory}>
      <div className="panel-heading"><h2>{selectedGroup}</h2><span className="muted">共 {visible.length} 张</span></div>
      <div key={selectedGroup}>
        {!visible.length && <p className="muted" role="status">{searching ? "没有匹配的知识卡。" : "暂无知识卡，可在上方录入。"}</p>}
        {visible.map(item => <button key={item.id} aria-pressed={item === card} onClick={() => {
          setSelection(item.id); setTopic(undefined);
          if (matchMedia("(max-width: 740px)").matches) detail.current?.scrollIntoView({ block: "start" });
        }}>
          <strong>{item.title}</strong><small>{item.summary}</small><ChevronRight size={16} />
        </button>)}
      </div>
    </Card>
    <div className={`panel ${css.reading}`} ref={detail} data-tour-target="hub-knowledge">
      <div className="panel-heading">
        {topic ? <button className="inline-action" onClick={() => setTopic(undefined)}><ArrowLeft size={15} />返回知识卡</button>
          : <h2><BookOpen size={17} />知识卡详情</h2>}
        {card && <Badge tone="info">{card.source_type === "user_review" ? "我的复盘" : "内置知识卡"}</Badge>}
      </div>
      {topic ? <CardExperience anchor={topic} /> : card && <div className={css.article} key={card.id}>
        <h3>{card.title}</h3>
        <div>{[...new Set(card.tags)].map(tag => <Badge key={tag} tone="info">{tag}</Badge>)}</div>
        <section>
          <p>{card.content}</p>
          {card.review_details?.english && <blockquote lang="en">{card.review_details.english}</blockquote>}
          {!!card.review_details?.topics.length && <p className="muted">{card.review_details.topics.join(" · ")}</p>}
        </section>
        {card.tags.includes("出海合规") && <p className="muted">供询盘初筛与培训使用。请按实际交易和出运日期核查官方规则，名单及许可需另行核实。</p>}
        {related.length > 0 && <div><h4>前辈怎么说</h4><Link className="inline-action" href="/desk#topics">话题索引 <ArrowUpRight size={14} /></Link></div>}
        {related.map(anchor => <button key={anchor.id} onClick={() => setTopic(anchor)}>
          {topicTitle(anchor)}<ChevronRight size={15} />
        </button>)}
        <div className={css.sources}>
          <Link className="inline-action" href="/desk"><ArrowLeft size={14} />返回询盘工作台</Link>
          <CardSources card={card} />
        </div>
      </div>}
    </div>
  </div>;
}
