import type { ZhihuAnchor } from "./seed-data";

export const cardGroups = {
  询盘与条款: ["dates-imperial", "inquiry-extraction-anti-pitfalls", "inquiry-reply-golden-checklist", "fob-vs-fca", "kb-incoterms-2020-matrix", "kb-incoterms-nonstandard-fees"],
  商务与报价: ["sourcing-privacy", "first-shipment-approval", "external-rate-intake", "gri-pss-gate-in-rule"],
  海运与履约: ["ocean-cutoff-vgm-si-cy", "la-lb-free-dd", "fcl-lcl-break-even", "hbl-mbl-release", "pierpass-tmf-chassis-split", "planned-and-actual-milestones"],
  空运操作: ["air-chargeable-weight", "air-battery-magnetism", "nyc-arrival-airport"],
  美线合规: ["isf-10-plus-2", "fcc-wireless", "section-301-hts", "ams-manifest-24h", "us-customs-exam-cet-vacis", "trade-us-ior", "trade-us-shared", "trade-us-ofac", "trade-us-uflpa", "trade-us-value"],
  中国出口: ["trade-cn-duty", "trade-cn-dual", "trade-cn-hs", "trade-cn-description", "trade-cn-end-use", "trade-cn-aeo"],
  欧洲合规: ["trade-eu-ics2", "trade-eu-mrn", "trade-eu-ens", "trade-eu-cbam", "trade-eu-data"],
  业务风险: ["trade-risk-ddp", "trade-risk-export", "trade-risk-low", "trade-risk-vague", "trade-risk-borrow", "trade-risk-later"],
  执法案例: ["trade-case-pegasus", "trade-case-fracht", "trade-case-key"],
  港航代码速查: ["kb-ocean-carriers-top20", "kb-airlines-cargo-40", "kb-airports-cn-us-eu", "kb-airports-asia-me-global", "kb-seaports-global-clusters"],
};

export const topicGroups = {
  询盘与条款: ["ambiguous_date", "imperial_units", "incoterm", "terminals", "first_reply"],
  商务与报价: ["own_advantage", "external_partner", "external_sourcing", "cost_approval", "external-rate-intake"],
  海运与履约: ["ocean-cutoff-vgm-si-cy", "la-lb-free-dd", "fcl-lcl-break-even", "hbl-mbl-release", "pierpass-tmf-chassis-split", "gri-pss-gate-in-rule"],
  空运操作: ["air_chargeable_weight", "battery_magnetism", "jfk_motor", "jfk_remote"],
  美线合规: ["fcc", "isf", "section-301-hts", "ams-manifest-24h", "us-customs-exam-cet-vacis"],
  邮件与收款风险: ["free_mail_impersonation", "reply_to_mismatch", "suspicious_link", "payment_change_pressure"],
};

const questions: Record<string, string> = {
  ambiguous_date: "月和日的顺序不明确，怎么确认货好日？",
  imperial_units: "磅和立方英尺怎么换算？",
  fcc: "无线产品要核对哪些 FCC 资料？",
  isf: "ISF 10+2 由谁申报，什么时候交？",
  incoterm: "贸易条款里的交货点怎么确认？",
  terminals: "如何核对起运港和目的港？",
  air_chargeable_weight: "空运计费重怎么算？",
  battery_magnetism: "带电或带磁货物要准备哪些资料？",
  own_advantage: "走优势直配，报价前先确认什么？",
  external_partner: "同行运价和舱位怎么二次确认？",
  external_sourcing: "向同行询价时怎么保护客户信息？",
  cost_approval: "首单成本价怎么申请特批？",
};

export function topicTitle(anchor: ZhihuAnchor) {
  return questions[anchor.id] ?? anchor.aliases[0];
}

export function matchesTopic(anchor: ZhihuAnchor, search: string) {
  const text = [topicTitle(anchor), ...anchor.aliases, anchor.query].join(" ").toLowerCase();
  return search.trim().toLowerCase().split(/\s+/).every(word => text.includes(word));
}
