import "server-only";
import Stripe from "stripe";
import { checkoutEnv } from "@/lib/env";
import { reportProblem } from "@/lib/report";
import { createAdminClient } from "@/lib/supabase/admin";

type Missing = { id: string; payment_intent: string; asked_at: string };

/**
 * Asks Stripe what it really kept from each payment. Runs in the background, so a
 * slow answer never delays a customer's credits. Until then the dashboard estimates.
 */
export async function collectStripeFees(): Promise<number> {
  const database = createAdminClient();
  const { data, error } = await database.rpc("get_payments_without_fee");
  if (error) throw new Error(`get_payments_without_fee: ${error.message}`);
  const payments = data as Missing[];
  if (payments.length === 0) return 0;

  const stripe = new Stripe(checkoutEnv().STRIPE_SECRET_KEY);
  let collected = 0;
  for (const { id, payment_intent: intent, asked_at: askedAt } of payments) {
    try {
      const saved = await database.rpc("set_payment_fee", {
        p_id: id,
        p_fee_cents: await feeFor(stripe, intent),
        p_asked_at: askedAt,
      });
      if (saved.error) throw new Error(saved.error.message);
      collected++;
    } catch (cause) {
      reportProblem("A Stripe fee is still unknown", cause, id);
    }
  }
  return collected;
}

/** The fee on the charge itself, plus the fee Stripe adds when a customer disputes it. */
async function feeFor(stripe: Stripe, intent: string): Promise<number> {
  const [payment, disputes] = await Promise.all([
    stripe.paymentIntents.retrieve(intent, { expand: ["latest_charge.balance_transaction"] }),
    stripe.disputes.list({ payment_intent: intent }),
  ]);
  const charge = payment.latest_charge;
  const transaction = charge && typeof charge !== "string" ? charge.balance_transaction : null;
  if (!transaction || typeof transaction === "string") throw new Error("Stripe hasn't worked out the fee yet");

  const transactions = [transaction, ...disputes.data.flatMap((dispute) => dispute.balance_transactions)];
  if (transactions.some(({ currency }) => currency !== "cad")) throw new Error("The fee isn't in Canadian dollars");
  return transactions.reduce((total, { fee }) => total + fee, 0);
}
