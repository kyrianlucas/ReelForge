"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { sendAlerts } from "@/lib/alerts";
import { requireUser } from "@/lib/auth";
import { addPicture, addPictureFromTake, type PictureResult } from "@/lib/pictures";
import { reportProblem } from "@/lib/report";
import { removeFiles } from "@/lib/storage";
import { createAdminClient } from "@/lib/supabase/admin";
import type { FormState } from "@/lib/validation";

const takeSchema = z.object({ takeId: z.uuid() });
const WENT_WRONG = "Something went wrong on our side. Try again in a moment.";

async function tryAdding(add: () => Promise<PictureResult>): Promise<PictureResult> {
  try {
    const result = await add();
    if (result.error) after(() => sendAlerts().catch((error) => reportProblem("Alerts were not sent", error)));
    return result;
  } catch (error) {
    reportProblem("A picture could not be added", error);
    return { error: WENT_WRONG };
  }
}

/** Takes a picture from the user's device. */
export async function uploadPicture(formData: FormData): Promise<PictureResult> {
  const user = await requireUser();
  const file = formData.get("picture");
  if (!(file instanceof File)) return { error: "Choose a picture first." };
  return tryAdding(async () => addPicture(user.id, new Uint8Array(await file.arrayBuffer())));
}

/** Puts a finished picture in the studio, ready to be animated. */
export async function animateTake(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const { takeId } = takeSchema.parse(Object.fromEntries(formData));
  const { id, error } = await tryAdding(() => addPictureFromTake(user.id, takeId));
  if (error) return { error };
  redirect(`/studio?picture=${id}`);
}

/** Deletes the files of a finished take and hides it from the gallery. */
export async function deleteTake(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const { takeId } = takeSchema.parse(Object.fromEntries(formData));
  const { data, error } = await createAdminClient().rpc("delete_take", { p_user_id: user.id, p_id: takeId });
  if (error) {
    reportProblem("A take could not be deleted", error);
    return { error: WENT_WRONG };
  }
  // It is already hidden. If this fails, the timer deletes the files within ten minutes.
  await removeFiles((data as { path: string }[]).map(({ path }) => path)).catch((error) =>
      reportProblem("Files were not deleted yet", error),
    );
  revalidatePath("/studio");
  revalidatePath("/gallery");
  return {};
}
