"use server";

import { redirect } from "next/navigation";
import Stripe from "stripe";
import { requireUser } from "@/lib/auth";
import { checkoutEnv } from "@/lib/env";
import { findPack, type Pack } from "@/lib/packs";
import { reportProblem } from "@/lib/report";
import { createAdminClient } from "@/lib/supabase/admin";
import type { FormState } from "@/lib/validation";

const refusals = {
  account_suspended: "Your account is suspended, so you can't buy credits right now.",
  new_account_limit: "New accounts can buy one CA$5 pack in their first week. After that, every pack is open to you.",
};

export async function buyPack(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const pack = findPack(formData.get("packId"));
  if (!pack) return { error: "Choose one of the packs on this page." };

  const database = createAdminClient();
  let paymentId: string | undefined;
  let checkoutUrl: string;
  try {
    const { data, error } = await database
      .rpc("create_payment", {
        p_user_id: user.id,
        p_pack_id: pack.id,
        p_amount_cents: pack.priceCents,
        p_credits: pack.credits,
      })
      .single<{ answer: keyof typeof refusals | "ok"; payment_id: string; payment_created_at: string }>();
    if (error) throw new Error(error.message);
    if (data.answer !== "ok") return { error: refusals[data.answer] };
    paymentId = data.payment_id;
    checkoutUrl = await createCheckout(paymentId, new Date(data.payment_created_at), pack, user.email);
  } catch (error) {
    reportProblem("Checkout could not start", error);
    if (paymentId) await database.rpc("abandon_payment", { p_payment_id: paymentId });
    return { error: "Checkout didn't open. You haven't been charged. Try again in a moment." };
  }
  // Outside the try block, because redirect() works by throwing.
  redirect(checkoutUrl);
}

async function createCheckout(
  paymentId: string,
  createdAt: Date,
  pack: Pack,
  email: string | undefined,
): Promise<string> {
  const { STRIPE_SECRET_KEY, SITE_URL } = checkoutEnv();
  const stripe = new Stripe(STRIPE_SECRET_KEY);
  const metadata = { payment_id: paymentId };

  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      customer_email: email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "cad",
            unit_amount: pack.priceCents,
            product_data: { name: `${pack.credits.toLocaleString("en-CA")} ReelForge credits` },
          },
        },
      ],
      // Cards only (with Apple Pay and Google Pay). Bank debits can bounce days later.
      allowed_payment_method_types: ["card"],
      // Ask the bank to confirm the buyer. If it does, the bank usually carries the
      // cost of a "this wasn't me" chargeback instead of us.
      payment_method_options: { card: { request_three_d_secure: "any" } },
      // Always charge CAD, so refunds and our records use one currency.
      adaptive_pricing: { enabled: false },
      metadata,
      payment_intent_data: { metadata },
      // Counted from when the order was made, so asking again gives the same checkout.
      expires_at: Math.floor(createdAt.getTime() / 1000) + 23 * 60 * 60,
      success_url: `${SITE_URL}/credits?payment=${paymentId}`,
      cancel_url: `${SITE_URL}/credits/buy`,
    },
    // If this request is retried, Stripe returns the same checkout instead of a second one.
    { idempotencyKey: paymentId },
  );
  if (!session.url) throw new Error("Stripe returned no checkout address");
  return session.url;
}
