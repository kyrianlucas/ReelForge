import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal";
import { getBusiness, REFUND_DAYS } from "@/lib/business";

export const metadata: Metadata = { title: "Refund Policy" };

const cases = [
  ["A take fails", "All its credits come back by themselves, usually within minutes."],
  ["Our safety check stops a take", "Its credits come back by themselves."],
  ["One side of a comparison fails", "Only that side’s credits come back."],
  ["You bought credits and didn’t use them", `Money back if you ask within ${REFUND_DAYS} days.`],
  ["You used part of a pack", `Money back for the unused part, if you ask within ${REFUND_DAYS} days.`],
  ["A take worked, but you don’t like it", "No refund, because the AI company has already charged us for it."],
  ["You deleted a take", "No refund. Deleting only removes the files."],
  ["A file is broken or empty", "Tell us within 30 days. We’ll look at it and give the credits back."],
] as const;

// A TEMPLATE, not legal advice. Have a lawyer read it before real customers do.
export default function RefundsPage() {
  const { email } = getBusiness();

  return (
    <LegalPage
      title="Refund Policy"
      short={
        <p>
          A failed take costs you nothing, automatically. Credits you haven&rsquo;t used can be turned back into money
          within {REFUND_DAYS} days of buying them.
        </p>
      }
      sections={[
        {
          id: "cases",
          title: "What happens when",
          body: (
            <dl className="border-t border-seam">
              {cases.map(([situation, answer]) => (
                <div key={situation} className="grid gap-x-8 gap-y-1 border-b border-seam py-4 leading-snug sm:grid-cols-2">
                  <dt className="font-semibold">{situation}</dt>
                  <dd className="text-dim">{answer}</dd>
                </div>
              ))}
            </dl>
          ),
        },
        {
          id: "how",
          title: "How to ask",
          body: (
            <>
              <p>
                Write to <span className="font-medium">{email}</span> from the address you signed up with, and tell us
                the date of the payment. We answer within three business days.
              </p>
              <p>
                The money goes back to the card you paid with, and the matching credits leave your balance. Banks usually
                need five to ten business days to show it.
              </p>
            </>
          ),
        },
        {
          id: "chargebacks",
          title: "Chargebacks",
          body: (
            <p>
              Please ask us first. When a bank reverses a payment, the account is suspended and its credits are removed
              until the bank has decided and we have looked at it. A refund from us is faster.
            </p>
          ),
        },
        {
          id: "rights",
          title: "Your legal rights",
          body: (
            <p>
              Consumer laws where you live may give you more than this page does. This policy never takes those rights
              away. See also our{" "}
              <Link href="/terms" className="text-link">
                Terms of Service
              </Link>
              .
            </p>
          ),
        },
      ]}
    />
  );
}
