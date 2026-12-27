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
  takes_picture: boolean;
};

export type StudioModel = Pick<PriceRow, "name" | "tagline" | "kind"> & {
  id: string;
  aspectRatios: string[];
  /** Can start a video from a picture. */
  takesPicture: boolean;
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
  /** Shared by two takes of the same shot. It is the id of the first one. */
  comparison_id: string | null;
  failure: "rejected" | "failed" | "timed_out" | "blocked" | null;
};

/** The models on offer, with prices worked out by the database. */
export async function getStudioModels(): Promise<StudioModel[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_prices");
  if (error) throw new Error(`Could not load prices: ${error.message}`);

  const models = Map.groupBy(data as PriceRow[], (row) => row.model_id);
  return [...models.values()].map((rows) => {
    const { model_id: id, name, tagline, kind, aspect_ratios: aspectRatios, takes_picture: takesPicture } = rows[0]!;
    const options = rows.map(({ seconds, credits }) => ({ seconds, credits }));
    return { id, name, tagline, kind, aspectRatios, takesPicture, options };
  });
}

type Search = { kind?: "image" | "video"; before?: string; limit: number };
type TakeRow = Omit<Take, "days_left"> & { expires_at: string | null; created_at: string };

/** The signed-in user's takes, newest first. Row Level Security limits it to their own. */
export async function getMyTakes({ kind, before, limit }: Search): Promise<{ takes: Take[]; older: string | null }> {
  const supabase = await createClient();
  let query = supabase
    .from("generations")
    .select("id, model_id, prompt, seconds, aspect_ratio, status, credits, comparison_id, failure, expires_at, created_at")
    .order("created_at", { ascending: false })
    .limit(limit + 1); // one extra tells us whether there is more
  if (kind === "image") query = query.is("seconds", null);
  if (kind === "video") query = query.not("seconds", "is", null);
  if (before) query = query.lt("created_at", before);
  const { data, error } = await query.overrideTypes<TakeRow[], { merge: false }>();
  if (error) throw new Error(`Could not load your takes: ${error.message}`);

  const extra = data[limit];
  // Both halves of a comparison have the same time. Never cut between them.
  const rows = data.slice(0, limit).filter((take) => take.created_at !== extra?.created_at);
  const now = Date.now();
  const takes = rows.map(({ expires_at: expiresAt, ...take }) => ({
    ...take,
    days_left: expiresAt ? Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 86_400_000)) : null,
  }));
  return { takes, older: extra ? (rows.at(-1)?.created_at ?? null) : null };
}