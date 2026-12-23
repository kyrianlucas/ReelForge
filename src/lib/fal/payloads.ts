type Job = { prompt: string; seconds: number | null; aspectRatio: string };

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
  "seedance-fast": ({ prompt, seconds, aspectRatio }) => ({
    prompt,
    aspect_ratio: aspectRatio,
    resolution: "720p", // the price in the table is for 720p
    duration: String(seconds),
    enable_safety_checker: true,
  }),
  "kling-turbo": ({ prompt, seconds, aspectRatio }) => ({
    prompt,
    aspect_ratio: aspectRatio,
    duration: String(seconds),
  }),
};

export function buildInput(modelId: string, job: Job): Record<string, unknown> {
  const build = inputs[modelId];
  if (!build) throw new Error(`No input is defined for model ${modelId}`);
  return build(job);
}

/** Finds the finished file in fal's answer, or null if there isn't a usable one. */
export function findResultUrl(kind: "image" | "video", payload: unknown): string | null {
  const answer = payload as { images?: { url?: unknown }[]; video?: { url?: unknown } } | null | undefined;
  const url = kind === "image" ? answer?.images?.[0]?.url : answer?.video?.url;
  if (typeof url !== "string" || !URL.canParse(url)) return null;
  const { protocol, hostname } = new URL(url);
  // Plain http is only for the pretend fal on this computer.
  return protocol === "https:" || (protocol === "http:" && hostname === "localhost") ? url : null;
}
