import "server-only";
import { z } from "zod";
import { zhihuAnchors, zhihuCache } from "@/lib/seed-data";
import { ZhihuRefSchema, type ZhihuCacheEntry, type ZhihuRef } from "@/shared/schema";

const playbook = new Map(zhihuCache.map((entry) => [entry.anchor_id, entry]));
const cache = new Map<string, { until: number; refs: ZhihuRef[] }>();
const sourceSchema = ZhihuRefSchema
  .pick({ author: true, summary: true, url: true, adoptable_snippet: true, adoptable_snippet_zh: true })
  .extend({
    adoptable_snippet: ZhihuRefSchema.shape.adoptable_snippet.optional().catch(undefined),
    adoptable_snippet_zh: ZhihuRefSchema.shape.adoptable_snippet_zh.catch(undefined),
  });
const searchResponse = z.object({
  Code: z.literal(0),
  Data: z.object({ Items: z.array(z.object({ Title: z.string(), ContentText: z.string(), AuthorName: z.string(), Url: z.string() })) }),
});
const answerResponse = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});
const usage = { day: "", counts: { search: 0, answer: 0 } };
const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });

type SearchKind = "search" | "answer";
export const isZhihuConfigured = () => Boolean(process.env.ZHIHU_API_KEY?.trim());
const defaultSnippet = "Please confirm the origin, destination, cargo-ready date and packing details so we can check available options.";
const defaultSnippetZh = "请确认起运地、目的地、货好日期和装箱信息，以便我们查询可用的运输方案。";
const topicKeywords = [
  ["isf", /\b(?:isf|10\+2)\b/],
  ["fcc", /\b(?:fcc|wi[\s-]?fi)\b|无线/],
  ["ambiguous_date", /日期|货好|\b(?:mm\/dd|dd\/mm|crd)\b/],
  ["imperial_units", /英制|单位/],
  ["external_sourcing", /外采|同行|商务|\b(?:savannah|ussav)\b/],
  ["cost_approval", /压价|特批|成本|首[单票]/],
  ["air_chargeable_weight", /计费重|泡重|\b(?:cw|1:167)\b/],
  ["battery_magnetism", /电池|磁检|\bun38\.3\b/],
  ["incoterm", /条款|\b(?:fob|fca|incoterms?)\b/],
  ["reply_to_mismatch", /回邮|\breply-to\b/],
  ["payment_change_pressure", /账户|付款|收款|催款/],
] as const;
const normalizeAnchor = (value: string) => value.normalize("NFKC").trim().toLowerCase();
const findTopic = (value: string) => {
  const key = normalizeAnchor(value);
  return topicKeywords.find(([, keywords]) => keywords.test(key))?.[0];
};
const findAnchor = (value: string) => {
  const key = normalizeAnchor(value);
  return zhihuAnchors.find((anchor) =>
    [anchor.id, anchor.query, ...anchor.aliases].some((alias) => normalizeAnchor(alias) === key));
};

function playbookSnippets(entry?: ZhihuCacheEntry) {
  return {
    adoptable_snippet: entry?.adoptable_snippet ?? defaultSnippet,
    adoptable_snippet_zh: entry?.adoptable_snippet_zh ?? defaultSnippetZh,
  };
}

function playbookFields(entry: ZhihuCacheEntry) {
  return {
    summary: entry.senior_summary,
    ...playbookSnippets(entry),
    pitfall_tip: entry.pitfall_tip,
  };
}

function localRefs(anchor: string, query: string, entry?: ZhihuCacheEntry): ZhihuRef[] {
  return [ZhihuRefSchema.parse({
    anchor, author: "TradePilot 知识库", source_type: "local_playbook",
    url: "https://www.zhihu.com/search?type=content&q=" + encodeURIComponent(query),
    ...(entry ? playbookFields(entry) : {
      summary: "先核对起讫地、货好日、货物规格和贸易条款，再对齐报价范围及舱位。",
      ...playbookSnippets(),
    }),
  })];
}

