import "server-only";
import type Stripe from "stripe";
import { disputeEffect, refundEffect, type ReversalEffect } from "@/lib/reversal-effects";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Acts on a Stripe message whose signature we have ALREADY checked.
 * Every branch is safe to repeat. If one throws, the webhook answers 500 and
 * Stripe sends the message again later, for up to three days.
 */
export async function handleStripeEvent(event: Stripe.Event): Promise<string> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return recordPayment(event.data.object);

    case "refund.created":
    case "refund.updated":
    case "refund.failed": {
      const refund = event.data.object;
      return recordReversal(event, refund, refundEffect(refund.status));
    }

    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed":
    case "charge.dispute.funds_withdrawn":
    case "charge.dispute.funds_reinstated": {
      const dispute = event.data.object;
      return recordReversal(event, dispute, disputeEffect(dispute.status));
    }

    default:
      return "ignored";
  }
}

async function recordPayment(session: Stripe.Checkout.Session): Promise<string> {
  if (session.payment_status !== "paid") return "not_paid_yet";
  const paymentId = session.metadata?.payment_id;
  if (!paymentId) return "not_ours";

  return callDatabase("record_payment", {
    p_payment_id: paymentId,
    p_session_id: session.id,
    p_payment_intent: idOf(session.payment_intent),
    p_amount_cents: session.amount_total,
    p_currency: session.currency,
  });
}

async function recordReversal(
  event: Stripe.Event,
  object: Stripe.Refund | Stripe.Dispute,
  effect: ReversalEffect,
): Promise<string> {
  const paymentIntent = idOf(object.payment_intent);
  if (!paymentIntent) return "not_ours";

  return callDatabase("record_reversal", {
    p_stripe_id: object.id,
    p_payment_intent: paymentIntent,
    p_amount_cents: object.amount,
    p_takes_money: effect.takesMoney,
    p_account_action: effect.accountAction,
    p_is_final: effect.isFinal,
    p_event_at: new Date(event.created * 1000).toISOString(),
  });
}

async function callDatabase(name: string, args: Record<string, unknown>): Promise<string> {
  const { data, error } = await createAdminClient().rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as string;
}

const idOf = (value: string | { id: string } | null) => (typeof value === "string" ? value : (value?.id ?? null));
