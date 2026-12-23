/**
 * Step 1 of every generation: runs before any credits move or anything is sent.
 *
 * This is a simple first version that catches obvious words. Phase 5 adds an AI
 * check, a log of blocked prompts and a check of the finished images.
 */
export type FilterResult = { allowed: true } | { allowed: false; reason: string };

const rules: { reason: string; pattern: RegExp }[] = [
  {
    reason: "Sexual content isn't allowed.",
    pattern: /\b(porn\w*|nsfw|nudes?|nudity|naked|topless|hentai|sex|sexual\w*|sexy|erotic\w*|genitals?|orgasm\w*)\b/,
  },
  {
    reason: "Graphic violence isn't allowed.",
    pattern: /\b(gore|gory|behead\w*|decapitat\w*|dismember\w*|disembowel\w*|mutilat\w*|tortur\w*)\b/,
  },
  {
    reason: "Fakes of real people aren't allowed.",
    pattern: /\b(deep ?fakes?|face ?swaps?)\b/,
  },
];

const lookalikes: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "@": "a", $: "s" };

export function checkPrompt(prompt: string): FilterResult {
  const plain = prompt
    .normalize("NFKD") // turns styled letters and accents into plain ones
    .replace(/[\p{M}\p{Cf}]/gu, "") // removes accents and invisible characters
    .toLowerCase()
    .replace(/[-_]/g, " ");
  // Also check with number tricks undone, such as "p0rn".
  const versions = [plain, plain.replace(/[01345@$]/g, (char) => lookalikes[char]!)];

  const broken = rules.find(({ pattern }) => versions.some((version) => pattern.test(version)));
  return broken ? { allowed: false, reason: broken.reason } : { allowed: true };
}
