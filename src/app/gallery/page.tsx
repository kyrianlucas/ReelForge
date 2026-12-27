import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { StudioHeader } from "@/components/studio-header";
import { Takes } from "@/components/takes";
import { requireUser } from "@/lib/auth";
import { getMyTakes, getStudioModels } from "@/lib/studio";

export const metadata: Metadata = { title: "Gallery" };

const filters = [
  { kind: undefined, label: "Everything" },
  { kind: "image", label: "Images" },
  { kind: "video", label: "Videos" },
] as const;
const searchSchema = z.object({
  kind: z.enum(["image", "video"]).optional().catch(undefined),
  before: z.iso.datetime({ offset: true }).optional().catch(undefined),
});

const linkTo = (search: { kind?: string; before?: string }) => {
  const query = new URLSearchParams(Object.entries(search).filter((entry): entry is [string, string] => !!entry[1]));
  return query.size > 0 ? `/gallery?${query}` : "/gallery";
};

export default async function GalleryPage({ searchParams }: PageProps<"/gallery">) {
  await requireUser();
  const { kind, before } = searchSchema.parse(await searchParams);
  const [models, { takes, older }] = await Promise.all([getStudioModels(), getMyTakes({ kind, before, limit: 24 })]);

  return (
    <>
      <StudioHeader />
      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-16">
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
          <h1 className="title-wide text-[clamp(2.2rem,5vw,4rem)]">Your gallery</h1>
          <nav aria-label="Filter" className="flex overflow-hidden rounded-[9px] border border-edge">
            {filters.map((filter) => (
              <Link
                key={filter.label}
                href={linkTo({ kind: filter.kind })}
                aria-current={filter.kind === kind ? "page" : undefined}
                className="choice px-4 py-2.5 font-medium not-first:border-l not-first:border-seam"
              >
                {filter.label}
              </Link>
            ))}
          </nav>
        </div>

        <Takes
          takes={takes}
          models={models}
          emptyTitle={before ? "That's everything" : "Nothing here yet"}
          emptyText={before ? "There are no older takes." : "Your finished takes are kept here for 30 days."}
        />

        <div className="mt-8 flex flex-wrap justify-center gap-4">
          {before && (
            <Link href={linkTo({ kind })} className="button-line">
              Back to the newest
            </Link>
          )}
          {older && (
            <Link href={linkTo({ kind, before: older })} className="button-line">
              Show older takes
            </Link>
          )}
          {takes.length === 0 && !before && (
            <Link href="/studio" className="button-primary">
              Make a take
            </Link>
          )}
        </div>
      </main>
    </>
  );
}
