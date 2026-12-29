"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { authErrorMessage } from "@/lib/auth-errors";
import { LEGAL_VERSION } from "@/lib/business";
import { createClient } from "@/lib/supabase/server";
import {
  confirmSchema,
  emailSchema,
  logInSchema,
  newPasswordSchema,
  signUpSchema,
  toFieldErrors,
  type FormState,
} from "@/lib/validation";

// Remembers who is waiting to verify, without putting an email address in a URL.
const PENDING_EMAIL = "rf_pending_email";

/** Proof from Cloudflare that a person sent this form. Supabase checks it. */
const captcha = (formData: FormData) => ({ captchaToken: String(formData.get("cf-turnstile-response") ?? "") || undefined });

async function rememberPendingEmail(email: string) {
  (await cookies()).set(PENDING_EMAIL, email, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60,
    path: "/",
  });
}

export async function signUp(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { email: String(formData.get("email") ?? ""), terms: String(formData.get("terms") ?? "") };
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { email, password } = parsed.data;
  const { error } = await supabase.auth.signUp({
    email,
    password,
    // The database keeps which version of the terms was accepted.
    options: { ...captcha(formData), data: { terms_version: LEGAL_VERSION } },
  });
  // If the email already has an account we still show the same page, so nobody
  // can use this form to find out who is a customer.
  if (error && error.code !== "user_already_exists") {
    return { error: authErrorMessage(error.code), values };
  }
  await rememberPendingEmail(parsed.data.email);
  redirect("/verify-email");
}

export async function logIn(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { email: String(formData.get("email") ?? "") };
  const parsed = logInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ ...parsed.data, options: captcha(formData) });
  if (error?.code === "email_not_confirmed") {
    await rememberPendingEmail(parsed.data.email);
    redirect("/verify-email");
  }
  if (error) return { error: authErrorMessage(error.code), values };
  redirect("/studio");
}

export async function resendVerification(_previous: FormState, formData: FormData): Promise<FormState> {
  const email = (await cookies()).get(PENDING_EMAIL)?.value;
  if (!email) return { error: "Log in again and we'll send you a new link." };

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({ type: "signup", email, options: captcha(formData) });
  if (error) return { error: authErrorMessage(error.code) };
  return { notice: "Sent. Check your inbox and spam folder." };
}

export async function requestPasswordReset(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { email: String(formData.get("email") ?? "") };
  const parsed = emailSchema.safeParse(values);
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, captcha(formData));
  if (error) return { error: authErrorMessage(error.code), values };
  return { notice: "If that email has an account, a reset link is on its way.", values };
}

/**
 * Runs when someone presses the button on /auth/confirm. We wait for a press
 * because email scanners open links automatically and would use up the token.
 */
export async function confirmEmailLink(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = confirmSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "This link is incomplete. Open it again from your email." };

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp(parsed.data);
  if (error) {
    return {
      error:
        parsed.data.type === "recovery"
          ? "This link has expired or was already used. Ask for a new one from the log in page."
          : "This link has expired or was already used. Log in to continue or get a new one.",
    };
  }

  (await cookies()).delete(PENDING_EMAIL);
  redirect(parsed.data.type === "recovery" ? "/reset-password" : "/studio");
}

export async function setNewPassword(_previous: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  const parsed = newPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { error: authErrorMessage(error.code) };

  // If someone else was signed in to this account, this logs them out.
  await supabase.auth.signOut({ scope: "others" });
  redirect("/studio");
}

export async function logOut() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/");
}
