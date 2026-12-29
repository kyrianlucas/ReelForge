import type { Metadata } from "next";
import Link from "next/link";
import { resendVerification } from "@/actions/auth";
import { AuthScreen } from "@/components/auth-screen";
import { Form } from "@/components/form";

export const metadata: Metadata = { title: "Check your inbox" };

export default function VerifyEmailPage() {
  return (
    <AuthScreen
      title="Check your inbox"
      intro="Open the link we emailed you to finish setting up your account. It works for one hour."
    >
      <Form action={resendVerification} submit="Send a new link" pending="Sending…" robotCheck={process.env.TURNSTILE_SITE_KEY}>
        <p className="text-dim">
          Already verified?{" "}
          <Link href="/login" className="text-link">
            Log in
          </Link>
        </p>
      </Form>
    </AuthScreen>
  );
}
