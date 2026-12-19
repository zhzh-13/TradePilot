"use client";

import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { MascotBadge } from "@/components/mascot-badge";
import { Button } from "@/components/ui";
import { findTourTarget, SpotlightTour, type TourStep } from "@/components/spotlight-tour";

type TourRoute = "desk" | "simulator" | "hub" | "timeline";
type Tour = { title: string; steps: TourStep[] };

const legacySkipKey = "tradepilot.tour.skip_all";
const dismissedInMemory = new Set<TourRoute>();
const seenKey = (route: TourRoute) => `tradepilot.tour.${route}.seen`;

function hasDismissed(route: TourRoute) {
  if (dismissedInMemory.has(route)) return true;
  try {
    if (localStorage.getItem(seenKey(route)) === "1" || localStorage.getItem(legacySkipKey) === "1") return true;
  } catch {}
  try { return sessionStorage.getItem(seenKey(route)) === "1"; }
  catch { return false; }
}

function dismiss(route: TourRoute) {
  dismissedInMemory.add(route);
  try { localStorage.setItem(seenKey(route), "1"); }
  catch {
    try { sessionStorage.setItem(seenKey(route), "1"); } catch {}
  }
}

const tours: Record<TourRoute, Tour> = {
  desk: {
    title: "询盘工作台",
    steps: [
      { title: "询盘原文与附件上传", body: "粘贴客户邮件或切换测试询盘。可拖入箱单 PDF、聊天截图或邮件附件，最多 3 份。选好回复语气后点击解析。", target: "desk-inquiry" },
      { title: "成单诊断与风险", body: "解析后查看评分依据、待确认项和原文证据。点击计费重旁的「查相关经验」预览本票话术。", target: "desk-analysis" },
      { title: "出海合规预审", body: "按中国出口、运输方式与目的国进口三组核对报价前准备度与逐行风险，查看政策与裁定依据。可人工核验，并将缺项补问一键采纳到草稿。", target: "desk-compliance", fallback: "desk-analysis" },
      { title: "航线资源与前辈经验", body: "查看匹配的内部优势航线、外配航线和脱敏外采单。切到「前辈怎么说」可检索知乎经验并采纳适用话术。内部底价与审批信息切勿发给客户。", target: "desk-routes", fallback: "desk-analysis" },
      { title: "对外双语回信", body: "展开中英文双语草稿，可人工编辑、AI 融稿，复制时会进行防泄露校验。发送前请核对确认条件，内部审批仅留在工作流内。", target: "desk-reply" },
    ],
  },
  simulator: {
    title: "出海实战沙盘",
    steps: [
      { title: "六阶段轨迹与查责任", body: "在「商务谈判」的海运案例中，沿进度条推进接询盘、核货况、匹配方案、谈价、订舱和复盘。遇到条款边界，可切到「贸易术语」页签对照。点「查责任」进入贸易条款沙盘，可把补问采纳到谈判草稿。", target: "simulator-stages", fallback: "simulator-modules" },
      { title: "采购对话区", body: "在这里和 Jordan 对话，所有发送内容都会经过原有规则检查。", target: "simulator-dialogue" },
      { title: "拦截后的合规改写", body: "发送触发拦截后，改写入口会出现在回复框下方。核对建议后再手动发送。", target: "simulator-rewrite", fallback: "simulator-composer" },
      { title: "操作与待核项", body: "根据货况推进操作，补齐待核字段和核验提醒。", target: "simulator-operations", fallback: "simulator-stages" },
      { title: "结束复盘与经验卡", body: "结束演练后查看评分、AI 带教点评、原话改写和可保存的经验卡。", target: "simulator-review", fallback: "simulator-finish" },
    ],
  },
  hub: {
    title: "资源库",
    steps: [
      { title: "航线筛选与对比", body: "在航线资源视图按海运、空运或关键词筛选，再对比时效与指导价。", target: "hub-compare", fallback: "hub-views" },
      { title: "录入外部航线", body: "点击「录入外部航线」，可粘贴同行报价让 AI 填表，再人工核对。也可点击右侧「录入知识卡」记录经验。", target: "hub-route-entry" },
      { title: "航线资源表", body: "在航线资源表核对起讫地、服务、ETD/ETA、海运箱型或空运重量档，以及参考指导价。", target: "hub-route-table", fallback: "hub-views" },
      { title: "知识卡浏览", body: "切到知识卡视图，按分类浏览业务要点、政策法规与履约复盘卡，支持平铺或环形查看。", target: "hub-knowledge", fallback: "hub-views" },
    ],
  },
  timeline: {
    title: "履约时间线",
    steps: [
      { title: "订单与运输计划", body: "点击「海运」或「空运」切换演示订单。已有成交订单可从「其他订单」选择。先核对 ETD、ETA 和运输计划。", target: "timeline-order" },
      { title: "节点登记与凭据白名单", body: "登记实际节点、空运实测货况与凭据，明确哪些凭据允许用于对客播报。", target: "timeline-execution" },
      { title: "对客进度播报", body: "选定订单后，可按计划和实际节点生成双语播报，再人工核对。", target: "timeline-progress", fallback: "timeline-order" },
      { title: "单票复盘与经验卡", body: "有实际记录后可整理单票复盘或生成 AI 复盘。核对可公开的内容后，保存为经验卡，日后可在资源库查阅。", target: "timeline-review" },
    ],
  },
};

export function WorkspaceTour() {
  const pathname = usePathname();
  const route = pathname.slice(1) as TourRoute;
  if (!Object.hasOwn(tours, route)) return null;
  return <PageTour key={route} route={route} />;
}

function PageTour({ route }: { route: TourRoute }) {
  const tour = tours[route];
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open || hasDismissed(route)) return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!findTourTarget(tour.steps[0])) return;
        observer.disconnect();
        window.removeEventListener("resize", schedule);
        if (!hasDismissed(route)) setOpen(true);
      });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class", "data-tour-target"] });
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [open, route, tour]);

  function close() {
    dismiss(route);
    setOpen(false);
  }

  return <div className="workspace-tour">
    <Button ref={triggerRef} variant="ghost" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <CircleHelp size={15} aria-hidden="true" />使用指引 <MascotBadge pose="wave" />
    </Button>
    {open && <SpotlightTour key={route} title={`使用指引 · ${tour.title}`} steps={tour.steps} returnFocus={triggerRef}
      onClose={close} onSkip={close} finishLabel="我已了解" />}
  </div>;
}
