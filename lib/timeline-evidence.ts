export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const EVIDENCE_ACCEPT = ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg";
const kinds = {
  pdf: { mime: "application/pdf", head: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  png: { mime: "image/png", head: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  jpeg: { mime: "image/jpeg", head: [0xff, 0xd8, 0xff] },
} as const;
type EvidenceMime = (typeof kinds)[keyof typeof kinds]["mime"];
type OrderScope = { id: string; confirmed_at: string; inquiry_id?: string };
type OceanReceipt = { confirmed_at?: string | null; evidence_reference?: string };
type AirReceipt = { recorded: string; cargoVersion: number; flightVersion: number };

export function oceanEvidenceScope(order: OrderScope, key: string, receipt: OceanReceipt, part?: string) {
  return JSON.stringify(["ocean", order.id, order.confirmed_at, order.inquiry_id ?? "", key, part ?? "", receipt.confirmed_at]);
}

export function airEvidenceScope(order: OrderScope, key: string, record: AirReceipt) {
  return JSON.stringify(["air", order.id, order.confirmed_at, order.inquiry_id ?? "", key, record.recorded, record.cargoVersion, record.flightVersion]);
}

export async function inspectEvidence(file: Pick<File, "name" | "type" | "size" | "slice">): Promise<EvidenceMime> {
  const ext = file.name.toLowerCase().split(".").pop();
  const kind = ext === "pdf" ? kinds.pdf : ext === "png" ? kinds.png : ext === "jpg" || ext === "jpeg" ? kinds.jpeg : null;
  if (!kind || file.type && file.type !== kind.mime) throw new RangeError("只支持 PDF、JPG/JPEG、PNG 凭证。");
  if (!file.size || file.size > MAX_EVIDENCE_BYTES) throw new RangeError("文件不能为空，且不得超过 5 MB。");
  const bytes = new Uint8Array(await file.slice(0, kind.head.length).arrayBuffer());
  if (!kind.head.every((byte, index) => bytes[index] === byte)) throw new RangeError("文件内容与格式不符，请重新选择原始凭证。");
  return kind.mime;
}

export type EvidenceDocument = {
  id: string; scope: string; title: string; mime: EvidenceMime;
  bytes: number; savedAt: string; blob: Blob;
};

const dbName = "tradepilot-timeline-evidence";
const storeName = "documents";
export const evidenceChanged = "tradepilot:timeline-evidence";
const unavailable = () => new RangeError("凭证未保存。浏览器存储不可用或空间不足，文字已保留，可重试或移除文件后保存。");

function dbConnection(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName, { keyPath: "id" }).createIndex("scope", "scope");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(unavailable());
  });
}

async function runStore<T>(mode: IDBTransactionMode, task: (store: IDBObjectStore) => IDBRequest<T>) {
  let db: IDBDatabase | undefined;
  try {
    db = await dbConnection();
    const openDb = db;
    return await new Promise<T>((resolve, reject) => {
      const tx = openDb.transaction(storeName, mode);
      const request = task(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(unavailable());
    });
  } catch { throw unavailable(); }
  finally { db?.close(); }
}

export async function getEvidenceDocuments(scope: string) {
  const documents = await runStore("readonly", store => store.index("scope").getAll(IDBKeyRange.only(scope))) as EvidenceDocument[];
  return documents.sort((a, b) => a.savedAt.localeCompare(b.savedAt));
}

export async function clearTimelineEvidence() {
  await runStore("readwrite", store => store.clear());
}

/** Explicit reset of AIR-01 removes only that synthetic order's local files. */
export async function clearAirDemoEvidence(order: OrderScope) {
  const prefix = JSON.stringify(["air", order.id, order.confirmed_at, order.inquiry_id ?? ""]).slice(0, -1) + ",";
  await runStore("readwrite", store => {
    const cursor = store.index("scope").openCursor(IDBKeyRange.bound(prefix, prefix + "\uffff"));
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (entry) { entry.delete(); entry.continue(); }
    };
    return cursor;
  });
}

/** Files never enter the order, its reusable summary, or a request to the server. */
export async function saveWithEvidence(file: File | null, scope: string | null, commit: () => void) {
  if (!file) { commit(); return; }
  if (!scope) throw new RangeError("请先登记可绑定的凭证记录。");
  const mime = await inspectEvidence(file);
  const title = file.name.replace(/[\x00-\x1f\x7f\\/]/g, "_").slice(0, 160);
  const id = crypto.randomUUID();
  const document: EvidenceDocument = { id, scope, title, mime, bytes: file.size, savedAt: new Date().toISOString(),
    blob: file.slice(0, file.size, mime) };
  // Save before confirming: failure must not leave only a completed timeline record.
  await runStore("readwrite", store => store.add(document));
  try { commit(); }
  catch (error) {
    await runStore("readwrite", store => store.delete(id)).catch(() => undefined);
    throw error;
  }
  window.dispatchEvent(new CustomEvent(evidenceChanged, { detail: scope }));
}
