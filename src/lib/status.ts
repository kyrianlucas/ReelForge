import "server-only";
import { createClient } from "@/lib/supabase/server";

type StatusRow = {
  is_paused: boolean;
  free_model_id: string | null;
  limited_until: string | null;
  max_pack_cents: number;
};

/** The limits that apply to the signed-in user. For display only: the database enforces them. */
export async function getMyStatus() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_my_status").single<StatusRow>();
  if (error) throw new Error(`Could not load your limits: ${error.message}`);
  return {
    isPaused: data.is_paused,
    freeModelId: data.free_model_id,
    limitedUntil: data.limited_until,
    maxPackCents: data.max_pack_cents,
  };
}

/** Whether the signed-in user has ever bought a pack. Row Level Security limits it to their own. */
export async function hasPaidBefore(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("payments").select("id").eq("status", "paid").limit(1);
  if (error) throw new Error(`Could not load your payments: ${error.message}`);
  return data.length > 0;
}
