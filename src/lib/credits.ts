import "server-only";
import { cache } from "react";
import { toHistory, type HistoryLine, type LedgerRow } from "@/lib/credit-history";
import { createClient } from "@/lib/supabase/server";

type Credits = { balance: number; held: number };

/** The signed-in user's credits. Asked once per page load, however many places show it. */
export const getMyCredits = cache(async (): Promise<Credits> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_my_credits").single<Credits>();
  if (error) throw new Error(`Could not load credits: ${error.message}`);
  return data;
});

/** Recent activity for the signed-in user. Row Level Security limits it to their own rows. */
export async function getMyCreditHistory(): Promise<HistoryLine[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("credit_ledger")
    .select("id, kind, amount, reservation_id, created_at")
    .order("id", { ascending: false })
    .limit(200)
    .overrideTypes<LedgerRow[], { merge: false }>();
  if (error) throw new Error(`Could not load credit history: ${error.message}`);
  return toHistory(data);
}

/** One of the signed-in user's payments, or null if it isn't theirs. */
export async function getMyPayment(id: string): Promise<{ status: "pending" | "paid"; credits: number } | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("payments").select("status, credits").eq("id", id).maybeSingle();
  if (error) throw new Error(`Could not load the payment: ${error.message}`);
  return data;
}

export const formatCredits = (amount: number) => amount.toLocaleString("en-CA");
