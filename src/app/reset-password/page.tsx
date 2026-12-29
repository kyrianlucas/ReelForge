import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { setNewPassword } from "@/actions/auth";
import { AuthScreen } from "@/components/auth-screen";
import { Form } from "@/components/form";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  await requireUser();
  // An account with two-step login needs its code before the password can change.
  const { data } = await (await createClient()).auth.mfa.getAuthenticatorAssuranceLevel();
  if (data?.nextLevel === "aal2" && data.currentLevel !== "aal2") redirect("/admin/verify?then=password");

  return (
    <AuthScreen title="Choose a new password" intro="Saving it logs you out on every other device.">
      <Form
        action={setNewPassword}
        submit="Save password"
        pending="Saving…"
        fields={[
          {
            name: "password",
            label: "New password",
            type: "password",
            autoComplete: "new-password",
            hint: "At least 10 characters, with a letter and a number.",
          },
        ]}
      />
    </AuthScreen>
  );
}
