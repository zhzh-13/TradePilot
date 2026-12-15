import { z } from "zod";
import {
  AirCargoSchema, AirEventSchema, AirLegSchema, type AirCargo, type AirEvent, type AirEventKey, type AirException, type AirLeg,
  type AirFlight, type AirFulfillment, type AirRole,
} from "../shared/air-fulfillment";
import type { DemoOrder, InquiryAnalysis } from "../shared/schema";
import { AIR_MILESTONE_TEMPLATES, destinationZone } from "./rules/ocean-milestones";

type Task = {
  key: AirEventKey;
  label: string;
  owner: string;
  role?: AirRole;
  optional?: true;
  scope?: "airport" | "door";
  cargoSensitive?: true;
  flightSensitive?: true;
};

const lane = (index: number, tasks: Task[]) => ({ ...AIR_MILESTONE_TEMPLATES[index], tasks });
export const airStages = [
  lane(0, [
    { key: "bk", label: "客户 BK 订舱委托", owner: "客户／操作" },
    { key: "bookingReceipt", label: "航司或代理书面订舱确认", owner: "航线／代理", flightSensitive: true },
  ]),
  lane(1, [
    { key: "warehouse", label: "入仓回执／仓单", role: "receiving", owner: "仓库" },
    { key: "weigh", label: "到仓复磅／磅单", role: "receiving", owner: "仓库" },
    { key: "supplement", label: "补料／品名及件重尺核对", role: "documents", owner: "操作", optional: true, cargoSensitive: true },
    { key: "preallocation", label: "预配数据回执", role: "preallocation", owner: "操作", optional: true, cargoSensitive: true },
    { key: "screening", label: "安检／收运回执", role: "receiving", owner: "货站", optional: true },
    { key: "specialDocs", label: "带电、含磁等特殊货文件", role: "documents", owner: "操作", optional: true, cargoSensitive: true },
    { key: "customsUpdate", label: "出口报关受理／审结／查验", role: "customs", owner: "报关方", optional: true },
    { key: "exportRelease", label: "出口实际放行", role: "customs", owner: "报关方", cargoSensitive: true },
  ]),
  lane(2, [
    { key: "draft", label: "客户确认运单草稿", role: "documents", owner: "制单方／客户", cargoSensitive: true },
    { key: "mawb", label: "正式主运单 MAWB", role: "documents", owner: "制单方", cargoSensitive: true, flightSensitive: true },
    { key: "hawb", label: "分运单 HAWB", role: "documents", owner: "制单方", optional: true, cargoSensitive: true },
    { key: "handoff", label: "文件交接／交单", role: "handoff", owner: "交单方", cargoSensitive: true, flightSensitive: true },
    { key: "electronic", label: "渠道电子数据", role: "electronic", owner: "电子数据负责方", optional: true, cargoSensitive: true },
    { key: "csd", label: "航空货物安保声明 CSD", role: "electronic", owner: "安保声明负责方", optional: true },
    { key: "acas", label: "装载前 ACAS 申报", role: "electronic", owner: "申报方", optional: true, cargoSensitive: true },
    { key: "loaded", label: "本票实际装机", owner: "航司／地面", flightSensitive: true },
    { key: "atd", label: "本票实际起飞 ATD", owner: "航司／值班操作", flightSensitive: true },
  ]),
  lane(3, [
    { key: "ata", label: "最终航段实际到达 ATA", owner: "航司／目的站", flightSensitive: true },
    { key: "arrivalNotice", label: "到货通知", owner: "目的站代理", flightSensitive: true },
    { key: "importRelease", label: "进口清关／实际放行", owner: "进口方或授权代理", optional: true },
    { key: "terminalRelease", label: "货站放货／可提", owner: "目的站货站", flightSensitive: true },
  ]),
  lane(4, [
    { key: "airportHandover", label: "机场交接／合同约定可提", owner: "目的站代理／收货方", scope: "airport", flightSensitive: true },
    { key: "pod", label: "末端派送签收 POD", owner: "车队／收货方", scope: "door", flightSensitive: true },
  ]),
];

