"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { callAdmin, requireAdmin } from "@/lib/admin";
import { reportProblem } from "@/lib/report";
import { removeFiles } from "@/lib/storage";
import { createAdminClient } from "@/lib/supabase/admin";
import { toFieldErrors, type FormState } from "@/lib/validation";

const pauseSchema = z.object({ paused: z.enum(["true", "false"]) });
// An empty box would otherwise count as 0.
const number = z.string().trim().min(1, "Enter a number.").transform(Number);
const limitsSchema = z.object({
  markup: number.pipe(z.number("Enter a number.").min(1.25, "Use 1.25 or more.").max(10, "Use 10 or less.")),
  capUsd: number.pipe(z.number("Enter a number.").min(0, "Use 0 or more.").max(500, "Use 500 or less.")),
});
const accountSchema = z.object({
  userId: z.uuid(),
  suspend: z.enum(["true", "false"]),
  reason: z.string().trim().min(1, "Write a short reason.").max(300, "Use 300 characters or fewer."),
});
const refundSchema = z.object({ takeId: z.uuid() });
const deleteSchema = z.object({ userId: z.uuid() });

/** Every admin action: check who is asking, check the input, do it, then show fresh numbers. */
async function run<Schema extends z.ZodObject>(
  schema: Schema,
  formData: FormData,
  work: (input: z.infer<Schema>, adminId: string) => Promise<FormState>,
): Promise<FormState> {
  const admin = await requireAdmin();
  const input = Object.fromEntries([...formData].filter(([, value]) => typeof value === "string")) as Record<string, string>;
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error), values: input };
  try {
    const state = await work(parsed.data, admin.id);
    revalidatePath("/admin", "layout");
    return state;
  } catch (error) {
    reportProblem("An admin action failed", error);
    return { error: "That didn't work. Check what this page shows now, then try again.", values: input };
  }
}

export async function setPaused(_previous: FormState, formData: FormData) {
  return run(pauseSchema, formData, async ({ paused }, adminId) => {
    await callAdmin("admin_set_paused", adminId, { p_paused: paused === "true" });
    return {};
  });
}

export async function setLimits(_previous: FormState, formData: FormData) {
  return run(limitsSchema, formData, async ({ markup, capUsd }, adminId) => {
    const answer = await callAdmin<string>("admin_set_limits", adminId, { p_markup: markup, p_cap_usd: capUsd });
    if (answer === "out_of_range") return { error: "Those numbers are outside the safe range." };
    return { notice: answer === "saved" ? "Saved. New takes use these numbers." : "Nothing changed." };
  });
}

export async function setAccount(_previous: FormState, formData: FormData) {
  return run(accountSchema, formData, async ({ userId, suspend, reason }, adminId) => {
    const answer = await callAdmin<string>("admin_set_account", adminId, {
      p_user_id: userId,
      p_suspend: suspend === "true",
      p_reason: reason,
    });
    if (answer === "is_admin") return { error: "An admin account can't be suspended." };
    return { notice: suspend === "true" ? "Account suspended." : "Account is active again." };
  });
}

export async function refundTake(_previous: FormState, formData: FormData) {
  return run(refundSchema, formData, async ({ takeId }, adminId) => {
    const answer = await callAdmin<string>("admin_refund_take", adminId, { p_generation_id: takeId });
    return answer === "not_charged" ? { error: "This take was never charged." } : {};
  });
}

/** For people who ask us to delete their account. Payment records stay, without a name. */
export async function deleteAccount(_previous: FormState, formData: FormData) {
  return run(deleteSchema, formData, async ({ userId }, adminId) => {
    const { answer, paths } = await callAdmin<{ answer: string; paths: string[] }>("admin_delete_account", adminId, {
      p_user_id: userId,
    });
    if (answer === "is_admin") return { error: "An admin account can't be deleted here." };
    if (answer === "still_running") return { error: "A take is still running. Try again when it has finished." };
    await removeFiles(paths);
    // "true" keeps an empty shell that payments can point to. The email address is scrambled.
    const { error } = await createAdminClient().auth.admin.deleteUser(userId, true);
    if (error) throw new Error(`Could not remove the login: ${error.message}`);
    return { notice: "Account deleted." };
  });
}

export async function findUser(_previous: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const email = String(formData.get("email") ?? "");
  const id = await callAdmin<string | null>("admin_find_user", admin.id, { p_email: email });
  if (!id) return { fieldErrors: { email: "No account uses this address." }, values: { email } };
  redirect(`/admin/users/${id}`);
}
