import { isImageUpload, maxImageBytes, sniffImageKind } from "./image-format";

async function drawJpeg(source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, 2048 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.88));
}

async function transcode(file: Blob) {
  const bitmap = await globalThis.createImageBitmap?.(file).catch(() => null);
  if (bitmap) {
    try { return await drawJpeg(bitmap, bitmap.width, bitmap.height); }
    finally { bitmap.close(); }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await drawJpeg(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function prepareAttachmentImage(file: File) {
  if (!file.size || !isImageUpload(file)) return { file };
  try {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const initial = sniffImageKind(head);
    if ((initial === "jpeg" || initial === "png") && file.size <= maxImageBytes) return { file };
    const kind = initial ?? (String.fromCharCode(...head.subarray(4, 8)) === "ftyp"
      ? sniffImageKind(new Uint8Array(await file.slice(0, 4096).arrayBuffer())) : null);
    if (!kind) return { file };
    const jpeg = await transcode(file.slice(0, file.size, "image/" + kind)).catch(() => null);
    if (jpeg?.type === "image/jpeg" && jpeg.size > 0 && jpeg.size <= maxImageBytes) {
      return { file: new File([jpeg], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: jpeg.type, lastModified: file.lastModified }) };
    }
    // Keep the original in the picker when sending it would exceed the server limit.
    if (file.size > maxImageBytes) return { file, manualOnly: true };
  } catch {}
  return { file };
}
