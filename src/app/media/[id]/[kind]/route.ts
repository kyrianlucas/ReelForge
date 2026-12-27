import { z } from "zod";
import { LINK_SECONDS, linkTo } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

const paramsSchema = z.object({ id: z.uuid(), kind: z.enum(["preview", "file", "download", "source"]) });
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
  // Our caching headers, for both kinds of file below.
  // Vary: someone else signing in on this browser does not get the remembered answer.
  const sendTo = (link: string, cache = `private, max-age=${LINK_SECONDS - 600}`) =>
    new Response(null, { status: 307, headers: { Location: link, "Cache-Control": cache, Vary: "Cookie" } });

  // A picture the visitor uploaded.
  if (kind === "source") {
    const { data: upload } = await supabase
      .from("uploads")
      .select("path")
      .eq("id", id)
      .not("path", "is", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle<{ path: string }>();
    return upload ? sendTo(await linkTo(upload.path)) : notFound();
  }

  const { data: take } = await supabase
    .from("generations")
    .select("file_path, preview_path, expires_at")
    .eq("id", id)
    .eq("status", "succeeded")
    .gt("expires_at", new Date().toISOString())
    .maybeSingle<{ file_path: string; preview_path: string; expires_at: string }>();
  if (!take) return notFound();

  const extension = take.file_path.split(".").pop();
  if (kind === "download") return sendTo(await linkTo(take.file_path, `reelforge-${id.slice(0, 8)}.${extension}`), "no-store");
  return sendTo(await linkTo(kind === "preview" ? take.preview_path : take.file_path));
}