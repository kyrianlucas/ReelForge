import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signUp } from "@/actions/auth";
import { AuthScreen } from "@/components/auth-screen";
import { Form } from "@/components/form";
import { getVerifiedUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Create your account" };

export default async function SignUpPage() {
  if (await getVerifiedUser()) redirect("/studio");

  return (
    <AuthScreen title="Take the director's chair">
      <Form
        action={signUp}
        submit="Create account"
        agree={{
          name: "terms",
          label: (
            <>
              I&rsquo;m 18 or older, and I agree to the{" "}
              <Link href="/terms" target="_blank" className="text-link">
                Terms
              </Link>{" "}
              and the{" "}
              <Link href="/privacy" target="_blank" className="text-link">
                Privacy Policy
              </Link>
              .
            </>
          ),
        }}
        pending="Creating account…" robotCheck={process.env.TURNSTILE_SITE_KEY}
        fields={[
          { name: "email", label: "Email", type: "email", autoComplete: "email" },
          {
            name: "password",
            label: "Password",
            type: "password",
            autoComplete: "new-password",
            hint: "At least 10 characters, with a letter and a number.",
          },
        ]}
      >
        <p className="text-dim">
          Already have an account?{" "}
          <Link href="/login" className="text-link">
            Log in
          </Link>
        </p>
      </Form>
    </AuthScreen>
  );
}
