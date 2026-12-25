import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import sharp from "sharp";

export const MAX_RESULT_BYTES = 50 * 1024 * 1024;
const PREVIEW_WIDTH = 640;
const MAX_FRAMES = 12;

/** The file itself is no good, so trying again won't help. */
export class UnusableFile extends Error {}

export type PreparedFile = {
  bytes: Buffer;
  type: string;
  extension: string;
  /** A small WebP picture for the gallery. */
  preview: Buffer;
  /** JPEG pictures for the content check: the picture itself, or one per second of video. */
  frames: Buffer[];
};

/** Downloads a finished file, and stops as soon as it is larger than we accept. */
export async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok || !response.body) throw new Error(`The finished file answered ${response.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_RESULT_BYTES) throw new UnusableFile("The finished file is too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Checks what the file really is, and makes the small pictures we need from it. */
export async function prepareFile(kind: "image" | "video", bytes: Buffer): Promise<PreparedFile> {
  if (kind === "image") {
    const { format } = await readable(() => sharp(bytes).metadata());
    if (format !== "jpeg" && format !== "png" && format !== "webp") throw new UnusableFile("Not a picture we accept");
    const [preview, frame] = await readable(() => Promise.all([makePreview(bytes), makeFrame(bytes)]));
    return { bytes, type: `image/${format}`, extension: format === "jpeg" ? "jpg" : format, preview, frames: [frame] };
  }

  const format = videoFormat(bytes);
  if (!format) throw new UnusableFile("Not a video we accept");
  const frames = await videoFrames(bytes, format.reader);
  return { bytes, type: format.type, extension: format.extension, preview: await makePreview(frames[0]!), frames };
}

async function readable<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    throw new UnusableFile("The picture can't be read", { cause });
  }
}

const makePreview = (picture: Buffer) =>
  sharp(picture).rotate().resize({ width: PREVIEW_WIDTH, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
const makeFrame = (picture: Buffer) =>
  sharp(picture)
    .rotate()
    .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 80 })
    .toBuffer();

/** Recognises MP4 and WebM by their first bytes, not by their name. */
function videoFormat(bytes: Buffer) {
  if (bytes.toString("latin1", 4, 8) === "ftyp") return { type: "video/mp4", extension: "mp4", reader: "mp4" };
  if (bytes.toString("hex", 0, 4) === "1a45dfa3") return { type: "video/webm", extension: "webm", reader: "matroska" };
  return null;
}

/** Takes one picture for every second of the video. */
async function videoFrames(bytes: Buffer, reader: string): Promise<Buffer[]> {
  if (!ffmpegPath) throw new Error("ffmpeg isn't available on this system");
  const folder = await mkdtemp(join(tmpdir(), "reelforge-"));
  try {
    await writeFile(join(folder, "video"), bytes);
    try {
      await promisify(execFile)(
        ffmpegPath,
        [
          ["-nostdin", "-v", "error"],
          // Read only this file, and only as the format we recognised.
          ["-protocol_whitelist", "file", "-f", reader, "-i", "video"],
          ["-map", "0:v:0", "-vf", "fps=1,scale=1024:1024:force_original_aspect_ratio=decrease"],
          ["-frames:v", String(MAX_FRAMES), "-q:v", "4", "frame-%02d.jpg"],
        ].flat(),
        { cwd: folder, timeout: 30_000 },
      );
    } catch (error) {
      const { killed, code } = error as { killed?: boolean; code?: unknown };
      // A number is ffmpeg's own "I can't read this". Anything else is our problem.
      if (killed || typeof code !== "number") throw error;
      throw new UnusableFile("The video can't be read", { cause: error });
    }
    const names = (await readdir(folder)).filter((name) => name.startsWith("frame-")).sort();
    if (names.length === 0) throw new UnusableFile("The video has no pictures");
    return await Promise.all(names.map((name) => readFile(join(folder, name))));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
