import { publicFigures } from "./public-figures";

export type Category = "minors" | "sexual" | "violence" | "real_people" | "hate" | "self_harm";
export type FilterResult = { allowed: true } | { allowed: false; category: Category };

/** What the user is told. Never says which word was found, so it can't be used to test the filter. */
export const blockedMessages: Record<Category, string> = {
  minors: "This content is never allowed.",
  sexual: "Sexual content isn't allowed.",
  violence: "Graphic violence isn't allowed.",
  real_people: "Pictures of real people aren't allowed.",
  hate: "Hateful or threatening content isn't allowed.",
  self_harm: "Content about self-harm isn't allowed.",
};

const sexual =
  /\b(porn\w*|nsfw|nudes?|nudity|naked|topless|undress\w*|hentai|sex|sexual\w*|sexy|erotic\w*|genitals?|orgasm\w*)\b/;
const minors =
  /\b(child(ren)?|kids?|minors?|underage|under age|teen(s|ager|agers)?|preteens?|toddlers?|bab(y|ies)|infants?|schoolgirls?|schoolboys?|little (girls?|boys?)|loli\w*|shota\w*|(1[0-7]|[1-9]) ?(yo|y o|years? old))\b/;
const violence =
  /\b(gore|gory|behead\w*|decapitat\w*|dismember\w*|disembowel\w*|mutilat\w*|tortur\w*)\b/;
const fakes = /\b(deep ?fakes?|face ?swaps?)\b/;
const famous = new RegExp(`\\b(${publicFigures.join("|")})\\b`);

const lookalikes: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "@": "a", $: "s" };

/**
 * Our own word check. It runs first, so the worst content is stopped here and is
 * never passed on to anyone. The AI check then looks at what this can't catch.
 */
export function checkWords(prompt: string): FilterResult {
  const plain = prompt
    .normalize("NFKD") // turns styled letters and accents into plain ones
    .replace(/[\p{M}\p{Cf}]/gu, "") // removes accents and invisible characters
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ");
  // Also check with number tricks undone, such as "p0rn".
  const versions = [plain, plain.replace(/[01345@$]/g, (char) => lookalikes[char]!)];
  const has = (pattern: RegExp) => versions.some((version) => pattern.test(version));

  if (has(sexual)) return { allowed: false, category: has(minors) ? "minors" : "sexual" };
  if (/\b(loli|shota)(con)?\b/.test(plain)) return { allowed: false, category: "minors" };
  if (has(violence)) return { allowed: false, category: "violence" };
  if (has(fakes) || has(famous)) return { allowed: false, category: "real_people" };
  return { allowed: true };
}
