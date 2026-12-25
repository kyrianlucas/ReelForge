import "server-only";
import { checkWords, type Category, type FilterResult } from "@/lib/content-filter";
import { moderationEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

type Input = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type Answer = { results?: { categories?: Record<string, boolean> }[] };

// OpenAI's categories that we block. Plain "violence" isn't here on purpose: it
// also covers ordinary film scenes such as a sword fight. Graphic violence is.
const blockedCategories: [string, Category][] = [
  ["sexual/minors", "minors"],
  ["sexual", "sexual"],
  ["violence/graphic", "violence"],
  ["hate", "hate"],
  ["hate/threatening", "hate"],
  ["self-harm", "self_harm"],
  ["self-harm/intent", "self_harm"],
  ["self-harm/instructions", "self_harm"],
];

/** Asks the AI check. Throws if there's no clear answer: "don't know" is never a yes. */
async function askAi(input: Input[]): Promise<FilterResult> {
  const { OPENAI_API_KEY, MODERATION_URL } = moderationEnv();
  const response = await fetch(MODERATION_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "omni-moderation-latest", input }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`The content check answered ${response.status}`);
  const found = ((await response.json()) as Answer).results?.map((result) => result.categories);
  if (!found?.length || found.some((categories) => typeof categories?.sexual !== "boolean")) {
    throw new Error("The content check gave an unexpected answer");
  }
  const hit = blockedCategories.find(([name]) => found.some((categories) => categories![name]));
  return hit ? { allowed: false, category: hit[1] } : { allowed: true };
}

type Stage = "prompt" | "upload" | "result";

export async function logBlocked(userId: string, stage: Stage, category: Category, source: "rules" | "ai", prompt?: string) {
  const { error } = await createAdminClient().rpc("record_blocked_attempt", {
    p_user_id: userId,
    p_stage: stage,
    p_category: category,
    p_source: source,
    p_prompt: prompt ?? null,
  });
  if (error) throw new Error(`record_blocked_attempt: ${error.message}`);
}

/** Checks a prompt with our word list, then with AI. Blocked prompts are logged. */
export async function reviewPrompt(userId: string, prompt: string): Promise<FilterResult> {
  const words = checkWords(prompt);
  const result = words.allowed ? await askAi([{ type: "text", text: prompt }]) : words;
  if (!result.allowed) await logBlocked(userId, "prompt", result.category, words.allowed ? "ai" : "rules", prompt);
  return result;
}

/**
 * Checks JPEG pictures without logging. The caller decides what a "no" means.
 * Each one is a separate question, so every picture gets its own answer.
 */
export async function checkPictures(pictures: Buffer[]): Promise<FilterResult> {
  const answers = await Promise.all(
    pictures.map((picture) => {
      const url = `data:image/jpeg;base64,${picture.toString("base64")}`;
      return askAi([{ type: "image_url", image_url: { url } }]);
    }),
  );
  return answers.find((answer) => !answer.allowed) ?? { allowed: true };
}
