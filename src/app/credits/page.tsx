import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { LocalDate } from "@/components/local-date";
import { PaymentStatus } from "@/components/payment-status";
import { StudioHeader } from "@/components/studio-header";
import { requireUser } from "@/lib/auth";
import type { HistoryLine } from "@/lib/credit-history";
import { formatCredits, getMyCreditHistory, getMyCredits, getMyPayment } from "@/lib/credits";

export const metadata: Metadata = { title: "Your credits" };

export default async function CreditsPage({ searchParams }: PageProps<"/credits">) {
  await requireUser();
  const paymentId = z.uuid().safeParse((await searchParams).payment).data;
  const [{ balance, held }, history, payment] = await Promise.all([
    getMyCredits(),
    getMyCreditHistory(),
    paymentId ? getMyPayment(paymentId) : null,
  ]);

  return (
    <>
      <StudioHeader />
      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-16">
        {payment && <PaymentStatus paid={payment.status === "paid"} credits={formatCredits(payment.credits)} />}

        <div className="grid gap-x-20 gap-y-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <section>
            <h1 className="text-[1.35rem] font-semibold">Credits to spend</h1>
            <p className="title-wide mt-3 text-[clamp(4rem,11vw,8.5rem)] tabular-nums">{formatCredits(balance)}</p>
            <p className="mt-6 max-w-[42ch] leading-relaxed text-dim">{explain(balance, held)}</p>
            <Link href="/credits/buy" className="button-primary mt-8">
              Buy credits
            </Link>
          </section>

          <section>
            <h2 className="text-[1.35rem] font-semibold">Activity</h2>
            {history.length > 0 ? (
              <ul className="mt-4">
                {history.map((line) => (
                  <Line key={line.id} {...line} />
                ))}
              </ul>
            ) : (
              <p className="mt-4 max-w-[42ch] border-t border-seam pt-5 leading-relaxed text-dim">
                Nothing yet. Every credit you get or spend will be listed here.
              </p>
            )}
          </section>
        </div>
      </main>
    </>
  );
}

function explain(balance: number, held: number): string {
  if (balance < 0) {
    return "Your balance is below zero because a payment was returned after its credits were spent. New credits bring it back up.";
  }
  if (held > 0) {
    return `${formatCredits(held)} more ${held === 1 ? "is" : "are"} held for generations in progress. If one fails, its credits come straight back.`;
  }
  return "Credits are held while a generation runs and only spent when it succeeds. If it fails, they come straight back.";
}

function Line({ label, amount, date }: HistoryLine) {
  return (
    <li className="flex items-baseline justify-between gap-6 border-t border-seam py-4">
      <div className="min-w-0">
        <p>{label}</p>
        <p className="mt-0.5 text-[0.95rem] text-dim">
          <LocalDate iso={date} />
        </p>
      </div>
      <p className={`text-[1.1rem] font-semibold tabular-nums ${amount === 0 ? "text-dim" : ""}`}>
        {amount > 0 ? "+" : amount < 0 ? "−" : ""}
        {formatCredits(Math.abs(amount))}
      </p>
    </li>
  );
}
