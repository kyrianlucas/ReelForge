"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getAdminAccess } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { reportProblem } from "@/lib/report";
import { createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/validation";

export type SetupState = { error?: string; picture?: string; secret?: string };

/** Step 1: makes a secret and shows it once, as a picture to scan. */
export async function startTwoStep(): Promise<SetupState> {
  await requireUser();
  await getAdminAccess();
  const { mfa } = (await createClient()).auth;

  // An earlier try that was never finished would be in the way.
  const { data: factors } = await mfa.listFactors();
  if (factors?.totp.length) redirect("/admin/verify");
  for (const factor of factors?.all ?? []) await mfa.unenroll({ factorId: factor.id });

  const { data, error } = await mfa.enroll({ factorType: "totp", issuer: "ReelForge", friendlyName: "Admin" });
  if (error) {
    reportProblem("Two-step login could not be set up", error);
    return { error: "The setup didn't start. Try again in a moment." };
  }
  return { picture: data.totp.qr_code, secret: data.totp.secret };
}

/** Step 2, and every later visit: checks the code from the app. */
export async function checkCode(_previous: FormState, formData: FormData): Promise<FormState> {
  await requireUser();
  await getAdminAccess();
  const code = z.string().regex(/^\d{6}$/).safeParse(String(formData.get("code") ?? "").replace(/\s/g, "")).data;
  if (!code) return { fieldErrors: { code: "Enter the 6 digits from your app." } };

  const { mfa } = (await createClient()).auth;
  const { data: factors } = await mfa.listFactors();
  // A finished setup always wins, so an unfinished second one can't replace it.
  const factor = factors?.totp[0] ?? factors?.all.find(({ factor_type }) => factor_type === "totp");
  if (!factor) return { error: "Two-step login isn't set up yet. Reload this page to start." };

  const { error } = await mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) {
    return error.code === "over_request_rate_limit"
      ? { error: "Too many tries. Wait a minute, then try again." }
      : { fieldErrors: { code: "That code isn't right. Use the newest one in your app." } };
  }
  redirect(formData.get("then") === "password" ? "/reset-password" : "/admin");
}
