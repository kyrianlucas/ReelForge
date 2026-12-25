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

const checkoutSchema = z.object({
  SITE_URL: addressWithoutSlash,
  STRIPE_SECRET_KEY: z
    .string("is missing")
    // A seat belt: until the launch phase, real cards can't be charged by mistake.
    .regex(/^(sk|rk)_test_/, 'must be a TEST key, starting with "sk_test_"'),
});

const webhookSchema = z.object({
  STRIPE_WEBHOOK_SECRET: z.string("is missing").startsWith("whsec_", 'must start with "whsec_"'),
});

// Each service is either the real one or a pretend one on this computer. Nothing
// else, so a typo can't send our keys or prompts to a stranger.
const isPretend = (url: string) => new URL(url).hostname === "localhost";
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
    FAL_QUEUE_URL: realOrPretend("https://queue.fal.run"),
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
