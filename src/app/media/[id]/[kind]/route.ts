import { z } from "zod";
import { LINK_SECONDS, linkTo } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

const paramsSchema = z.object({ id: z.uuid(), kind: z.enum(["preview", "file", "download"]) });
const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * Sends the owner of a take to a private link that works for an hour.
 *
 * The browser remembers the answer for most of that hour. Otherwise it would get a
 * new link on every visit and download the same picture again, which costs money.
 */
export async function GET(_request: Request, { params }: RouteContext<"/media/[id]/[kind]">) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return notFound();
  const { id, kind } = parsed.data;

  // Row Level Security only finds the visitor's own takes, and nothing when signed out.
  const supabase = await createClient();
  const { data: take } = await supabase
    .from("generations")
    .select("file_path, preview_path, expires_at")
    .eq("id", id)
    .eq("status", "succeeded")
    .gt("expires_at", new Date().toISOString())
    .maybeSingle<{ file_path: string; preview_path: string; expires_at: string }>();
  if (!take) return notFound();

  const extension = take.file_path.split(".").pop();
  const link =
    kind === "download"
      ? await linkTo(take.file_path, `reelforge-${id.slice(0, 8)}.${extension}`)
      : await linkTo(kind === "preview" ? take.preview_path : take.file_path);

  const cache = kind === "download" ? "no-store" : `private, max-age=${LINK_SECONDS - 600}`;
  // Vary: someone else signing in on this browser doesn't get the remembered answer.
  return new Response(null, { status: 307, headers: { Location: link, "Cache-Control": cache, Vary: "Cookie" } });
}
