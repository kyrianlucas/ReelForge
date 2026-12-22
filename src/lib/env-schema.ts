import { z } from "zod";

const schema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .min(1, "is missing")
    // The secret key skips every security rule, so refuse it here.
    .refine((key) => !key.startsWith("sb_secret_"), "must be the publishable key, not the secret key"),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Check your .env file (see .env.example):\n${problems.join("\n")}`);
  }
  return result.data;
}
