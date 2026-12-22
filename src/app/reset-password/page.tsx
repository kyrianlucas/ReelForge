import type { Metadata } from "next";
import { setNewPassword } from "@/actions/auth";
import { AuthScreen } from "@/components/auth-screen";
import { Form } from "@/components/form";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  await requireUser();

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
