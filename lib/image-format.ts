export const maxImageBytes = 5 * 1024 * 1024;
const imageExtensions = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif", "avif"] as const;
type ImageExtension = typeof imageExtensions[number];
export type ImageKind = Exclude<ImageExtension, "jpg" | "heif">;
export const imageAccept = [...imageExtensions.map(extension => "." + extension), "image/*"].join(",");

export function attachmentExtension(name: string) {
  return name.toLowerCase().split(".").slice(1).at(-1) ?? "";
}

export function isImageUpload({ name, type }: Pick<File, "name" | "type">) {
  const extension = attachmentExtension(name);
  return !["pdf", "txt", "eml"].includes(extension)
    && (imageExtensions.some(kind => kind === extension) || /^image\//i.test(type));
}

export function isVisionImage(kind: ImageKind | null): kind is "png" | "jpeg" | "webp" {
  return kind === "png" || kind === "jpeg" || kind === "webp";
}

export function sniffImageKind(bytes: Uint8Array): ImageKind | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, i) => bytes[i] === value)) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "gif";
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "bmp";
  if (bytes.length < 16 || ascii(4, 8) !== "ftyp") return null;
  const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  if (size < 16) return null;
  const brands = [ascii(8, 12)];
  for (let i = 16; i + 4 <= Math.min(bytes.length, size); i += 4) brands.push(ascii(i, i + 4));
  if (brands.some(brand => brand === "avif" || brand === "avis")) return "avif";
  return brands.some(brand => ["heic", "heix", "mif1", "msf1", "hevc"].includes(brand)) ? "heic" : null;
}
