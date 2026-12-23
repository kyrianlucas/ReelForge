import "server-only";
import { createClient } from "@supabase/supabase-js";
import { adminEnv, env } from "@/lib/env";

/**
 * A database client with the secret key. Row Level Security does NOT apply, so
 * use it only for the credit and payment functions, after checking who is asking.
 */
export function createAdminClient() {
  return createClient(env().SUPABASE_URL, adminEnv().SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
