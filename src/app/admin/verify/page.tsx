import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { checkCode } from "@/actions/two-step";
import { AuthScreen } from "@/components/auth-screen";
import { Form } from "@/components/form";
import { TwoStepSetup } from "@/components/two-step-setup";
import { getAdminAccess } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Two-step login", robots: { index: false } };

export default async function VerifyAdminPage({ searchParams }: PageProps<"/admin/verify">) {
  await requireUser();
  const then = (await searchParams).then === "password" ? "password" : "admin";
  if ((await getAdminAccess()) === "yes") redirect(then === "password" ? "/reset-password" : "/admin");

  const { data, error } = await (await createClient()).auth.mfa.listFactors();
  if (error) throw new Error(`Could not read the two-step login: ${error.message}`);

  if (data.totp.length === 0) {
    return (
      <AuthScreen
        title="Lock the projection booth"
        intro="The dashboard controls your money, so it needs a second key. Get an authenticator app on your phone, such as Google Authenticator or 1Password, then scan the code that appears here."
      >
        <TwoStepSetup />
      </AuthScreen>
    );
  }
  return (
    <AuthScreen title="One more key" intro="Enter the code that your authenticator app shows for ReelForge.">
      <Form
        action={checkCode}
        submit="Continue"
        pending="Checking…"
        hidden={{ then }}
        fields={[{ name: "code", label: "6-digit code", autoComplete: "one-time-code", inputMode: "numeric" }]}
      />
    </AuthScreen>
  );
}
