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

// Another seat belt: only the pretend fal on this computer is allowed until the
// spending cap and kill switch exist (Phase 5).
const pretendFalOnly = addressWithoutSlash.refine(
  (url) => new URL(url).hostname === "localhost",
  "must be the pretend fal on localhost for now",
);

const falSchema = z.object({
  SITE_URL: addressWithoutSlash,
  FAL_KEY: z.string("is missing").min(1, "is missing"),
  FAL_QUEUE_URL: pretendFalOnly,
  FAL_JWKS_URL: pretendFalOnly,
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
