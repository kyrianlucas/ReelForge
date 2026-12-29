import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { logIn } from "@/actions/auth";
import { AuthScreen } from "@/components/auth-screen";
import { Form } from "@/components/form";
import { getVerifiedUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Log in" };

export default async function LogInPage() {
  if (await getVerifiedUser()) redirect("/studio");

  return (
    <AuthScreen title="Back to the cutting room">
      <Form
        action={logIn}
        submit="Log in"
        pending="Logging in…" robotCheck={process.env.TURNSTILE_SITE_KEY}
        fields={[
          { name: "email", label: "Email", type: "email", autoComplete: "email" },
          { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
        ]}
      >
        <div className="flex flex-wrap justify-between gap-x-6 gap-y-3">
          <Link href="/forgot-password" className="text-link">
            Forgot your password?
          </Link>
          <Link href="/signup" className="text-link">
            Create an account
          </Link>
        </div>
      </Form>
    </AuthScreen>
  );
}
