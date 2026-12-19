import type { TourStep } from "./spotlight-tour";

export const tourTitles = {
  desk: "询盘工作台", simulator: "出海实战沙盘", hub: "资源库", timeline: "履约时间线",
};
export type TourRoute = keyof typeof tourTitles;

// Bump a page's version when that guide should be shown again.
const tourVersions: Record<TourRoute, number> = {
  desk: 2, simulator: 2, hub: 2, timeline: 2,
};

export function workspaceTourSeenKey(route: TourRoute) {
  return `tradepilot.tour.${route}.v${tourVersions[route]}.seen`;
}

type Visible = (target: string) => boolean;

function step(target: string, title: string, body: string): TourStep {
  return { target, title, body };
}

function deskSteps(has: Visible) {
  const input = step("desk-inquiry", "询盘原文与测试询盘", "在「测试询盘」选择「JFK 路演询盘（脱敏演示）」自动填入邮件，也可选「手动输入」后粘贴。");
  if (!has("desk-inquiry")) return [];
  if (!has("desk-diagnosis")) return [
    input,
    step("desk-submit", "添加附件并解析", "需要时用「添加附件」补充箱单、邮件或截图。选好回复语气，再点「解析询盘」。"),
    step("desk-routes", "查看示例航线", "解析前也可浏览示例航线，了解可用的运输资源。"),
  ];

  const folded = has("desk-original-toggle");
  const packing = has("desk-packing") || has("desk-demo-packing");
  const hasCargo = has("desk-cargo-link");
  const air = has("desk-weight");
  return [
    input,
    step(folded ? "desk-original-toggle" : has("desk-demo-packing") ? "desk-demo-packing" : "desk-submit",
      packing ? "补入演示箱单并重新解析" : "补件并重新解析",
      (folded ? "先点「查看原文」。" : "") + (packing
        ? "点「补入演示箱单」可加入内置箱单，再点「重新解析」。" : "用「添加附件」补件，再点「重新解析」。")),
    step(hasCargo ? "desk-cargo-link" : air ? "desk-weight" : "desk-diagnosis", "货物与询价及成单诊断",
      (hasCargo ? "点商品行数查看货物明细。" : "核对「货物与询价」及「字段与证据」。") +
      (air ? "通过预估计费重旁的「查相关经验」核对空运计费。" : "") + "展开「评分明细」查看成单诊断依据。"),
    step("desk-compliance-details", "合规核验与补问",
      "点「查看全部核验依据与补问」核对风险、适用依据和文件。" + (has("desk-adopt") ? "如有待补资料，可点「采纳缺项到双语草稿」。" : "")),
    step("desk-routes", "航线资源与知乎经验", "点「航线资源」查看本票方案。通过「前辈怎么说」或草稿上方的知乎经验入口跳到话题区，查看本票参考。"),
    step("desk-reply-edit", "编辑与复制双语回复",
      "切换中文或 EN，点「编辑草稿」修改回复。在知乎经验详情可用「AI 结合本票融稿」。复制会校验泄露内容与对客承诺。" +
      (has("desk-training") ? "点「以此案例去沙盘」可练习同票风险应对。" : "")),
  ];
}

function simulatorSteps(has: Visible) {
  if (has("incoterms-terms")) return [
    step("incoterms-terms", "选择贸易术语", "选择要查看的 Incoterms® 2020 术语。教学中可用「对照术语」比较同一条链路。"),
    step("incoterms-playback", "沿运输链路查看交接", "用播放控件或「路线进度」逐段查看从起运到交付的六个环节，核对交货与风险转移的位置。"),
    has("incoterms-fees")
      ? step("incoterms-fees", "核对责任、费用与风险", "查看当段的买卖双方分工和费用归属，结合图中的交货点核对风险转移。")
      : step("incoterms-practice", "练习判定交货与责任", "按当前案例回答交货点及买卖双方责任。提交后核对费用归属和风险转移依据。"),
    step("incoterms-adopt", "采纳补问到谈判草稿", "核对补问后点「采纳补问到谈判草稿」，再回到商务谈判确认草稿。"),
  ];

  const jfkBusiness = has("jfk-business-mail");
  if (has("jfk-mail") || jfkBusiness) {
    if (has("jfk-review")) return [
      step("jfk-mail", "回看模拟客户邮件", "对照原询盘与随附装箱单，回顾需要核实的品名和专项风险。"),
      step("jfk-coach", "对照 Docky 带教", "展开带教可回顾建议回复，对照本轮实际发送内容。"),
      step("jfk-review", "查看训练复盘", "核对实际回复和拦截反馈。符合预存条件的标准回复会显示评分，有可留存经验时可点「保存脱敏经验卡」。"),
    ];
    return [
      jfkBusiness
        ? step("jfk-business-mail", "读商务追问", "阅读客户对报价、班期和舱位的追问，可展开「中文对照」。")
        : step("jfk-mail", "读模拟客户邮件", "阅读首关询盘，展开「中文对照」和「随附装箱单 · 三项待核明细」核对货况。"),
      step("jfk-coach", "核对 Docky 带教", jfkBusiness
        ? "核对向 KJ 询价与班期的建议。舱位须等承运人书面确认，并约定下次更新时间。"
        : "核对模糊品名、铝型材范围、电机磁性及遥控器电池和 FCC 待核事项。承运和进口税费须再确认。"),
      step("jfk-resume", "选择练习进度", "可点「继续上次练习」保留原进度，或确认「清空旧记录并开始新练习」。"),
      step("jfk-fill", "一键填入建议", "点「一键填入」把当前英文建议放入回复框，核对后可用中文或英文编辑。"),
      step("jfk-send", jfkBusiness ? "模拟发送商务回复" : "模拟发送与商务推进", jfkBusiness
        ? "点「模拟发送」检查商务回复，通过后进入复盘。需要补充时按带教反馈修改。"
        : "点「模拟发送」检查回复。通过风险应对后进入商务推进，遇到拦截或缺项可按带教反馈修改再发。"),
      step("jfk-finish", "结束并复盘", "点「结束并复盘」查看本轮反馈。标准回复按实际发送情况计分，复盘页可保存符合条件的脱敏经验卡。"),
    ];
  }

  if (!has("simulator-stages")) return [];
  return [
    step("simulator-stages", "查看海运六阶段", "沿业务进度查看接询盘、核货况、匹配方案、谈价、订舱和复盘。遇到条款问题，可点「查责任」对照。"),
    has("simulator-composer")
      ? step("simulator-composer", "回复采购对话", "核对 Jordan 的最新要求，在回复框填写中文或英文，再点「发送回复」。")
      : step("simulator-dialogue", "回看采购对话", "按实际对话核对货好日、货况及商务确认，再与本轮复盘逐项对照。"),
    has("simulator-feedback")
      ? step("simulator-feedback", "复核拦截及逐句反馈", "对照实际反馈中的原话、原因与建议改写，核对下次需补问的证据。")
      : has("simulator-rewrite")
        ? step("simulator-rewrite", "处理发送拦截", "核对拦截原因后可点「AI 帮我合规改写」，核对建议英文再回填发送。")
        : step("simulator-dialogue", "识别待核承诺", "对照采购原话，舱位、船期和报价等承诺须等对应证据确认。触发拦截时按回复框下方反馈处理。"),
    has("simulator-review")
      ? step("simulator-review", "查看评分与 AI 点评", "查看本轮分项评分及证据。有有效对话或拦截记录时可生成 AI 带教点评。")
      : step("simulator-operations", "操作与待核项", "根据可用操作和待核字段推进。需要带教时点「打开 Docky · 看本关提示与参考邮件」。"),
    has("simulator-save")
      ? step("simulator-save", "保存本轮经验", "把可公开的复盘要点填入经验卡，核对后保存。可点「再练一轮」重新练习。")
      : step("simulator-finish", "结束并复盘", "点「结束并复盘」查看本轮评分、逐句反馈及可保存的经验。"),
  ];
}

