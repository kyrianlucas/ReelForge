import "server-only";
import sharp, { type OutputInfo } from "sharp";
import type { Category } from "@/lib/content-filter";
import { checkPictures, logBlocked } from "@/lib/moderation";

// Vercel refuses requests over 4.5 MB. The browser shrinks pictures before sending them.
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MIN_SIDE = 300;
const MAX_SIDE = 2048;
// The video models refuse pictures that are more stretched than this.
const MAX_RATIO = 2.5;
// A tiny file can unpack into an enormous picture and exhaust the server's memory.
const MAX_PIXELS = 50_000_000;
const FORMATS = ["jpeg", "png", "webp"];

export type UploadResult =
  | { ok: true; image: Buffer; width: number; height: number }
  | { ok: false; reason: "too_big" | "wrong_type" | "too_small" | "too_narrow" }
  | { ok: false; reason: "blocked"; category: Category };

/**
 * Turns an uploaded file into a picture that is safe to store and send to a model.
 *
 * It ignores the file's name and claimed type, and reads the real contents. The
 * picture is then drawn again as a new JPEG, which removes anything hidden in the
 * file, including the GPS location that phones add to photos.
 */
export async function prepareUpload(userId: string, file: Uint8Array): Promise<UploadResult> {
  if (file.byteLength > MAX_UPLOAD_BYTES) return { ok: false, reason: "too_big" };

  let output: { data: Buffer; info: OutputInfo };
  try {
    const picture = sharp(file, { limitInputPixels: MAX_PIXELS, failOn: "error" });
    const { format, width, height } = await picture.metadata();
    if (!format || !FORMATS.includes(format)) return { ok: false, reason: "wrong_type" };
    if (Math.min(width, height) < MIN_SIDE) return { ok: false, reason: "too_small" };
    if (Math.max(width / height, height / width) > MAX_RATIO) return { ok: false, reason: "too_narrow" };
    output = await picture
      .rotate() // applies the phone's "this way up" note before it is removed
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    return { ok: false, reason: "wrong_type" };
  }

  // If the check can't be reached, this throws and the upload isn't accepted.
  const check = await checkPictures([output.data]);
  if (!check.allowed) {
    await logBlocked(userId, "upload", check.category, "ai");
    return { ok: false, reason: "blocked", category: check.category };
  }
  return { ok: true, image: output.data, width: output.info.width, height: output.info.height };
}
