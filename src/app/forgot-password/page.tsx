import type { Metadata } from "next";
import Link from "next/link";
import { requestPasswordReset } from "@/actions/auth";
import { AuthScreen } from "@/components/auth-screen";
import { Form } from "@/components/form";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <AuthScreen title="Reset your password" intro="Enter your account email and we'll send you a reset link.">
      <Form
        action={requestPasswordReset}
        submit="Send reset link"
        pending="Sending…" robotCheck={process.env.TURNSTILE_SITE_KEY}
        fields={[{ name: "email", label: "Email", type: "email", autoComplete: "email" }]}
      >
        <p>
          <Link href="/login" className="text-link">
            Back to log in
          </Link>
        </p>
      </Form>
    </AuthScreen>
  );
}
