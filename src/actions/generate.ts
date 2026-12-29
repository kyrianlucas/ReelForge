"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { sendAlerts } from "@/lib/alerts";
import { requireUser } from "@/lib/auth";
import { blockedMessages } from "@/lib/content-filter";
import { requestGeneration, type StartAnswer } from "@/lib/generation-flow";
import { reportProblem } from "@/lib/report";
import { generationSchema, type FormState } from "@/lib/validation";

const answers: Record<StartAnswer, FormState> = {
  started: { notice: "Your take is on its way." },
  already_started: { notice: "Your take is on its way." },
  price_changed: { error: "The price just changed. Check the new price, then generate again." },
  unavailable: { error: "That model or setting isn't available any more. Choose another one." },
  insufficient_credits: { error: "You don't have enough credits for this take." },
  account_suspended: { error: "Your account is suspended, so you can't generate right now." },
  refused: { error: "The model refused this take. Your credits are back in your balance." },
  paused: { error: "ReelForge is taking a short break from new takes. Your credits are safe. Try again later." },
  too_fast: { error: "That's a lot of takes at once. Wait a minute, then try again." },
  picture_gone: { error: "That picture is no longer available. Add it again." },
  half_refused: { notice: "One model refused this shot, and its credits are back. The other take is on its way." },
  daily_limit: { error: "You've reached today's limit for new takes. Try again tomorrow." },
};

export async function generate(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = generationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]!.message };

  try {
    const { requestId, rivalId, rivalModelId, rivalCredits, ...job } = parsed.data;
    const isComparison = rivalId !== undefined && rivalModelId !== undefined && rivalCredits !== undefined;
    const { answer, blocked } = await requestGeneration({
      ...job,
      id: requestId,
      userId: user.id,
      rival: isComparison ? { id: rivalId, modelId: rivalModelId, expectedCredits: rivalCredits } : null,
    });
    if (blocked || answer === "paused") {
      // There may be news for the owner. If this fails, the timer sends it.
      after(() => sendAlerts().catch((error) => reportProblem("Alerts were not sent", error)));
    }
    if (blocked) return { error: `${blockedMessages[blocked]} Nothing was sent and no credits were used.` };
    return answers[answer];
  } catch (error) {
    reportProblem("Generation could not start", error);
    return { error: "Something went wrong on our side. If credits were held, they return to you automatically." };
  } finally {
    revalidatePath("/studio");
    revalidatePath("/gallery");
  }
}