export const airCustomsLabels = { accepted: "申报已受理", reviewed: "审结待放行", inspected: "已查验待放行" } as const;
export const airStatus = { planning: "待安排", awaiting: "待回执", confirmed: "已确认", exception: "异常", na: "不适用" } as const;
export const airExceptionLabels = {
  delay: "航班延误", offload: "本票拉货", rebook: "改配航班", cargo_conflict: "品名／单据与实货冲突",
  customs_hold: "报关待审／查验", delivery_issue: "交付缺件／破损",
} as const;
export const airRoleLabels: Record<AirRole, string> = {
  delivery: "送仓", receiving: "接收入仓", preallocation: "预配", customs: "出口报关",
  documents: "制单", handoff: "交单", electronic: "渠道电子数据",
};
const taskList = airStages.flatMap(({ tasks }) => tasks);
const tasksByKey = new Map(taskList.map((task) => [task.key, task]));
const flightKinds: AirException["kind"][] = ["delay", "offload", "rebook"];
const emptyCargo: AirCargo = { pieces: null, grossKg: null, volumeM3: null, groups: [] };
const timestamp = z.iso.datetime({ offset: true });
const shortNote = z.string().trim().min(1).max(160);

function customerHandlesExport(inquiry: string) {
  // A request to the recipient is not a confirmation from the sender.
  const direct = /^(?:we\s+(?:(?:will|shall)\s+)?|our\s+(?:team|company|broker|customs broker)\s+(?:(?:will|shall)\s+)?)(?:(?:deliver|send|bring|collect)\b(?:(?!\b(?:please|you|they|forwarder)\b).)*?\band\s+)?(?:arrange|handle|perform|take care of)\s+(?:(?:our own|the)\s+)?export customs clearance\b/i;
  const chinese = /^(?:我司|我方|我们|客户)\s*(?:将|会|自行|自己|负责|安排|办理|\s)+\s*(?:出口)?(?:报关|清关)/;
  const recipientRequest = /\b(?:please|could you|can you|would you|you will|you to|the forwarder will)\s+(?:please\s+)?(?:arrange|handle|perform|take care of)\s+(?:(?:our|the)\s+)?export customs clearance\b|请(?:贵司|你方|货代|客户)(?:安排|办理|负责)(?:出口)?(?:报关|清关)/i;
  return !recipientRequest.test(inquiry) && inquiry.split(/[.!?;。！？；\n]+/)
    .some(part => !/\b(?:if|unless|subject to)\b|如果|除非|待确认/i.test(part) && (direct.test(part.trim()) || chinese.test(part.trim())));
}

export function airTime(value: string, actualAt?: Date) {
  const input = value.trim();
  if (!input) return null;
  const result = timestamp.safeParse(input.replace(/(T\d{2}:\d{2})(Z|[+-]\d{2}:\d{2})$/, "$1:00$2"));
  if (!result.success) throw new RangeError("请输入带时区的时间，例如 2026-12-06T13:15+08:00。");
  if (actualAt && Date.parse(result.data) > actualAt.getTime()) throw new RangeError("实际时间不能在未来。");
  return result.data;
}

function note(value: string, label: string, required = false) {
  if (!value.trim() && !required) return null;
  const result = shortNote.safeParse(value);
  if (!result.success) throw new RangeError(`请填写 160 字以内的${label}。`);
  return result.data;
}

export function warehouseRoles(mode: AirFulfillment["warehouseMode"], customs: AirFulfillment["customsArrangement"]): AirFulfillment["roles"] {
  const exportOwner = customs === "customer" ? "客户／授权报关方" : customs === "forwarder" ? "货代／授权报关方" : null;
  return {
    delivery: mode ? "客户／地面团队" : null,
    receiving: mode === "partner" ? "指定合作仓" : mode === "self" ? "客户安排的前置仓／货站" : null,
    preallocation: mode === "partner" ? "合作仓协助，操作核对" : null,
    customs: exportOwner,
    documents: mode === "partner" ? "货代操作／合作仓协助" : null,
    handoff: mode === "partner" ? "操作／合作仓" : null,
    electronic: null,
  };
}

