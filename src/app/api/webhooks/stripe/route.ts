import Stripe from "stripe";
import { webhookEnv } from "@/lib/env";
import { handleStripeEvent } from "@/lib/stripe-events";

/** Stripe calls this address. It is the ONLY place where a purchase adds credits. */
export async function POST(request: Request) {
  const { STRIPE_WEBHOOK_SECRET } = webhookEnv();
  // The signature covers the exact bytes Stripe sent, so read text, not JSON.
  const body = await request.text();
  const signature = request.headers.get("stripe-signature");

  let event: Stripe.Event;
  try {
    // Checks that Stripe wrote this message, and within the last 5 minutes.
    event = Stripe.webhooks.constructEvent(body, signature ?? "", STRIPE_WEBHOOK_SECRET);
  } catch {
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    return Response.json({ result: await handleStripeEvent(event) });
  } catch (error) {
    console.error(`Stripe event ${event.id} (${event.type}) failed:`, error);
    return Response.json({ error: "Not processed, please retry" }, { status: 500 });
  }
}
