import type { Metadata } from "next";
import Link from "next/link";
import { buyPack } from "@/actions/checkout";
import { Form } from "@/components/form";
import { LocalDate } from "@/components/local-date";
import { StudioHeader } from "@/components/studio-header";
import { requireUser } from "@/lib/auth";
import { REFUND_DAYS } from "@/lib/business";
import { formatCredits } from "@/lib/credits";
import { formatPrice, packs } from "@/lib/packs";
import { getMyStatus, hasPaidBefore } from "@/lib/status";

export const metadata: Metadata = { title: "Buy credits" };

export default async function BuyCreditsPage() {
  await requireUser();
  const [{ limitedUntil, maxPackCents }, hasPaid] = await Promise.all([getMyStatus(), hasPaidBefore()]);
  const isOpen = (priceCents: number) => !limitedUntil || (!hasPaid && priceCents <= maxPackCents);

  return (
    <>
      <StudioHeader />
      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-16">
        <h1 className="title-wide text-[clamp(2.2rem,5vw,4rem)]">Load the camera</h1>
        <p className="mt-5 max-w-[52ch] text-[1.1rem] leading-relaxed text-dim">
          One credit is worth one cent. Pay once, with no subscription.
        </p>

        {limitedUntil && (
          <p className="mt-4 max-w-[62ch] leading-relaxed">
            {hasPaid
              ? "You already have the pack for your first week."
              : `New accounts can buy one ${formatPrice(maxPackCents)} pack in their first week.`}{" "}
            <span className="text-dim">This protects everyone from stolen cards.</span>
          </p>
        )}

        {/* One strip of film, cut into three lengths. */}
        <ul className="film film-x mt-10 flex-col overflow-hidden rounded-[10px] lg:flex-row">
          {packs.map((pack) => (
            <li
              key={pack.id}
              style={{ flexGrow: 3 + pack.priceCents / 500 }}
              className="flex basis-0 flex-col justify-between gap-10 rounded-[5px] bg-seat p-6 sm:p-8 lg:min-h-[380px]"
            >
              <div>
                <h2 className="text-[1.35rem] font-semibold">{pack.name}</h2>
                <p className="title-wide mt-4 text-[clamp(3rem,5.2vw,4.6rem)] tabular-nums">
                  {formatCredits(pack.credits)}
                </p>
                <p className="mt-2 text-dim">credits</p>
              </div>
              {isOpen(pack.priceCents) ? (
                <Form
                  action={buyPack}
                  submit={`Pay ${formatPrice(pack.priceCents)}`}
                  pending="Opening checkout…"
                  hidden={{ packId: pack.id }}
                />
              ) : (
                <p className="leading-relaxed text-dim">
                  {formatPrice(pack.priceCents)}, opens <LocalDate iso={limitedUntil!} />
                </p>
              )}
            </li>
          ))}
        </ul>

        <p className="mt-8 max-w-[62ch] leading-relaxed text-dim">
          You pay on Stripe&rsquo;s secure page, in Canadian dollars. ReelForge never sees your card number. Credits
          appear in{" "}
          <Link href="/credits" className="text-link">
            your balance
          </Link>{" "}
          once Stripe confirms the payment, usually within seconds. Unused credits can be refunded within {REFUND_DAYS} days:
          see the{" "}
          <Link href="/refunds" className="text-link">
            Refund Policy
          </Link>
          .
        </p>
      </main>
    </>
  );
}
