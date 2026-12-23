"use client";

import { useRefreshWhile } from "./use-refresh-while";

/**
 * Shown after returning from Stripe. It only READS whether the webhook has
 * confirmed the payment; arriving on this page never adds credits.
 */
export function PaymentStatus({ paid, credits }: { paid: boolean; credits: string }) {
  const waiting = useRefreshWhile(!paid, 2000, 20);

  return (
    <p role="status" className="mb-12 rounded-[9px] bg-panel px-5 py-4 leading-relaxed">
      {paid
        ? `Payment received. ${credits} credits were added.`
        : waiting
          ? "Waiting for Stripe to confirm your payment…"
          : "Stripe hasn't confirmed this payment yet. If you paid, your credits will appear here as soon as it does, so there's no need to pay again."}
    </p>
  );
}
