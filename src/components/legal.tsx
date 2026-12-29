import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL_VERSION } from "@/lib/business";
import { Wordmark } from "./wordmark";

export type LegalSection = { id: string; title: string; body: ReactNode };

/** The bar on top of pages that anyone can read, signed in or not. */
export function PublicHeader() {
  return (
    <header className="flex items-center justify-between border-b border-seam px-5 py-3 sm:px-10">
      <Wordmark />
      <Link href="/studio" className="button-quiet">
        Open studio
      </Link>
    </header>
  );
}

type LegalPageProps = { title: string; short: ReactNode; sections: LegalSection[] };

/** Terms, privacy and refunds: a plain summary first, then the full text beside its contents. */
export function LegalPage({ title, short, sections }: LegalPageProps) {
  const updated = new Date(`${LEGAL_VERSION}T12:00:00Z`).toLocaleDateString("en-CA", { dateStyle: "long" });

  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-20">
        <div className="grid items-end gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <h1 className="title-wide text-[clamp(2.4rem,6.4vw,5.4rem)]">{title}</h1>
          <p className="text-dim">Last updated {updated}</p>
        </div>

        <section aria-labelledby="short" className="mt-12 rounded-[10px] bg-seat p-6 sm:p-10">
          <h2 id="short" className="text-[1.35rem] font-semibold">
            The short version
          </h2>
          <div className="mt-4 max-w-[70ch] text-[1.1rem] leading-relaxed">{short}</div>
        </section>

        <div className="mt-14 grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
          <nav aria-label="On this page" className="self-start lg:sticky lg:top-8">
            <ol className="border-t border-seam">
              {sections.map((section) => (
                <li key={section.id} className="border-b border-seam">
                  <a href={`#${section.id}`} className="block py-2.5 text-dim transition-colors hover:text-screen">
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="prose-legal max-w-[68ch]">
            {sections.map((section) => (
              <section key={section.id} id={section.id}>
                <h2>{section.title}</h2>
                {section.body}
              </section>
            ))}
          </div>
        </div>
      </main>
    </>
  );
}