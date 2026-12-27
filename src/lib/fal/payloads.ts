type Job = {
  prompt: string;
  seconds: number | null;
  /** "auto" when the video starts from a picture, and so has its shape. */
  aspectRatio: string;
  pictureUrl?: string;
};

// Every size stays under one megapixel, because fal rounds up when it bills images.
const imageSizes: Record<string, { width: number; height: number }> = {
  "16:9": { width: 1280, height: 720 },
  "1:1": { width: 960, height: 960 },
  "9:16": { width: 720, height: 1280 },
};

const image = ({ prompt, aspectRatio }: Job) => ({
  prompt,
  image_size: imageSizes[aspectRatio],
  enable_safety_checker: true,
});

/** What each model expects from us. The keys match the "models" table. */
const inputs: Record<string, (job: Job) => Record<string, unknown>> = {
  "flux-schnell": (job) => ({ ...image(job), num_images: 1 }),
  "flux-2-pro": image,
  "seedance-fast": ({ prompt, seconds, aspectRatio, pictureUrl }) => ({
    prompt,
    ...(pictureUrl && { image_url: pictureUrl }),
    aspect_ratio: aspectRatio,
    resolution: "720p", // the price in the table is for 720p
    duration: String(seconds),
    enable_safety_checker: true,
  }),
  "kling-turbo": ({ prompt, seconds, aspectRatio, pictureUrl }) => ({
    prompt,
    // Kling has no shape setting when it starts from a picture.
    ...(pictureUrl ? { image_url: pictureUrl } : { aspect_ratio: aspectRatio }),
    duration: String(seconds),
  }),
};

export function buildInput(modelId: string, job: Job): Record<string, unknown> {
  const build = inputs[modelId];
  if (!build) throw new Error(`No input is defined for model ${modelId}`);
  return build(job);
}

export type FinishedJob =
  | { state: "succeeded"; url: string }
  | { state: "failed"; detail: string }
  /** fal's own safety checker marked the picture. */
  | { state: "blocked"; detail: string };

type Payload = { images?: { url?: unknown }[]; video?: { url?: unknown }; has_nsfw_concepts?: unknown[] };

/** Reads fal's answer. Returns null if there is no usable file in it. */
export function readResult(kind: "image" | "video", payload: unknown): FinishedJob | null {
  const answer = payload as Payload | null | undefined;
  if (answer?.has_nsfw_concepts?.includes(true)) return { state: "blocked", detail: "Marked by fal's safety checker" };

  const url = kind === "image" ? answer?.images?.[0]?.url : answer?.video?.url;
  if (typeof url !== "string" || !URL.canParse(url)) return null;
  const { protocol, hostname } = new URL(url);
  // Plain http is only for the pretend fal on this computer.
  const isSafe = protocol === "https:" || (protocol === "http:" && hostname === "localhost");
  return isSafe ? { state: "succeeded", url } : null;
}
