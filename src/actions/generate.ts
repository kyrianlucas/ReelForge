"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { checkPrompt } from "@/lib/content-filter";
import { startGeneration, type StartAnswer } from "@/lib/generation-flow";
import { generationSchema, type FormState } from "@/lib/validation";

const answers: Record<StartAnswer, FormState> = {
  started: { notice: "Your take is on its way." },
  already_started: { notice: "Your take is on its way." },
  price_changed: { error: "The price just changed. Check the new price, then generate again." },
  unavailable: { error: "That model or setting isn't available any more. Choose another one." },
  insufficient_credits: { error: "You don't have enough credits for this take." },
  account_suspended: { error: "Your account is suspended, so you can't generate right now." },
  refused: { error: "The model refused this take. Your credits are back in your balance." },
};

export async function generate(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = generationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };

  // First, before any credits move.
  const filter = checkPrompt(parsed.data.prompt);
  if (!filter.allowed) return { error: `${filter.reason} Nothing was sent and no credits were used.` };

  try {
    const { requestId, ...job } = parsed.data;
    return answers[await startGeneration({ ...job, id: requestId, userId: user.id })];
  } catch (error) {
    console.error("Generation could not start:", error);
    return { error: "Something went wrong on our side. If credits were held, they return to you automatically." };
  } finally {
    revalidatePath("/studio");
  }
}
