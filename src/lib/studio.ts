import "server-only";
import { createClient } from "@/lib/supabase/server";

type PriceRow = {
  model_id: string;
  name: string;
  tagline: string;
  kind: "image" | "video";
  aspect_ratios: string[];
  seconds: number | null;
  credits: number;
};

export type StudioModel = Pick<PriceRow, "name" | "tagline" | "kind"> & {
  id: string;
  aspectRatios: string[];
  /** One entry per video length, or a single entry without a length for images. */
  options: { seconds: number | null; credits: number }[];
};

export type Take = {
  id: string;
  model_id: string;
  prompt: string;
  seconds: number | null;
  aspect_ratio: string;
  status: "queued" | "running" | "succeeded" | "failed";
  credits: number;
  /** Whole days until the files are deleted. Zero means they are gone. Null while there is no file. */
  days_left: number | null;
  failure: "rejected" | "failed" | "timed_out" | "blocked" | null;
};

/** The models on offer, with prices worked out by the database. */
export async function getStudioModels(): Promise<StudioModel[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_prices");
  if (error) throw new Error(`Could not load prices: ${error.message}`);

  const models = Map.groupBy(data as PriceRow[], (row) => row.model_id);
  return [...models.values()].map((rows) => {
    const { model_id: id, name, tagline, kind, aspect_ratios: aspectRatios } = rows[0]!;
    return { id, name, tagline, kind, aspectRatios, options: rows.map(({ seconds, credits }) => ({ seconds, credits })) };
  });
}

/** The signed-in user's latest generations. Row Level Security limits it to their own. */
export async function getMyTakes(): Promise<Take[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("generations")
    .select("id, model_id, prompt, seconds, aspect_ratio, status, credits, failure, expires_at")
    .order("created_at", { ascending: false })
    .limit(24)
    .overrideTypes<(Omit<Take, "days_left"> & { expires_at: string | null })[], { merge: false }>();
  if (error) throw new Error(`Could not load your takes: ${error.message}`);
  const now = Date.now();
  return data.map(({ expires_at: expiresAt, ...take }) => ({
    ...take,
    days_left: expiresAt && Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 86_400_000)),
  })) as Take[];
}