export function changeAirSettings(air: AirFulfillment, warehouseMode: AirFulfillment["warehouseMode"],
  scope: AirFulfillment["scope"], customsArrangement: AirFulfillment["customsArrangement"],
  roles: AirFulfillment["roles"], nextUpdate: string) {
  const defaults = warehouseRoles(warehouseMode, customsArrangement);
  const oldDefaults = warehouseRoles(air.warehouseMode, air.customsArrangement);
  const revisedRoles = Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => {
    const role = key as AirRole;
    const supplied = roles[role] ?? null;
    // Reassign old default roles on mode change and retain explicit role edits.
    return [role, supplied === oldDefaults[role] ? fallback : supplied];
  }));
  return { ...air, warehouseMode, scope, customsArrangement, roles: revisedRoles, nextUpdate: airTime(nextUpdate) };
}

export function airTaskOwner(air: AirFulfillment, task: Task) {
  return task.role ? air.roles[task.role] ?? "待确认" : task.owner;
}

export function airWeight(cargo: AirCargo, divisor: number) {
  const groupsMatch = cargo.groups.length && cargo.groups.reduce((sum, group) => sum + group.pieces, 0) === cargo.pieces;
  const cubicCm = groupsMatch
    ? cargo.groups.reduce((sum, group) => sum + group.pieces * group.length * group.width * group.height, 0)
    : cargo.volumeM3 !== null && !cargo.groups.length ? cargo.volumeM3 * 1_000_000 : null;
  const dimensional = cubicCm === null ? null : cubicCm / divisor;
  return {
    volume: cubicCm === null ? null : cubicCm / 1_000_000,
    dimensional,
    chargeable: dimensional === null || cargo.grossKg === null ? null : Math.max(cargo.grossKg, dimensional),
  };
}

export function createAirSnapshot(order: DemoOrder, analysis?: InquiryAnalysis, inquiry = "", demo = false): AirFulfillment {
  const field = analysis?.dimensions?.value;
  const pieces = analysis?.pieces?.value ?? null;
  const gross = analysis?.gross_weight?.value;
  const volume = analysis?.volume?.value;
  const originalGroups = analysis?.dimension_groups?.map(({ value }) => value)
    ?? (field && pieces && !analysis?.warnings.some(({ code }) => code === "packing_mismatch" || code === "packing_confirmation")
      ? [{ ...field, pieces }] : []);
  const groups = originalGroups.length <= 50 ? originalGroups.map(({ pieces, unit, length, width, height }) => {
    const cm = unit === "in" ? 2.54 : 1;
    return { pieces, length: length * cm, width: width * cm, height: height * cm };
  }) : [];
  const booked = demo ? { pieces: 24, grossKg: 600, volumeM3: null, groups: [{ pieces: 24, length: 60, width: 50, height: 48 }] }
    : { ...emptyCargo, pieces, grossKg: gross ? gross.amount * (gross.unit === "lb" ? 0.45359237 : 1) : null,
      volumeM3: volume ? volume.amount * (volume.unit === "cft" ? 0.028316846592 : 1) : null, groups };
  const door = /\bdoor[- ](?:to[- ]door|delivery)\b|派送到门/.test(inquiry.toLowerCase());
  const airport = /\bairport[- ]to[- ]airport\b|机场到机场/.test(inquiry.toLowerCase());
  const self = /\b(?:self[- ]arranged warehouse|our own warehouse|self[- ]deliver to (?:the )?terminal)\b|自报自进|自行入仓/i.test(inquiry);
  const partner = /\b(?:your designated warehouse|your nominated warehouse)\b|指定合作仓|你司指定仓/i.test(inquiry);
  const customerCustoms = customerHandlesExport(inquiry);
  const warehouseMode = demo ? "partner" : self === partner ? null : self ? "self" : "partner";
  const customsArrangement = demo || customerCustoms ? "customer" : null;
  const source = (label: string, excerpt?: string) => excerpt?.trim() ? [{ label, excerpt: excerpt.trim().slice(0, 240) }] : [];
  const plan = (key: string) => order.nodes.find((node) => node.key === key)?.scheduled_at ?? null;
  const snapshot: AirFulfillment = {
    demo, booked, observed: null, final: null, divisor: 6000,
    commodity: demo ? "塑料线夹" : analysis?.commodity?.value.trim().slice(0, 160) || null,
    evidence: [
      ...source("品名", analysis?.commodity?.evidence_text),
      ...source("件数", analysis?.pieces?.evidence_text), ...source("毛重", analysis?.gross_weight?.evidence_text),
      ...source("货好日期", analysis?.cargo_ready_date?.evidence_text),
      ...source("货物属性", analysis?.special_cargo?.evidence_text),
      ...source("箱规", analysis?.dimensions?.evidence_text),
      ...(analysis?.dimension_groups ?? []).slice(0, 50).flatMap((group) => source("分组箱规", group.evidence_text)),
    ],
    warehouseMode, scope: demo ? "airport" : airport === door ? null : airport ? "airport" : "door",
    customsArrangement, roles: warehouseRoles(warehouseMode, customsArrangement),
    events: {}, history: [], cargoHistory: [], cargoVersion: 0, flightVersion: 0,
    flight: { number: demo ? "SIM-AIR-01" : null, cutoff: plan("cargo_acceptance"), cargoExpected: null,
      etd: plan("departure"), eta: plan("arrival") },
    exceptions: [], nextUpdate: null, settlements: "pending",
  };
  return demo ? recordAirEvent(snapshot, "bk", { status: "confirmed", planned: "", actual: order.confirmed_at,
    evidence: "模拟 BK · AIR-01", operator: "演示操作", reason: "" }, new Date(order.confirmed_at)) : snapshot;
}