function validRefs(items: unknown[], anchor: string, entry?: ZhihuCacheEntry): ZhihuRef[] {
  return items.flatMap((item) => {
    const ref = sourceSchema.safeParse(item);
    if (!ref.success) return [];
    const { hostname, pathname } = new URL(ref.data.url);
    if (!(hostname === "zhihu.com" || hostname.endsWith(".zhihu.com"))
      || !/^\/(?:question|answer|p|pin|zvideo)\//.test(pathname)) return [];
    const english = ref.data.adoptable_snippet?.trim();
    const chinese = ref.data.adoptable_snippet_zh?.trim();
    const snippets = english && chinese ? { adoptable_snippet: english, adoptable_snippet_zh: chinese } : playbookSnippets(entry);
    return [{
      ...ref.data, anchor, source_type: "zhihu" as const,
      ...snippets,
      ...(entry ? { pitfall_tip: entry.pitfall_tip } : {}),
    }];
  }).slice(0, 5);
}

async function fetchRefs(anchor: string, query: string, kind: SearchKind, entry?: ZhihuCacheEntry) {
  const key = JSON.stringify([kind, anchor, query]);
  const cached = cache.get(key);
  if (cached && cached.until > Date.now()) return cached.refs;
  const today = date.format(new Date());
  if (usage.day !== today) {
    usage.day = today;
    usage.counts = { search: 0, answer: 0 };
  }
  if (usage.counts[kind] >= (kind === "answer" ? 100 : 5000)) return null;
  usage.counts[kind]++;
  try {
    const base = (process.env.ZHIHU_OPENAPI_BASE_URL?.trim() || "https://developer.zhihu.com").replace(/\/+$/, "");
    const searching = kind === "search";
    const url = new URL(base + (searching ? "/api/v1/content/zhihu_search" : "/v1/chat/completions"));
    if (searching) {
      url.searchParams.set("Query", query);
      url.searchParams.set("Count", "5");
    }
    const response = await fetch(url, {
      method: searching ? "GET" : "POST", signal: AbortSignal.timeout(3000), cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.ZHIHU_API_KEY?.trim()}`,
        "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
      },
      body: searching ? undefined : JSON.stringify({
        model: "zhida-agent", stream: false,
        messages: [{
          role: "user",
          content: "基于可溯源的知乎原帖回答货代问题。只返回 JSON 数组，每项含 author（原帖作者）、url（原帖链接）、summary（简短中文摘要）、adoptable_snippet（英文客户确认语句）和 adoptable_snippet_zh（中文客户确认语句）。两种话术均为必填，意思须逐句对应。无来源请返回空数组。\n问题：" + query,
        }],
      }),
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    const snippets = searching
      ? searchResponse.parse(data).Data.Items.map((item) => ({
        author: item.AuthorName,
        summary: (item.ContentText || item.Title).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 420),
        url: item.Url,
      }))
      : z.array(z.unknown()).parse(JSON.parse(
        answerResponse.parse(data).choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""),
      ));
    const refs = validRefs(snippets, anchor, entry);
    if (!refs.length) return null;
    const oldest = cache.keys().next().value;
    if (cache.size >= 128 && oldest) cache.delete(oldest);
    cache.set(key, { until: Date.now() + 15 * 60_000, refs });
    return refs;
  } catch {
    return null;
  }
}

export async function lookupZhihu(anchor: string, query?: string, kind: SearchKind = "search") {
  const configured = findAnchor(anchor) ?? (query ? findAnchor(query) : undefined);
  const searchQuery = query?.trim() || configured?.query || anchor;
  const topic = configured?.id ?? findTopic(searchQuery) ?? findTopic(anchor);
  const entry = topic ? playbook.get(topic) : undefined;
  if (isZhihuConfigured()) {
    const refs = await fetchRefs(anchor, searchQuery, kind, entry)
      ?? (kind === "answer" ? await fetchRefs(anchor, searchQuery, "search", entry) : null);
    if (refs) return { mode: "live" as const, refs };
  }
  return { mode: "demo" as const, refs: localRefs(anchor, searchQuery, entry) };
}
