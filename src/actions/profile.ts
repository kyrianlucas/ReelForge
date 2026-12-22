"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { profileSchema, toFieldErrors, type FormState } from "@/lib/validation";

export async function updateDisplayName(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const values = { displayName: String(formData.get("displayName") ?? "") };
  const parsed = profileSchema.safeParse(values);
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.data.displayName })
    .eq("id", user.id);
  if (error) return { error: "Your name wasn't saved. Try again in a moment.", values };

  revalidatePath("/studio");
  return { notice: "Name saved.", values: parsed.data };
}