function hubSteps(has: Visible) {
  if (!has("hub-compare") && !has("hub-card-search")) return [];
  if (has("hub-card-search")) return [
    step("hub-card-search", "检索知识卡", "在「搜索知识卡」按标题、标签或正文检索。"),
    step("hub-card-entry", "录入知识卡", "点「录入知识卡」，填写可留存的业务经验和适用条件，再保存入库。"),
    step("hub-card-category", "按分类找资料", "点「分类」，按业务要点、政策法规和履约复盘等类别浏览。"),
    step("hub-card-layout", "平铺与环形浏览", "点「平铺」查看卡片列表，或点「环形」用前后箭头切换卡片。点卡片标题阅读详情。"),
  ];
  return [
    step("hub-compare", "筛选航线", "按运输方式选择海运或空运，再搜索港口、服务或供应商。"),
    step("hub-route-entry", "录入外部航线", "点「录入外部航线」，可粘贴同行报价辅助填表，核对后再保存。"),
    step("hub-route-table", "核对航线与指导价", "在航线资源表对比 ETD、ETA、箱型或重量档、指导价和有效期。"),
    step("hub-card-entry", "沉淀可公开经验", "点「录入知识卡」保存可留存的业务经验。已有卡片可通过「知识卡」页签查找。"),
  ];
}

function timelineSteps(has: Visible) {
  const order = step("timeline-order", "选择履约订单", "点「海运」或「空运」查看演示订单。有其他成交订单时也可从下拉框选择。");
  if (!has("timeline-progress") && !has("timeline-air-progress")) return [
    order,
    step("timeline-empty", "从成交进入履约", "选定演示订单或从询盘工作台确认成交后，即可查看该票计划和执行节点。"),
    step("timeline-terms", "区分计划与实际时间", "点「查看 ETD、ETA 与 ATD 说明」了解计划出发、计划到达与实际出发的区别。"),
  ];
  if (has("timeline-air-nodes")) return [
    order,
    step("timeline-air-nodes", "登记空运节点", "用这里的节点定位逐项查看和登记。到仓后在「件重尺与计费」录入复磅并核对最终件重尺。"),
    step("timeline-air-progress", "生成空运双语播报", "点「生成双语播报」，核对已记录的航班或节点事实再对客发送。"),
    step("timeline-air-review", "整理空运单票复盘", "登记带凭据的空运子项后，可用本地事实整理复盘并保存经验卡。"),
  ];
  return [
    order,
    step("timeline-execution", "登记海运节点与凭据", "查看当前节点或子项，通过「登记实际与凭据」补录。仅授权使用的文字编号可用于对客播报。"),
    step("timeline-progress", "生成海运双语播报", "点「生成双语播报」，核对计划、已登记实际与可对客凭据。"),
    step("timeline-review", "整理海运单票复盘", has("timeline-ai-review")
      ? "登记事实后可点「生成 AI 履约复盘」，核对内容后保存为经验卡。"
      : "登记带凭据的实际节点后，可整理复盘并保存经验卡。"),
  ];
}

const guides = { desk: deskSteps, simulator: simulatorSteps, hub: hubSteps, timeline: timelineSteps };

export function workspaceTourSteps(route: TourRoute, has: Visible) {
  return guides[route](has).filter(({ target }) => has(target));
}
