import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { updateDisplayName } from "@/actions/profile";
import { Composer } from "@/components/composer";
import { Form } from "@/components/form";
import { StudioHeader } from "@/components/studio-header";
import { Takes } from "@/components/takes";
import { isAdmin } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { getMyCredits } from "@/lib/credits";
import { findMyPicture } from "@/lib/pictures";
import { getMyStatus } from "@/lib/status";
import { getMyTakes, getStudioModels } from "@/lib/studio";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Studio" };

export default async function StudioPage({ searchParams }: PageProps<"/studio">) {
  const user = await requireUser();
  const pictureId = z.uuid().safeParse((await searchParams).picture).data;
  const supabase = await createClient();
  const [{ data: profile, error }, models, { takes }, { balance }, { isPaused, freeModelId }, showAdmin, picture] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).single(),
    getStudioModels(),
    getMyTakes({ limit: 6 }),
    getMyCredits(),
    getMyStatus(),
    isAdmin(),
    pictureId ? findMyPicture(pictureId) : null,
  ]);
  if (error) throw new Error(`Could not load the profile: ${error.message}`);

  return (
    <>
      <StudioHeader />

      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-16">
        <h1 className="title-wide text-[clamp(2.2rem,5vw,4rem)] break-words">
          {profile.display_name ? `Ready when you are, ${profile.display_name}` : "Your studio is ready"}
        </h1>

        <Composer
          key={picture}
          models={models}
          balance={balance}
          isPaused={isPaused}
          freeModelId={freeModelId}
          startPictureId={picture}
        />
        <Takes
          takes={takes}
          models={models}
          emptyTitle="Your first take will appear here"
          emptyText="Describe a shot above, check the price, and press Generate."
        />
        {takes.length > 0 && (
          <Link href="/gallery" className="button-line mt-6">
            See everything in your gallery
          </Link>
        )}

        <section className="mt-14 grid gap-8 border-t border-seam pt-10 md:grid-cols-[1fr_minmax(0,440px)]">
          <div className="min-w-0">
            <h2 className="text-[1.35rem] font-semibold">Your account</h2>
            <p className="mt-2 leading-relaxed break-words text-dim">Signed in as {user.email}</p>
            {showAdmin && (
              <Link href="/admin" className="button-line mt-5">
                Open the admin dashboard
              </Link>
            )}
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
