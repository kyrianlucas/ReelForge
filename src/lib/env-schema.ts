import { z } from "zod";

const appSchema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .min(1, "is missing")
    // The secret key skips every security rule, so refuse it here.
    .refine((key) => !key.startsWith("sb_secret_"), "must be the publishable key, not the secret key"),
});

const adminSchema = z.object({
  SUPABASE_SECRET_KEY: z
    .string("is missing")
    .min(1, "is missing")
    .refine((key) => !key.startsWith("sb_publishable_"), "must be the secret key, not the publishable key"),
});

const addressWithoutSlash = z.url("is missing").refine((url) => !url.endsWith("/"), "must not end with a slash");

const stripeKey = z
  .string("is missing")
  .regex(/^(sk|rk)_(test|live)_/, 'must be a Stripe secret key, starting with "sk_test_" or "sk_live_"');

/** True when real cards are charged. */
export const isLiveKey = (key: string) => /^(sk|rk)_live_/.test(key);

const REAL_FAL = "https://queue.fal.run";

// What must be ready before the first real card is charged.
const neededForLive = [
  "BUSINESS_NAME",
  "BUSINESS_ADDRESS",
  "BUSINESS_PROVINCE",
  "SUPPORT_EMAIL",
  "TURNSTILE_SITE_KEY",
  "SMTP_URL",
  "OWNER_EMAIL",
  "CRON_SECRET",
] as const;
const optional = z.string().optional();

const checkoutSchema = z
  .object({
    SITE_URL: addressWithoutSlash,
    STRIPE_SECRET_KEY: stripeKey,
    LIVE_PAYMENTS: optional,
    FAL_QUEUE_URL: optional,
    BUSINESS_NAME: optional,
    BUSINESS_ADDRESS: optional,
    BUSINESS_PROVINCE: optional,
    SUPPORT_EMAIL: optional,
    TURNSTILE_SITE_KEY: optional,
    SMTP_URL: optional,
    OWNER_EMAIL: optional,
    CRON_SECRET: optional,
  })
  .superRefine((env, context) => {
    const problem = (name: string, message: string) => context.addIssue({ code: "custom", path: [name], message });
    if (!isLiveKey(env.STRIPE_SECRET_KEY)) {
      // Otherwise anyone could "pay" with Stripe's public test card and spend our real fal money.
      if (env.FAL_QUEUE_URL === REAL_FAL) problem("STRIPE_SECRET_KEY", "test payments can't be used with the real fal");
      return;
    }
    // Seat belts: real cards are charged only when every part is real, and only on purpose.
    if (env.LIVE_PAYMENTS !== "yes") problem("LIVE_PAYMENTS", 'must be "yes" to use a live Stripe key');
    if (!env.SITE_URL.startsWith("https://")) problem("SITE_URL", "must start with https:// for live payments");
    if (env.FAL_QUEUE_URL !== REAL_FAL) problem("FAL_QUEUE_URL", "must be the real fal for live payments");
    for (const name of neededForLive) if (!env[name]?.trim()) problem(name, "is needed for live payments");
    // Cloudflare's public test keys let every robot through.
    if (/^[123]x0{10}/.test(env.TURNSTILE_SITE_KEY ?? "")) problem("TURNSTILE_SITE_KEY", "must not be a test key");
  });

const webhookSchema = z.object({
  STRIPE_WEBHOOK_SECRET: z.string("is missing").startsWith("whsec_", 'must start with "whsec_"'),
  STRIPE_SECRET_KEY: stripeKey,
});

// Each service is either the real one or a pretend one on this computer. Nothing
// else, so a typo can't send our keys or prompts to a stranger.
const isPretend = (url: string) => new URL(url).hostname === "localhost";

/** The real fal with our site on this computer. fal can't reach us there, so we have to ask it for results. */
export const isOutOfReach = (env: { SITE_URL: string; FAL_QUEUE_URL: string }) =>
  isPretend(env.SITE_URL) && !isPretend(env.FAL_QUEUE_URL);
const realOrPretend = (real: string) =>
  z.url("is missing").refine((url) => url === real || isPretend(url), `must be ${real}, or a pretend one on localhost`);

const moderationSchema = z.object({
  OPENAI_API_KEY: z.string("is missing").min(1, "is missing"),
  MODERATION_URL: realOrPretend("https://api.openai.com/v1/moderations"),
});

const falSchema = moderationSchema
  .extend({
    SITE_URL: addressWithoutSlash,
    FAL_KEY: z.string("is missing").min(1, "is missing"),
    FAL_QUEUE_URL: realOrPretend(REAL_FAL),
    FAL_JWKS_URL: realOrPretend("https://rest.fal.ai/.well-known/jwks.json"),
  })
  // A seat belt: the real fal never runs with a pretend content check or pretend signatures.
  .refine((env) => new Set([env.FAL_QUEUE_URL, env.FAL_JWKS_URL, env.MODERATION_URL].map(isPretend)).size === 1, {
    path: ["FAL_QUEUE_URL"],
    message: "FAL_QUEUE_URL, FAL_JWKS_URL and MODERATION_URL must be all real or all pretend",
  });

const alertsSchema = z.object({
  SMTP_URL: z.string("is missing").regex(/^smtps?:\/\//, "must start with smtp:// or smtps://"),
  ALERT_FROM: z.string("is missing").min(1, "is missing"),
  OWNER_EMAIL: z.email("must be your email address"),
});

const jobsSchema = z.object({
  CRON_SECRET: z.string("is missing").min(32, "must be at least 32 characters"),
});

type Source = Record<string, string | undefined>;

function parser<Schema extends z.ZodObject>(schema: Schema) {
  return (source: Source): z.infer<Schema> => {
    const result = schema.safeParse(source);
    if (!result.success) {
      const problems = result.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
      throw new Error(`Check your .env file (see .env.example):\n${problems.join("\n")}`);
    }
    return result.data;
  };
}

// Checked separately, so the app still runs before Stripe is set up.
export const parseEnv = parser(appSchema);
export const parseAdminEnv = parser(adminSchema);
export const parseCheckoutEnv = parser(checkoutSchema);
export const parseWebhookEnv = parser(webhookSchema);
export const parseFalEnv = parser(falSchema);
export const parseJobsEnv = parser(jobsSchema);
export const parseModerationEnv = parser(moderationSchema);
export const parseAlertsEnv = parser(alertsSchema);
