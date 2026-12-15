import type { Mode, Term } from "../rules/incoterms";

export type CaseId = "T01" | "T02" | "T03" | "T04" | "T05" | "T06" | "T07";
export interface TrainingCase {
  id: CaseId;
  kind: "main" | "correction";
  term: Term;
  rawTerm: string;
  mode: Mode;
  origin: string;
  destination: string;
  deliveryPoint: string;
  cargo: { name: string; pieces: number | null; unit: string; kg: number; packing: string };
  subject: string;
  body: string;
  assumptions: string;
  label: "基于真实货盘改编";
  question: string;
  hint: string;
}

// All public prompts have been rewritten. No addresses, live prices, original emails, or scoring keys.
const main = { kind: "main", label: "基于真实货盘改编" } as const;
const drivers = {
  ...main, mode: "sea", origin: "盐田", destination: "洛杉矶",
  cargo: { name: "LED 驱动电源", pieces: 31, unit: "箱", kg: 600, packing: "约重，体积待补" },
  assumptions: "箱数、海运路线与交货约定是教学设定。与另一封海运邮件同货盘，不共用委托或报价。",
} as const;
const chandeliers = {
  ...main, mode: "air", origin: "中山", destination: "迪拜", deliveryPoint: "迪拜指定仓收货区（教学点）",
  cargo: { name: "吊灯", pieces: 6, unit: "箱", kg: 177, packing: "5 × 38×36×20 cm；1 × 25×25×20 cm" },
  assumptions: "采用更新后的箱规及重量。两封练习指定同一收货区，术语及委托范围分别核实。",
} as const;

export const CASES: readonly TrainingCase[] = [
  {
    ...main, id: "T01", term: "EXW", rawTerm: "EXW", mode: "air",
    origin: "常州", destination: "迪拜", deliveryPoint: "常州工厂（具体提货点待补）",
    cargo: { name: "品名待补", pieces: 4, unit: "托", kg: 24, packing: "每托 31×33×36 cm，6 kg，共约 0.147 m³，不可堆叠" },
    subject: "Air enquiry | Changzhou to Dubai",
    body: "Hello,\nCan you arrange EXW collection in Changzhou for air shipment to Dubai?\nFour non-stackable pallets, each 31 × 33 × 36 cm and 6 kg. Gross 24 kg, approx. 0.147 m³.\nPlease advise the basis for freight and collection.\nRegards",
    assumptions: "按工厂提货练习，实际机场、提货点、货类和适用运价均待核。",
    question: "The pallets are light. How would you check what weight we will be billed for?",
    hint: "对照货物重量与堆叠条件，提货点写到哪里了？",
  },
  {
    ...drivers, id: "T02", term: "CIF", rawTerm: "CIF", deliveryPoint: "盐田装运港（具体船舶待补）",
    subject: "CIF | LED drivers via Yantian",
    body: "Hello,\nOur sale is CIF Los Angeles port (Incoterms 2020), loading at Yantian.\nLED drivers / 31 cartons / about 600 kg.\nPlease split the local handling, ocean carriage and cover. Would discharge be included?\nThanks",
    question: "If the cargo is damaged at sea, does paying freight mean we still carry that risk?",
    hint: "比较来信里的装运港与运费目的港，它们各说明什么？",
  },
  {
    ...drivers, id: "T03", term: "FOB", rawTerm: "FOB", deliveryPoint: "盐田装运港（船舶待指定）",
    subject: "FOB | Shipping arrangements",
    body: "Hi,\nWe are buying LED drivers FOB Yantian under Incoterms 2020. We will select the vessel to Los Angeles.\nApprox. 600 kg in 31 cartons. Please check ocean freight and any unpaid origin items.\nWhat evidence should we ask for?\nThanks",
    question: "Is the booking notice enough to show that the supplier has delivered?",
    hint: "订舱、进场和实际交付会留下哪些不同凭据？",
  },
  {
    ...main, id: "T04", term: "FAS", rawTerm: "FAS", mode: "sea", origin: "上海", destination: "亚历山大",
    deliveryPoint: "上海港（船舶、泊位待补）",
    cargo: { name: "模具", pieces: 1, unit: "件", kg: 200, packing: "160×100×100 cm，件杂货" },
    subject: "Breakbulk | Shanghai to Alexandria",
    body: "Hello,\nA supplier in Changzhou offers one mould FAS Shanghai port, Incoterms 2020.\n200 kg, 160 × 100 × 100 cm, breakbulk sailing to Alexandria.\nPlease itemise port delivery, the lift and sea freight.\nRegards",
    assumptions: "单件、件杂货装运方式及港口为教学设定，承接条件待询。",
    question: "What do we need to check with the ship operator before arranging the lift?",
    hint: "对照港区交接记录和吊装委托，哪一项需要船方确认？",
  },
  {
    ...chandeliers, id: "T05", term: "DAP", rawTerm: "DAP",
    subject: "DAP | Revised chandelier packing",
    body: "Hi,\nAir shipment from Zhongshan, DAP to the agreed warehouse receiving bay in Dubai (Incoterms 2020).\nChandeliers: 6 cartons, 177 kg. Five at 38 × 36 × 20 cm; one at 25 × 25 × 20 cm.\nOur receiver has a customs broker. Please check the delivery slot and unloading.\nThanks",
    question: "Will the driver unload, or should our warehouse arrange a team?",
    hint: "区分收货区、清关代理和现场卸货安排。",
  },
  {
    ...chandeliers, id: "T06", term: "DDP", rawTerm: "DDP",
    subject: "DDP | Dubai receiving bay",
    body: "Hello,\nWe need air carriage from Zhongshan, DDP to the agreed warehouse receiving bay in Dubai (Incoterms 2020).\nChandeliers, 177 kg across 6 boxes: 5 at 38 × 36 × 20 cm and 1 at 25 × 25 × 20 cm.\nCan we agree a firm duty-inclusive figure now?\nRegards",
    question: "What paperwork would you need before confirming a duty-inclusive price?",
    hint: "邮件里的件重尺能说明货物价值、归类和进口主体吗？",
  },
  {
    ...main, id: "T07", kind: "correction", term: "FOB", rawTerm: "fob", mode: "air",
    origin: "深圳", destination: "开罗", deliveryPoint: "起运交接点待确认",
    cargo: { name: "LED 驱动电源", pieces: null, unit: "箱", kg: 600, packing: "箱数及箱规待清晰箱单确认" },
    subject: "SZX to CAI | Air request",
    body: "Hi,\nPlease check air space from Shenzhen to Cairo (CAI).\nLED drivers, 600 kg. Supplier term: fob.\nWhich local services could be covered?\nThanks",
    assumptions: "保留业务来信的术语拼写与空运情境，未确认箱数、计费重、出口安排及费用范围。",
    question: "Can we take the airfreight figure as a price through to our warehouse?",
    hint: "核对运输方式和供应商写的术语，再找实际交给谁的证据。",
  },
];

export function getCase(id: CaseId): TrainingCase {
  const item = CASES.find(entry => entry.id === id);
  if (!item) throw new RangeError("未知练习编号");
  return item;
}