type Entry = {
  status: AirEvent["status"];
  planned: string;
  actual: string;
  evidence: string;
  operator: string;
  reason: string;
  customsStatus?: AirEvent["customsStatus"];
};

function eventRecord(air: AirFulfillment, entry: Entry, now: Date) {
  const actual = airTime(entry.actual, now);
  const evidence = note(entry.evidence, "凭据编号或来源摘要", entry.status === "confirmed");
  const operator = note(entry.operator, "操作人或岗位", true)!;
  const reason = note(entry.reason, "修改、异常或不适用原因", entry.status === "exception" || entry.status === "na");
  if (entry.status === "confirmed" && !actual) throw new RangeError("确认时请填写实际发生时间。");
  return AirEventSchema.parse({ status: entry.status, planned: airTime(entry.planned), actual, evidence,
    operator, reason, recorded: now.toISOString(), cargoVersion: air.cargoVersion, flightVersion: air.flightVersion,
    ...(entry.customsStatus ? { customsStatus: entry.customsStatus } : {}) });
}

export function recordAirEvent(air: AirFulfillment, key: AirEventKey, entry: Entry, now = new Date()) {
  const task = tasksByKey.get(key);
  if (!task || (task.scope && task.scope !== air.scope)) throw new RangeError("该操作当前不适用。");
  if (entry.status === "na" && !task.optional) throw new RangeError("本票需要此项实际凭据。");
  if (key === "weigh" && entry.status === "confirmed" && !air.observed) throw new RangeError("请先在件重尺区录入复磅数据。");
  if (key === "customsUpdate" && entry.status === "confirmed" && !entry.customsStatus) {
    throw new RangeError("请选择报关回执状态。");
  }
  const result = eventRecord(air, { ...entry, customsStatus: key === "customsUpdate" ? entry.customsStatus : undefined }, now);
  const previous = air.events[key];
  if (previous && Object.keys(result).every((field) => field === "recorded" || result[field as keyof AirEvent] === previous[field as keyof AirEvent])) return air;
  if (previous && !result.reason) throw new RangeError("更新已有记录时请说明原因。");
  return { ...air, events: { ...air.events, [key]: result },
    history: previous ? [...air.history, { key, record: previous }] : air.history };
}

