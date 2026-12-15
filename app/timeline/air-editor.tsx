import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, Dialog, Input, Textarea } from "@/components/ui";
import {
  airCustomsLabels, airExceptionLabels, airRoleLabels, airStages, airStatus, changeAirSettings,
  recordAirEvent, resolveAirIssue, saveAirCargo, saveAirFlight, saveAirLeg,
} from "@/lib/air-fulfillment";
import { airRoleKeys, type AirCargo, type AirEvent, type AirEventKey, type AirException, type AirFulfillment } from "@/shared/air-fulfillment";
import { airEvidenceScope, saveWithEvidence } from "@/lib/timeline-evidence";
import type { DemoOrder } from "@/shared/schema";
import { EvidencePicker } from "./evidence-files";
import styles from "./timeline.module.css";

export type AirEdit = { kind: "event"; key: AirEventKey } | { kind: "resolve"; index: number }
  | { kind: "settings" | "observed" | "final" | "flight" | "issue" | "leg" };

const settlementChoices = { pending: "待核账", checked: "已核对", settled: "已结算" } as const;
export { settlementChoices };
export const warehouseChoices = { partner: "客户送指定合作仓", self: "客户自报自进" } as const;
export const scopeChoices = { airport: "机场到机场", door: "到门派送" } as const;
const customsChoices = { customer: "客户安排出口报关", forwarder: "货代安排出口报关" } as const;
const titleByKind = { settings: "委托与责任人", observed: "录入到仓复磅", final: "确认最终件重尺",
  flight: "编辑航班计划", issue: "登记异常／改配", resolve: "解除异常", leg: "登记中转航段" };

export function AirSelect({ label, name, value, choices, empty }: {
  label: string; name: string; value?: string | null; choices: Record<string, string>; empty?: string;
}) {
  return <label className={styles.formField}>{label}
    <select name={name} defaultValue={value ?? ""} className={styles.airSelect}>
      {empty && <option value="">{empty}</option>}
      {Object.entries(choices).map(([key, option]) => <option key={key} value={key}>{option}</option>)}
    </select>
  </label>;
}
function field(label: string, name: string, value?: string | number | null, placeholder?: string) {
  return <label className={styles.formField}>{label}
    <Input name={name} defaultValue={value ?? ""} maxLength={160} placeholder={placeholder} />
  </label>;
}
function timeField(label: string, name: string, value?: string | null) {
  return field(label, name, value, "2026-12-06T13:15+08:00");
}
const operatorField = (name = "operator") => field("操作人或岗位", name);

type Read = (name: string) => string;

function recordInput(read: Read, status: AirEvent["status"]) {
  return { status, planned: read("planned"), actual: read("actual"), evidence: read("evidence"), operator: read("operator"), reason: read("reason"),
    customsStatus: (read("customsStatus") || undefined) as AirEvent["customsStatus"] };
}
function flightInput(read: Read) {
  return { number: read("number") || null, cutoff: read("cutoff") || null, etd: read("etd") || null,
    eta: read("eta") || null, cargoExpected: read("cargoExpected") || null };
}
function cargoInput(read: Read): AirCargo {
  const groups = read("groups").split("\n").filter((line) => line.trim()).map((line) => {
    const parts = line.trim().split(/[\s×xX,，]+/).map(Number);
    if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value) || value <= 0) || !Number.isInteger(parts[0])) {
      throw new RangeError("每组箱规按「件数 长 宽 高」填写，单位 cm，每行一组。");
    }
    const [pieces, length, width, height] = parts;
    return { pieces, length, width, height };
  });
  return { pieces: Number(read("pieces")), grossKg: Number(read("gross")), volumeM3: !groups.length && read("volume") ? Number(read("volume")) : null, groups };
}

