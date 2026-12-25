import "server-only";
import type { PreparedFile } from "@/lib/media";
import { createAdminClient } from "@/lib/supabase/admin";

const bucket = () => createAdminClient().storage.from("takes");

/** Links stop working after an hour, so a shared or leaked one is soon useless. */
export const LINK_SECONDS = 60 * 60;

/** Saves a take and its preview. Safe to repeat: the same take always gets the same paths. */
export async function saveFiles(userId: string, id: string, file: PreparedFile) {
  const filePath = `${userId}/${id}/take.${file.extension}`;
  const previewPath = `${userId}/${id}/preview.webp`;
  const answers = await Promise.all([
    bucket().upload(filePath, file.bytes, { contentType: file.type, upsert: true }),
    bucket().upload(previewPath, file.preview, { contentType: "image/webp", upsert: true }),
  ]);
  for (const { error } of answers) if (error) throw new Error(`Could not save take ${id}: ${error.message}`);
  return { filePath, previewPath };
}

/** Makes a private link that works for an hour. With a name, the browser downloads the file. */
export async function linkTo(path: string, downloadName?: string): Promise<string> {
  const { data, error } = await bucket().createSignedUrl(path, LINK_SECONDS, { download: downloadName });
  if (error) throw new Error(`Could not make a link: ${error.message}`);
  return data.signedUrl;
}

/** Deletes expired and left-over files. Returns how many. */
export async function deleteOldFiles(): Promise<number> {
  const { data, error } = await createAdminClient().rpc("get_files_to_delete");
  if (error) throw new Error(`get_files_to_delete: ${error.message}`);
  const paths = (data as { path: string }[]).map(({ path }) => path);
  if (paths.length === 0) return 0;
  const removed = await bucket().remove(paths);
  if (removed.error) throw new Error(`Could not delete old files: ${removed.error.message}`);
  return removed.data.length;
}