type CargoEntry = { cargo: AirCargo; divisor: number; approvedWeight: number | null; record: Entry };
export function saveAirCargo(air: AirFulfillment, kind: "observed" | "final", entry: CargoEntry, now = new Date()) {
  const cargo = AirCargoSchema.parse(entry.cargo);
  if (!Number.isFinite(entry.divisor) || entry.divisor <= 0) throw new RangeError("计泡除数必须为正数。");
  if (!cargo.pieces || !cargo.grossKg || !airWeight(cargo, entry.divisor).volume) {
    throw new RangeError("请填写总件数、毛重及总体积（或合计件数与总件数一致的箱规）。");
  }
  if (entry.approvedWeight !== null && (!Number.isFinite(entry.approvedWeight) || entry.approvedWeight < cargo.grossKg)) {
    throw new RangeError("人工确认的计费重须不小于毛重。");
  }
  if (entry.approvedWeight !== null && !entry.record.reason.trim()) throw new RangeError("请注明人工确认计费重的依据。");
  if (kind === "final" && !air.observed) throw new RangeError("请先保存到仓复磅。");
  const changes = JSON.stringify(cargo) !== JSON.stringify(kind === "observed" ? air.observed : air.final?.cargo)
    || air.divisor !== entry.divisor || (kind === "final" && air.final?.approvedChargeableKg !== entry.approvedWeight);
  const baseline = air.final?.cargo ?? air.observed ?? air.booked;
  const changesForDocuments = changes && (kind === "final" && (air.final?.approvedChargeableKg ?? null) !== entry.approvedWeight
    || air.divisor !== entry.divisor || JSON.stringify(cargo) !== JSON.stringify(baseline)
    || kind === "observed" && air.final?.approvedChargeableKg != null);
  const revised = { ...air, divisor: entry.divisor, cargoVersion: air.cargoVersion + Number(changesForDocuments) };
  const record = eventRecord(revised, { ...entry.record, status: "confirmed" }, now);
  const previousFinal = kind === "final" ? air.final?.record : undefined;
  const sameFinalRecord = previousFinal && JSON.stringify({ ...previousFinal, recorded: record.recorded }) === JSON.stringify(record);
  if (!changes && sameFinalRecord) return air;
  const editingExisting = kind === "observed" ? Boolean(air.observed && changes) : Boolean(previousFinal || changesForDocuments);
  if (editingExisting && !record.reason) throw new RangeError("更新件重尺时请说明原因。");
  const history = (changes || previousFinal) && (air.observed || air.final) ? [...air.cargoHistory,
    { divisor: air.divisor, observed: air.observed, final: air.final }] : air.cargoHistory;
  if (kind === "observed") return recordAirEvent({ ...revised, observed: cargo,
    final: changes ? null : air.final, cargoHistory: history }, "weigh", { ...entry.record, status: "confirmed" }, now);
  return { ...revised, final: { cargo, approvedChargeableKg: entry.approvedWeight, record }, cargoHistory: history };
}

const instant = (value: string | null) => value ? Date.parse(value) : null;

export function showsRevisedFlight(issue: AirException) {
  const { previousFlight: prior, revisedFlight: next } = issue;
  // A new warehouse cutoff alone is not a revised operating flight.
  return (prior.number ?? "").toUpperCase() !== (next.number ?? "").toUpperCase()
    || instant(prior.etd) !== instant(next.etd) || instant(prior.eta) !== instant(next.eta);
}

function sameDeparture(prior: AirFlight, next: AirFlight) {
  return (prior.number ?? "").toUpperCase() === (next.number ?? "").toUpperCase()
    && instant(prior.etd) === instant(next.etd);
}

function validRebook(prior: AirFlight, next: AirFlight, reportedAt: string) {
  return Boolean(next.number && next.etd && next.eta && !sameDeparture(prior, next)
    && Date.parse(next.etd) >= Date.parse(reportedAt) && Date.parse(next.eta) >= Date.parse(next.etd));
}

