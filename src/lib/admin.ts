import "server-only";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type Status = "active" | "flagged" | "suspended";

/** Amounts in Canadian cents. */
export type Money = {
  revenue: number;
  returned: number;
  fees: number;
  /** How many payments still use an estimated Stripe fee. */
  feesEstimated: number;
  fal: number;
  profit: number;
  takes: number;
  failed: number;
};

export type Overview = {
  markup: number;
  capUsd: number;
  spentUsd: number;
  isPaused: boolean;
  pausedUntil: string | null;
  today: Money;
  month: Money;
  creditsOwed: number;
  spenders: { id: string; email: string; status: Status; paid: number; takes: number }[];
  flagged: { id: string; email: string; status: Status; reason: string | null; at: string | null }[];
  blocked: { id: number; userId: string; email: string; stage: string; category: string; prompt: string | null; at: string }[];
  failed: {
    id: string;
    userId: string;
    email: string;
    model: string;
    failure: string;
    detail: string | null;
    finishedLate: boolean;
    at: string;
  }[];
  actions: { id: number; details: string; userId: string | null; email: string | null; at: string }[];
};

export type AdminUser = {
  id: string;
  email: string;
  status: Status;
  joined: string;
  isAdmin: boolean;
  balance: number;
  paid: number;
  returned: number;
  flags: { id: number; status: Status; reason: string; at: string }[];
  takes: {
    id: string;
    model: string;
    prompt: string;
    status: string;
    failure: string | null;
    credits: number;
    at: string;
    isRefunded: boolean;
  }[];
};

export async function isAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("is_admin");
  if (error) throw new Error(`is_admin: ${error.message}`);
  return data === true;
}

/**
 * Whether this session may open the dashboard. An admin also needs a code from their
 * authenticator app, so a stolen password alone is not enough.
 */
export async function getAdminAccess(): Promise<"needs_code" | "yes"> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_access");
  if (error) throw new Error(`admin_access: ${error.message}`);
  // Others see "not found", so the page isn't even hinted at.
  if (data !== "yes" && data !== "needs_code") notFound();
  return data;
}

/** Put this first in every admin page and action. */
export async function requireAdmin() {
  const user = await requireUser();
  if ((await getAdminAccess()) !== "yes") redirect("/admin/verify");
  return user;
}

/** Calls an admin function. The database checks again that this person is an admin. */
export async function callAdmin<T>(name: string, adminId: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await createAdminClient().rpc(name, { p_admin_id: adminId, ...args });
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

/** 123450 becomes "CA$1,234.50". */
export function formatMoney(cents: number): string {
  const amount = (Math.abs(cents) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${cents < 0 ? "\u2212" : ""}CA$${amount}`;
}