export function AirEditor({ order, air: snapshot, edit, onClose, onSave }: {
  order: DemoOrder;
  air: AirFulfillment; edit: AirEdit; onClose: () => void; onSave: (update: (latest: AirFulfillment) => AirFulfillment) => void;
}) {
  const [air] = useState(snapshot);
  const [error, setError] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const task = edit.kind === "event" ? airStages.flatMap(({ tasks }) => tasks).find(({ key }) => key === edit.key) : undefined;
  const current = task ? air.events[task.key] : undefined;
  const isCargo = edit.kind === "observed" || edit.kind === "final";
  const isFlight = edit.kind === "flight" || edit.kind === "issue";
  const cargo = edit.kind === "final" ? air.final?.cargo ?? air.observed : air.observed ?? air.booked;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const data = new FormData(event.currentTarget);
    const read: Read = (name) => String(data.get(name) ?? "").trim();
    try {
      const proposed = (() => {
        const latest = air;
        switch (edit.kind) {
          case "event":
            return recordAirEvent(latest, edit.key, recordInput(read, read("status") as AirEvent["status"]));
          case "settings":
            return changeAirSettings(latest, (read("mode") || null) as AirFulfillment["warehouseMode"],
              (read("scope") || null) as AirFulfillment["scope"], (read("customs") || null) as AirFulfillment["customsArrangement"],
              Object.fromEntries(airRoleKeys.map((key) => [key, read(key) || null])), read("nextUpdate"));
          case "observed":
          case "final":
            return saveAirCargo(latest, edit.kind, { cargo: cargoInput(read), divisor: Number(read("divisor")),
              approvedWeight: read("approved") ? Number(read("approved")) : null, record: recordInput(read, "confirmed") });
          case "flight":
            return saveAirFlight(latest, flightInput(read));
          case "issue":
            return saveAirFlight(latest, flightInput(read), { kind: read("issue") as AirException["kind"],
              actual: read("actual"), nextUpdate: read("nextUpdate"), reason: read("reason"), evidence: read("evidence"), operator: read("operator") });
          case "leg":
            return saveAirLeg(latest, { number: read("number"), from: read("from"), to: read("to"),
              etd: read("etd") || null, eta: read("eta") || null, atd: read("atd") || null, ata: read("ata") || null,
              evidence: read("evidence") || null, operator: read("operator") });
          case "resolve":
            return resolveAirIssue(latest, edit.index, read("evidence"), read("operator"));
        }
      })();
      const key = edit.kind === "event" ? edit.key : edit.kind === "observed" ? "weigh" : edit.kind === "final" ? "cargo-final" : null;
      const record = edit.kind === "final" ? proposed.final?.record : edit.kind === "event" ? proposed.events[edit.key]
        : edit.kind === "observed" ? proposed.events.weigh : undefined;
      await saveWithEvidence(proof, key && record ? airEvidenceScope(order, key, record) : null, () => {
        onSave(latest => {
          if (JSON.stringify(latest) !== JSON.stringify(air)) throw new RangeError("本票已在另一窗口更新，请关闭后重新打开表单。");
          return proposed;
        });
      });
      onClose();
    } catch (cause) {
      setError(cause instanceof RangeError ? cause.message : "未保存，请核对表单格式或浏览器存储权限。");
    } finally { pending.current = false; setBusy(false); }
  }

  let fields: ReactNode;
  if (edit.kind === "settings") fields = <>
    <AirSelect label="入仓方式" name="mode" value={air.warehouseMode} choices={warehouseChoices} empty="待确认" />
    <AirSelect label="委托范围" name="scope" value={air.scope} choices={scopeChoices} empty="待确认" />
    <AirSelect label="出口报关安排" name="customs" value={air.customsArrangement} choices={customsChoices} empty="待确认" />
    <div className={styles.airEditGrid}>{airRoleKeys.map((key) => <div key={key}>{field(airRoleLabels[key] + "负责人", key, air.roles[key], "待确认")}</div>)}</div>
    {timeField("下次更新时间（含时区）", "nextUpdate", air.nextUpdate)}
  </>;
  else if (isCargo) fields = <>
    <div className={styles.airEditGrid}>
      {field("总件数", "pieces", cargo?.pieces)}{field("毛重 kg", "gross", cargo?.grossKg)}
      {field("总体积 m³（无箱规时填写）", "volume", cargo?.volumeM3)}{field("计泡除数 cm³/kg", "divisor", air.divisor)}
    </div>
    <label className={styles.formField}>分组箱规（件数 长 宽 高，cm）
      <Textarea name="groups" rows={2} placeholder="24 65 50 48" defaultValue={cargo?.groups
        .map(({ pieces, length, width, height }) => [pieces, length, width, height].join(" ")).join("\n")} />
    </label>
    {edit.kind === "final" && field("人工确认计费重 kg（选填）", "approved", air.final?.approvedChargeableKg)}
    {timeField("实际时间（含时区）", "actual")}{field("凭据编号或来源摘要", "evidence")}
    {operatorField()}{field("修改原因或确认依据", "reason")}
  </>;
  else if (isFlight) fields = <>
    {edit.kind === "issue" && <AirSelect name="issue" label="异常类型" value="delay" choices={airExceptionLabels} />}
    {field("航班号／航段摘要", "number", air.flight.number)}
    <div className={styles.airEditGrid}>
      {timeField("交仓截点（含时区）", "cutoff", air.flight.cutoff)}
      {timeField("预计到仓（含时区）", "cargoExpected", air.flight.cargoExpected)}
      {timeField("预计起飞 ETD（含时区）", "etd", air.flight.etd)}
      {timeField("预计到达 ETA（含时区）", "eta", air.flight.eta)}
    </div>
    {edit.kind === "issue" && <>{timeField("实际时间（含时区）", "actual")}
      {timeField("下次更新时间（含时区）", "nextUpdate", air.nextUpdate)}
      {field("异常原因", "reason")}{field("凭据编号或来源摘要", "evidence")}{operatorField()}</>}
  </>;
  else if (edit.kind === "leg") fields = <>
    {field("航班号", "number")}
    <div className={styles.airEditGrid}>{field("航段起点 IATA", "from")}{field("航段终点 IATA", "to")}
      {timeField("预计起飞 ETD（含时区）", "etd")}{timeField("预计到达 ETA（含时区）", "eta")}
      {timeField("实际起飞 ATD（含时区）", "atd")}{timeField("实际到达 ATA（含时区）", "ata")}
    </div>
    {field("凭据编号或来源摘要", "evidence")}{operatorField()}
  </>;
  else if (edit.kind === "resolve") fields = <>{field("异常解除依据", "evidence")}{operatorField()}</>;
  else fields = <>
    <AirSelect label="子项状态" name="status" value={current?.status ?? (task?.key === "customsUpdate" ? "awaiting" : "confirmed")}
      choices={Object.fromEntries(Object.entries(airStatus).filter(([key]) => key !== "na" || task?.optional))} />
    {task?.key === "customsUpdate" && <AirSelect label="报关回执状态" name="customsStatus"
      value={current?.customsStatus} choices={airCustomsLabels} empty="待核" />}
    {timeField("计划时间（含时区）", "planned", current?.planned)}
    {timeField("实际时间（含时区）", "actual", current?.actual)}
    {field("凭据编号或来源摘要", "evidence", current?.evidence)}
    {field("操作人或岗位", "operator", current?.operator)}
    {field(task?.key === "customsUpdate" ? "报关回执状态／更新原因" : "修改、异常或不适用原因", "reason", current?.reason)}
  </>;

  return <Dialog open title={edit.kind === "event" ? task?.label ?? "登记空运子项" : titleByKind[edit.kind]} onClose={() => { if (!pending.current) onClose(); }}>
    <form className={styles.routeForm} onSubmit={save}>
      {air.demo && <p className="muted">演示订单 · 请使用模拟凭据。</p>}
      {fields}
      {(edit.kind === "event" || isCargo) &&
        <EvidencePicker file={proof} pick={file => { setProof(file); setError(""); }} disabled={busy} />}
      {error && <p role="alert" className="error-text">{error}</p>}
      <div><Button type="submit" disabled={busy}>{busy ? "保存中…" : "保存"}</Button></div>
    </form>
  </Dialog>;
}
