"use client";

import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { MascotBadge } from "@/components/mascot-badge";
import { Button } from "@/components/ui";
import { SpotlightTour, type TourStep } from "@/components/spotlight-tour";

type TourRoute = "desk" | "simulator" | "hub" | "timeline";
type Tour = { title: string; steps: TourStep[] };

const skipAllKey = "tradepilot.tour.skip_all";
const tours: Record<TourRoute, Tour> = {
  desk: {
    title: "询盘工作台",
    steps: [
      { title: "询盘原文与输入区", body: "粘贴客户邮件、切换测试询盘，或拖入 PDF 与截图。", target: "desk-inquiry" },
      { title: "成单诊断与风险", body: "解析后查看跟单建议、风险提示和原文证据。点击「查相关经验」可查看该项的处理方法。", target: "desk-analysis" },
      { title: "航线资源与内部策略", body: "查看航线与内部策略，切换到「前辈怎么说」可查本票相关话题。内部信息不要发给客户。", target: "desk-routes" },
      { title: "对外双语回信", body: "英文和中文草稿用于客户沟通，发送前核对确认条件，内部审批只留在工作流内。", target: "desk-reply" },
    ],
  },
  simulator: {
    title: "出海实战沙盘",
    steps: [
      { title: "六阶段轨迹", body: "沿着进度条完成接询盘、核货况、匹配方案、谈价、订舱和复盘。", target: "simulator-stages" },
      { title: "采购对话区", body: "在这里和 Jordan 对话，所有发送内容都会经过原有规则检查。", target: "simulator-dialogue" },
      { title: "拦截后的合规改写", body: "发送触发拦截后，改写入口会出现在回复框下方。核对建议后再手动发送。", target: "simulator-rewrite", fallback: "simulator-composer" },
      { title: "操作与待核项", body: "根据货况推进操作，补齐待核字段和核验提醒。", target: "simulator-operations", fallback: "simulator-stages" },
      { title: "结束复盘与经验卡", body: "结束演练后查看评分、AI 带教点评、原话改写和可保存的经验卡。", target: "simulator-review", fallback: "simulator-finish" },
    ],
  },
  hub: {
    title: "知识与外部资源库",
    steps: [
      { title: "航线筛选与对比", body: "在航线资源视图按运输方式或关键词筛选，再对比时效和指导价。", target: "hub-compare", fallback: "hub-views" },
      { title: "录入外部航线", body: "点击这里打开录入表单，粘贴同行报价后让 AI 填表，再人工核对。", target: "hub-route-entry" },
      { title: "航线资源表", body: "在航线资源视图核对港口、服务、日期、箱型和费用。", target: "hub-route-table", fallback: "hub-views" },
      { title: "前辈怎么说与知识卡", body: "按分类选卡，查看业务要点和相关经验，也可以用平铺或环形浏览。", target: "hub-knowledge", fallback: "hub-views" },
    ],
  },
  timeline: {
    title: "履约时间线",
    steps: [
      { title: "订单与运输计划", body: "从这里选择订单或载入订舱演示单，先核对 ETD、ETA 和运输计划。", target: "timeline-order" },
      { title: "节点登记与凭据白名单", body: "登记实际节点和凭据，并明确哪些凭据允许用于对客播报。", target: "timeline-execution" },
      { title: "对客进度播报", body: "选定订单后，可按计划和实际节点生成双语播报，再人工核对。", target: "timeline-progress", fallback: "timeline-order" },
      { title: "单票复盘与经验卡", body: "有实际记录后生成复盘，核对公开内容并保存可复用经验卡。", target: "timeline-review" },
    ],
  },
};

function readFlag(key: string) {
  try { return window.localStorage.getItem(key) === "1"; } catch { return false; }
}

function writeFlag(key: string) {
  try { window.localStorage.setItem(key, "1"); } catch {}
}

export function WorkspaceTour() {
  const route = usePathname().split("/")[1] as TourRoute;
  const tour = tours[route];
  const seenKey = `tradepilot.tour.${route}.seen`;
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setReady(true);
    setOpen(Boolean(tour && !readFlag(skipAllKey) && !readFlag(seenKey)));
  }, [route, seenKey, tour]);

  if (!tour || !ready) return null;
  const close = () => setOpen(false);
  function finish() {
    writeFlag(seenKey);
    close();
  }

  return <div className="workspace-tour">
    <Button ref={triggerRef} variant="ghost" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <CircleHelp size={15} aria-hidden="true" />使用指引 <MascotBadge pose="wave" />
    </Button>
    {open && <SpotlightTour key={route} title={`使用指引 · ${tour.title}`} steps={tour.steps} returnFocus={triggerRef}
      onClose={close} onFinish={finish} finishLabel="我已了解（下次不再自动弹出）"
      onSkip={() => { writeFlag(skipAllKey); finish(); }} />}
  </div>;
}
