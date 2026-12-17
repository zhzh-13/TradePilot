import { shipmentCommodityTerms } from "./shipment-detail";

// Category matches are too broad for translation. Account for each fragment of the source.
const vocabulary: [RegExp, string][] = [
  [shipmentCommodityTerms.electricMotors, "(?:电机|电动机|电动马达)"],
  [shipmentCommodityTerms.remoteControls, "(?:遥控器|遥控装置)"],
  [shipmentCommodityTerms.aluminumExtrusions, "(?:挤压铝型材|铝挤压型材)"],
  [/stainless steel/, "不锈钢(?:制)?"], [/steel/, "钢(?:制)?"], [/alumini?um/, "铝(?:制)?"],
  [/wooden|wood/, "(?:木制|木质)"], [/ceramic/, "陶瓷"], [/rubber/, "橡胶"], [/plastic/, "塑料"],
  [/cotton/, "棉(?:质|制)?"], [/industrial/, "工业(?:用)?"], [/wireless|wi[ -]?fi/, "(?:无线|Wi-Fi)"],
  [/infrared/, "红外"], [/bluetooth/, "蓝牙"], [/electronic/, "电子"], [/hydraulic/, "液压"],
  [/network(?:ing)? switches?/, "网络交换机"], [/circuit boards?/, "电路板"], [/printed/, "印刷"],
  [/led (?:lights?|fixtures?|luminaires?)/, "LED(?:灯|灯具)"], [/power adapt[eo]rs?/, "电源适配器"],
  [/usb cables?/, "USB(?:线|线缆|连接线)"], [/ball bearings?/, "(?:滚珠轴承|球轴承)"],
  [/laptops?|notebook computers?/, "(?:笔记本电脑|手提电脑)"], [/routers?/, "路由器"],
  [/frame(?:work)?s?/, "(?:框架|框体)"], [/parts?/, "(?:零件|部件)"], [/accessor(?:y|ies)/, "(?:配件|附件)"],
  [/components?/, "(?:部件|组件|元件)"], [/profiles?/, "型材"], [/motors?/, "马达"],
  [/bolts?/, "螺栓"], [/screws?/, "(?:螺钉|螺丝)"], [/nuts?/, "螺母"], [/washers?/, "垫圈"],
  [/fasteners?/, "紧固件"], [/brackets?/, "支架"], [/hinges?/, "(?:铰链|合页)"],
  [/furniture/, "家具"], [/chairs?/, "椅(?:子)?"], [/cabinets?/, "(?:柜|柜子)"], [/boxes/, "(?:箱|箱子|盒|盒子)"],
  [/headsets?|headphones?|earphones?/, "耳机"], [/sensors?/, "传感器"], [/controllers?/, "控制器"],
  [/seals?/, "密封件"], [/yarn/, "纱线"], [/thread/, "线"], [/mugs?/, "(?:杯|马克杯)"],
  [/and|&/, "(?:和|与|及|以及|、)"], [/\//, "(?:/|、)"],
];
const terms = vocabulary.map(([source, target]) => ({
  source: new RegExp("^(?:" + source.source + ")(?=$|[ /&])", "i"), target,
}));

const identifier = /^(?:[Mm]odel[ :]+)?((?=[A-Z0-9._-]*[A-Z])(?=[A-Z0-9._-]*\d)[A-Z0-9][A-Z0-9._-]{1,30})(?=$|[ /&])/;

export function matchesCommodityTranslation(source: string, target: string) {
  let remainder = source.normalize("NFKC").trim().replace(/\s+/g, " ");
  const pieces: string[] = [];
  while (remainder) {
    const term = terms.find(({ source }) => source.test(remainder));
    if (term) {
      pieces.push(term.target);
      remainder = remainder.replace(term.source, "").trimStart();
      continue;
    }
    const model = identifier.exec(remainder);
    const code = model?.[1];
    if (!model || !code) return false;
    const literal = code.replace(/\./g, "\\.");
    pieces.push(model[0] === code ? literal : "(?:型号)?" + literal);
    remainder = remainder.slice(model[0].length).trimStart();
  }
  const normalizedTarget = target.normalize("NFKC").replace(/\s+/g, "");
  return pieces.length > 0 && new RegExp("^(?:" + pieces.join("") + ")$", "u").test(normalizedTarget);
}
