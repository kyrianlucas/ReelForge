import type { Metadata } from "next";
import { logOut } from "@/actions/auth";
import { updateDisplayName } from "@/actions/profile";
import { Form } from "@/components/form";
import { Wordmark } from "@/components/wordmark";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Studio" };

export default async function StudioPage() {
  const user = await requireUser();
  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .single();
  if (error) throw new Error(`Could not load the profile: ${error.message}`);

  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b border-seam px-5 py-3 sm:px-10">
        <Wordmark href="/studio" />
        <form action={logOut}>
          <button className="button-quiet">Log out</button>
        </form>
      </header>

      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-16">
        <h1 className="title-wide text-[clamp(2.2rem,5vw,4rem)] break-words">
          {profile.display_name ? `Ready when you are, ${profile.display_name}` : "Your studio is ready"}
        </h1>

        <section aria-label="Your reel" className="film film-x mt-10 overflow-hidden rounded-[10px]">
          <div className="grid min-h-[300px] flex-1 place-items-center rounded-[5px] bg-seat px-6 py-14 text-center sm:min-h-[380px]">
            <div>
              <p className="text-[1.35rem] font-semibold text-balance">Your first take will appear here</p>
              <p className="mx-auto mt-2 max-w-[44ch] leading-relaxed text-balance text-dim">
                Creation tools are still being built. Your account is set up and waiting for them.
              </p>
            </div>
          </div>
        </section>

        <section className="mt-14 grid gap-8 border-t border-seam pt-10 md:grid-cols-[1fr_minmax(0,440px)]">
          <div className="min-w-0">
            <h2 className="text-[1.35rem] font-semibold">Your account</h2>
            <p className="mt-2 leading-relaxed break-words text-dim">Signed in as {user.email}</p>
          </div>
          <Form
            action={updateDisplayName}
            submit="Save name"
            pending="Saving…"
            fields={[
              {
                name: "displayName",
                label: "Display name",
                autoComplete: "nickname",
                maxLength: 50,
                defaultValue: profile.display_name ?? "",
              },
            ]}
          />
        </section>
      </main>
    </>
  );
}
