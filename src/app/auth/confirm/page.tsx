import type { Metadata } from "next";
import Link from "next/link";
import { confirmEmailLink } from "@/actions/auth";
import { AuthScreen } from "@/components/auth-screen";
import { Form } from "@/components/form";
import { confirmSchema } from "@/lib/validation";

export const metadata: Metadata = {
  title: "Confirm",
  // The address holds a one-time token, so never pass it on to another site.
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  const link = confirmSchema.safeParse(await searchParams);
  if (!link.success) {
    return (
      <AuthScreen title="This link is incomplete" intro="Open it again from your email, or log in to get a new one.">
        <Link href="/login" className="button-primary">
          Go to log in
        </Link>
      </AuthScreen>
    );
  }

  const isReset = link.data.type === "recovery";
  return (
    <AuthScreen
      title={isReset ? "Reset your password" : "You're almost in"}
      intro={isReset ? "Continue to choose a new password." : "Confirm your email to open your studio."}
    >
      <Form
        action={confirmEmailLink}
        hidden={link.data}
        submit={isReset ? "Continue" : "Confirm my email"}
        pending="One moment…"
      >
        <p>
          <Link href="/login" className="text-link">
            Go to log in
          </Link>
        </p>
      </Form>
    </AuthScreen>
  );
}
