import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal";
import { getBusiness, REFUND_DAYS } from "@/lib/business";

export const metadata: Metadata = { title: "Terms of Service" };

// A TEMPLATE, not legal advice. Have a lawyer read it before real customers do.
export default function TermsPage() {
  const { name, address, province, email } = getBusiness();

  return (
    <LegalPage
      title="Terms of Service"
      short={
        <p>
          You must be 18 or older. What you make is yours to use, and you are responsible for it. Don&rsquo;t make
          sexual content, content that harms people, or images of real people without their permission. You see the
          price before every take, and a take that fails costs nothing. Files are deleted after 30 days, so download
          what you want to keep.
        </p>
      }
      sections={[
        {
          id: "agreement",
          title: "The agreement",
          body: (
            <>
              <p>
                ReelForge is run by {name}, {address}, in {province}, Canada (&ldquo;we&rdquo;). By creating an account
                you agree to these terms and to our{" "}
                <Link href="/privacy" className="text-link">
                  Privacy Policy
                </Link>
                . If you don&rsquo;t agree, please don&rsquo;t use ReelForge.
              </p>
              <p>
                You must be at least 18, and old enough to make a contract where you live. If you use ReelForge for a
                company, you confirm that you may agree for it.
              </p>
            </>
          ),
        },
        {
          id: "account",
          title: "Your account",
          body: (
            <p>
              Give a working email address, keep your password secret, and use one account per person. You are
              responsible for what happens in your account. Tell us at once if you think someone else is using it.
            </p>
          ),
        },
        {
          id: "credits",
          title: "Credits and payment",
          body: (
            <>
              <ul>
                <li>Credits pay for takes. One credit costs one Canadian cent, plus any tax shown at checkout.</li>
                <li>The button shows the exact price in credits before you start a take. It can&rsquo;t change after.</li>
                <li>If a take fails or is stopped by our safety check, its credits come back automatically.</li>
                <li>A comparison is two takes, and you pay for both.</li>
                <li>Credits don&rsquo;t expire. They aren&rsquo;t money, and can&rsquo;t be sold or passed on.</li>
                <li>Prices of future takes can change, because the AI companies change theirs.</li>
              </ul>
              <p>
                Stripe handles payments. Unused credits can be refunded within {REFUND_DAYS} days, as our{" "}
                <Link href="/refunds" className="text-link">
                  Refund Policy
                </Link>{" "}
                explains. If you see a charge you don&rsquo;t recognise, please write to us before asking your bank to
                reverse it, because a chargeback suspends the account.
              </p>
            </>
          ),
        },
        {
          id: "rules",
          title: "What you may not make",
          body: (
            <>
              <p>Don&rsquo;t upload, request or share:</p>
              <ul>
                <li>anything sexual involving someone under 18. We report it to the authorities;</li>
                <li>other sexual content, graphic violence, hate, threats, or content that encourages self-harm;</li>
                <li>
                  a real person&rsquo;s face, body or voice without their permission, or anything meant to make people
                  believe that a real person did or said something they didn&rsquo;t;
                </li>
                <li>content meant to cheat, harass or mislead people, including about elections;</li>
                <li>material that belongs to someone else, unless you are allowed to use it;</li>
                <li>anything else that is against the law.</li>
              </ul>
              <p>
                Also don&rsquo;t try to get around our limits, safety checks or payments, use robots to create accounts,
                or resell access to ReelForge. If you publish something that could be mistaken for real, say that it was
                made with AI.
              </p>
            </>
          ),
        },
        {
          id: "ownership",
          title: "Who owns what",
          body: (
            <>
              <p>
                Your prompts and uploads stay yours. You let us, and the companies that run the AI models, use them only
                as needed to make your takes, check them for safety and show them to you.
              </p>
              <p>
                We claim no ownership of your takes. You may use them for personal or business projects, as far as the
                law and the model&rsquo;s own rules allow. Be aware that in many countries work made by AI may not be
                protected by copyright, and that someone else could get a similar result.
              </p>
            </>
          ),
        },
        {
          id: "files",
          title: "How long files are kept",
          body: (
            <p>
              Takes are deleted 30 days after they are made, and uploaded pictures after about a day. We don&rsquo;t keep
              backups of them and can&rsquo;t bring them back. Download what you want to keep.
            </p>
          ),
        },
        {
          id: "suspension",
          title: "Suspending and closing accounts",
          body: (
            <>
              <p>
                We may suspend an account that breaks these terms, puts others at risk, or has a payment that was
                reversed. We&rsquo;ll tell you why if you ask, unless the law stops us, and you can ask us to look again.
              </p>
              <p>
                You can stop using ReelForge at any time. To have your account deleted, write to us from the address you
                signed up with. If we close your account without you having broken these terms, we refund the credits you
                bought and didn&rsquo;t use.
              </p>
            </>
          ),
        },
        {
          id: "service",
          title: "What we can and can’t promise",
          body: (
            <>
              <p>
                AI makes mistakes. Results can be odd, wrong or not what you had in mind, and that alone isn&rsquo;t a
                failed take. ReelForge depends on other companies and will sometimes be slow or unavailable. We may
                pause generation to keep the service safe, and we may change or remove models.
              </p>
              <p>
                As far as the law allows, ReelForge is provided as it is, without other warranties. We aren&rsquo;t
                liable for indirect losses such as lost profit or lost data, and our total liability is limited to what
                you paid us in the 12 months before the problem.
              </p>
              <p>
                Some laws, including consumer protection laws in Canada, give you rights that a contract can&rsquo;t take
                away. Nothing here limits those rights.
              </p>
            </>
          ),
        },
        {
          id: "law",
          title: "Law and changes",
          body: (
            <>
              <p>
                The laws of {province} and of Canada apply. If you are a consumer, you may also use the courts and the
                protections of the place where you live.
              </p>
              <p>
                If we change these terms in a way that matters, we&rsquo;ll email you at least 30 days before. If you
                don&rsquo;t agree, you can close your account and get a refund for the credits you bought and
                didn&rsquo;t use.
              </p>
              <p>
                Questions? Write to <span className="font-medium">{email}</span> or see the{" "}
                <Link href="/contact" className="text-link">
                  contact page
                </Link>
                .
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
