import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** The signed-in user with a verified email, or null. Asks Supabase, not just the cookie. */
export async function getVerifiedUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.email_confirmed_at ? data.user : null;
}

/** Put this first in every private page and action. */
export async function requireUser() {
  const user = await getVerifiedUser();
  if (!user) redirect("/login");
  return user;
}