type IssueInput = Pick<AirException, "kind"> & { reason: string; evidence: string; operator: string; actual: string; nextUpdate: string };
export function saveAirFlight(air: AirFulfillment, input: AirFlight, issue?: IssueInput, now = new Date()) {
  const flight = { number: note(input.number ?? "", "航班号"), cutoff: airTime(input.cutoff ?? ""),
    cargoExpected: airTime(input.cargoExpected ?? ""), etd: airTime(input.etd ?? ""), eta: airTime(input.eta ?? "") };
  const { cutoff, etd, eta } = flight;
  if (etd && ((eta && Date.parse(eta) < Date.parse(etd)) || (cutoff && Date.parse(cutoff) > Date.parse(etd)))) {
    throw new RangeError("截点、预计起飞或预计到达时间倒挂。");
  }
  const changed = JSON.stringify(flight) !== JSON.stringify(air.flight);
  const hasFlightEvidence = (["bookingReceipt", "mawb", "loaded", "atd", "ata"] as const).some((key) => currentAirEvent(air, key).confirmed);
  const changesConfirmedFlight = hasFlightEvidence &&
    (flight.number !== air.flight.number || cutoff !== air.flight.cutoff || etd !== air.flight.etd || eta !== air.flight.eta);
  if (changesConfirmedFlight && (!issue || !flightKinds.includes(issue.kind))) {
    throw new RangeError("已确认航班的变更请登记延误、拉货或改配原因，保留原航班。");
  }
  if (!issue) return changed ? { ...air, flight } : air;
  const actual = airTime(issue.actual, now);
  const nextUpdate = airTime(issue.nextUpdate);
  if (!actual || !nextUpdate || Date.parse(nextUpdate) <= Date.parse(actual)) throw new RangeError("请填异常发生时间及其后的下次更新时间。");
  const lastOffload = air.exceptions.findLast(item => item.kind === "offload");
  if (issue.kind === "rebook" && (!validRebook(air.flight, flight, actual)
    || lastOffload && Date.parse(actual) < Date.parse(lastOffload.actual))) {
    throw new RangeError("改配须填写有效的新航班计划，改配时间不得早于本次拉货，预计起飞不得早于改配。");
  }
  const item: AirException = { kind: issue.kind, reason: note(issue.reason, "异常原因", true)!,
    evidence: note(issue.evidence, "异常凭据", true)!, operator: note(issue.operator, "操作人或岗位", true)!,
    actual, nextUpdate, previousFlight: air.flight, revisedFlight: flight, resolved: null, resolution: null, resolutionOperator: null };
  return { ...air, flight, nextUpdate, exceptions: [...air.exceptions, item],
    flightVersion: air.flightVersion + Number(issue.kind === "rebook" || issue.kind === "offload" || (changesConfirmedFlight && changed)) };
}

export function saveAirLeg(air: AirFulfillment, input: Omit<AirLeg, "recorded" | "flightVersion">, now = new Date()) {
  const leg = AirLegSchema.parse({ ...input, from: input.from.toUpperCase(), to: input.to.toUpperCase(),
    etd: airTime(input.etd ?? ""), eta: airTime(input.eta ?? ""),
    atd: airTime(input.atd ?? "", now), ata: airTime(input.ata ?? "", now),
    recorded: now.toISOString(), flightVersion: air.flightVersion });
  if (leg.from === leg.to) throw new RangeError("航段起点和终点须为不同机场。");
  if ((leg.ata || leg.atd) && !leg.evidence) throw new RangeError("登记航段实际时间时请填写凭据。");
  const ordered = (start: string | null, end: string | null) => !start || !end || Date.parse(end) >= Date.parse(start);
  if (!ordered(leg.etd, leg.eta) || !ordered(leg.atd, leg.ata)) throw new RangeError("航段起飞与到达时间倒挂。");
  const last = air.legs?.at(-1);
  if (last && JSON.stringify({ ...last, recorded: leg.recorded }) === JSON.stringify(leg)) return air;
  return { ...air, legs: [...(air.legs ?? []), leg] };
}

export function resolveAirIssue(air: AirFulfillment, index: number, evidence: string, operator: string, now = new Date()) {
  if (!air.exceptions[index] || air.exceptions[index].resolved) return air;
  const resolution = note(evidence, "异常解除依据", true);
  const resolutionOperator = note(operator, "操作人或岗位", true);
  return { ...air, exceptions: air.exceptions.map((item, i) => i === index
    ? { ...item, resolved: now.toISOString(), resolution, resolutionOperator } : item) };
}

export function currentAirEvent(air: AirFulfillment, key: AirEventKey) {
  const task = tasksByKey.get(key);
  const event = air.events[key];
  const stale = Boolean(event && event.status === "confirmed" && (
    task?.cargoSensitive && event.cargoVersion !== air.cargoVersion || task?.flightSensitive && event.flightVersion !== air.flightVersion));
  return { event, stale, confirmed: Boolean(event?.status === "confirmed" && !stale && event.actual && event.evidence) };
}

