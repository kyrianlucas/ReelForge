import "server-only";
import { blockedMessages } from "@/lib/content-filter";
import { downloadFile, savePicture } from "@/lib/storage";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { prepareUpload } from "@/lib/uploads";

export type PictureResult = { id: string; error?: undefined } | { id?: undefined; error: string };

const refusals = {
  account_suspended: "Your account is suspended, so you can't add pictures right now.",
  too_fast: "That's a lot of pictures at once. Wait a minute, then try again.",
  daily_limit: "You've reached today's limit for new pictures. Try again tomorrow.",
  too_big: "That picture is too large. Try a smaller one.",
  wrong_type: "Use a JPEG, PNG or WebP picture.",
  too_small: "That picture is too small. Each side needs at least 300 pixels.",
  too_narrow: "That picture is too long and narrow to animate. Crop it a little first.",
};

/** Checks a picture and stores it for a day, ready to be animated. */
export async function addPicture(userId: string, file: Uint8Array): Promise<PictureResult> {
  const database = createAdminClient();
  const id = crypto.randomUUID();
  // Counts the attempt first, so nobody can keep the picture check busy.
  const { data: answer, error } = await database.rpc("start_upload", { p_user_id: userId, p_id: id });
  if (error) throw new Error(`start_upload: ${error.message}`);
  if (answer !== "ok") return { error: refusals[answer as keyof typeof refusals] };

  const result = await prepareUpload(userId, file);
  if (!result.ok) {
    return { error: result.reason === "blocked" ? blockedMessages[result.category] : refusals[result.reason] };
  }
  const path = await savePicture(userId, id, result.image);
  const finished = await database.rpc("finish_upload", { p_id: id, p_path: path });
  if (finished.error) throw new Error(`finish_upload: ${finished.error.message}`);
  return { id };
}

/** Copies one of the signed-in user's own finished pictures, so it can be animated. */
export async function addPictureFromTake(userId: string, takeId: string): Promise<PictureResult> {
  // Row Level Security only finds the visitor's own takes.
  const supabase = await createClient();
  const { data: take } = await supabase
    .from("generations")
    .select("file_path")
    .eq("id", takeId)
    .eq("status", "succeeded")
    .is("seconds", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle<{ file_path: string }>();
  if (!take) return { error: "That picture is no longer available." };
  return addPicture(userId, await downloadFile(take.file_path));
}

/** The id, if it is a picture the signed-in user can animate right now. */
export async function findMyPicture(id: string): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("uploads")
    .select("id")
    .eq("id", id)
    .not("path", "is", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle<{ id: string }>();
  return data?.id ?? null;
}
