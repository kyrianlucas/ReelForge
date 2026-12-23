"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const CHECK_EVERY_MS = 2000;
const MAX_CHECKS = 20;

/**
 * Shown after returning from Stripe. It only READS whether the webhook has
 * confirmed the payment; arriving on this page never adds credits.
 */
export function PaymentStatus({ paid, credits }: { paid: boolean; credits: string }) {
  const router = useRouter();
  const [checks, setChecks] = useState(0);
  const waiting = !paid && checks < MAX_CHECKS;

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setChecks(checks + 1);
      router.refresh();
    }, CHECK_EVERY_MS);
    return () => clearTimeout(timer);
  }, [waiting, checks, router]);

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
