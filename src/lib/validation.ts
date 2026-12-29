import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));

const newPassword = z
  .string()
  .min(10, "Use at least 10 characters.")
  // The password hash ignores anything past 72 bytes, so don't accept it.
  .refine((value) => new TextEncoder().encode(value).length <= 72, "Use 72 characters or fewer.")
  .refine((value) => /[a-z]/i.test(value) && /\d/.test(value), "Include at least one letter and one number.");

export const signUpSchema = z.object({
  email,
  password: newPassword,
  terms: z.literal("on", "Tick this box to create an account."),
});
export const logInSchema = z.object({ email, password: z.string().min(1, "Enter your password.") });
export const emailSchema = z.object({ email });
export const newPasswordSchema = z.object({ password: newPassword });
export const profileSchema = z.object({
  displayName: z.string().trim().min(1, "Enter a name.").max(50, "Use 50 characters or fewer."),
});
export const confirmSchema = z.object({
  token_hash: z.string().min(1).max(200),
  type: z.enum(["email", "recovery"]),
});

export const generationSchema = z.object({
  requestId: z.uuid(),
  prompt: z.string().trim().min(1, "Describe the shot first.").max(2000, "Use 2,000 characters or fewer."),
  modelId: z.string().max(100),
  aspectRatio: z.string().max(10),
  seconds: z.coerce.number().int().positive().nullable().default(null),
  expectedCredits: z.coerce.number().int().positive(),
  uploadId: z.uuid().nullable().default(null),
  // The second model of a comparison. All three, or none.
  rivalId: z.uuid().optional(),
  rivalModelId: z.string().max(100).optional(),
  rivalCredits: z.coerce.number().int().positive().optional(),
});

export type FormState = {
  error?: string;
  notice?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
};

/** Turns zod's error into one message per field. */
export function toFieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    result[key] ??= issue.message;
  }
  return result;
}