function awaitingFlightConfirmation(air: AirFulfillment, loaded: string | null) {
  const recovery = air.exceptions.filter(item => item.kind === "offload" || item.kind === "rebook");
  const latest = recovery.at(-1);
  if (!latest) return false;
  if (recovery.some(item => !item.resolved)) return true;
  if (latest.kind === "rebook") {
    const lastOffload = recovery.findLast(item => item.kind === "offload");
    // Releasing a flag or editing a text field is not an approved replacement schedule.
    return !validRebook(latest.previousFlight, latest.revisedFlight, latest.actual)
      || Boolean(lastOffload && Date.parse(latest.actual) < Date.parse(lastOffload.actual))
      || !sameDeparture(air.flight, latest.revisedFlight) || instant(air.flight.eta) !== instant(latest.revisedFlight.eta);
  }
  // Confirm original-flight reacceptance only with a post-offload actual load record tied to this flight version.
  return !air.flight.number || !sameDeparture(air.flight, latest.previousFlight)
    || instant(air.flight.eta) !== instant(latest.previousFlight.eta)
    || !loaded || Date.parse(loaded) < Date.parse(latest.actual);
}

const issueStages = { delay: 2, offload: 2, rebook: 2, cargo_conflict: 1, customs_hold: 1, delivery_issue: 4 } as const;
export function airProgress(air: AirFulfillment) {
  const actual = (key: AirEventKey) => {
    const entry = currentAirEvent(air, key);
    return entry.confirmed ? entry.event?.actual ?? null : null;
  };
  const loaded = actual("loaded"), atd = actual("atd"), ata = actual("ata");
  // Only compare confirmed timestamps for this flight and the currently contracted delivery scope.
  const release = actual("terminalRelease");
  const handover = air.scope === "airport" ? actual("airportHandover") : air.scope === "door" ? actual("pod") : null;
  const before = (time: string | null, prior: string | null) => Boolean(time && prior && Date.parse(time) < Date.parse(prior));
  const flightOrderConflict = before(atd, loaded);
  const arrivalOrderConflict = before(ata, atd);
  // Keep both uploaded references unchanged for audit. Compare their actual instants, not display time.
  const exportOrderConflict = before(atd, actual("exportRelease"));
  const awaitingFlight = awaitingFlightConfirmation(air, loaded);
  const delivery = air.scope === "airport" ? "机场交接" : "派送签收";
  const conflicts = {
    departure: flightOrderConflict ? "实际起飞早于实际装机" : null,
    arrival: arrivalOrderConflict ? "实际到达早于实际起飞" : before(release, ata) ? "货站放货早于实际到达" : null,
    delivery: before(handover, ata) ? delivery + "早于实际到达" : before(handover, release) ? delivery + "早于货站放货" : null,
    booking: null, cargo_acceptance: exportOrderConflict ? "出口实际放行晚于起飞" : null,
  };
  const states = airStages.map((stage, index) => {
    const items = stage.tasks.filter((task) => !task.scope || task.scope === air.scope)
      .map((task) => ({ ...task, ...currentAirEvent(air, task.key) }));
    const active = items.filter(({ optional, event }) => !optional || event);
    const pending = active.find(({ confirmed, event, key }) => !confirmed && event?.status !== "na"
      && !(key === "customsUpdate" && currentAirEvent(air, "exportRelease").confirmed));
    const issues = air.exceptions.filter((issue) => !issue.resolved && issueStages[issue.kind] === index);
    const conflictReason = conflicts[stage.key];
    const timeConflict = Boolean(conflictReason);
    const blocked = timeConflict || issues.length > 0 || active.some(({ event }) => event?.status === "exception")
      || stage.key === "departure" && awaitingFlight;
    return { ...stage, items, pending, active, issues, blocked, timeConflict, conflictReason,
      complete: !blocked && !pending && active.some(({ confirmed }) => confirmed) };
  });
  return { stages: states, complete: states.every(({ complete }) => complete),
    departed: loaded && atd && !flightOrderConflict && !exportOrderConflict && !awaitingFlight ? atd : null,
    arrived: loaded && atd && ata && !flightOrderConflict && !arrivalOrderConflict && !exportOrderConflict && !awaitingFlight ? ata : null,
    next: states.find(({ complete }) => !complete), awaitingFlight, exportOrderConflict };
}

export function displayAirTime(value: string, pod: string, atDestination: boolean) {
  const zone = atDestination ? destinationZone(pod) : "Asia/Shanghai";
  const local = zone ? new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" })
    .format(new Date(value)) : value;
  return zone ? `${local} ${zone}（原记 ${value}）` : local;
}
