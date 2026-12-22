import Link from "next/link";
import { FilmStrip } from "@/components/film-strip";
import { Wordmark } from "@/components/wordmark";
import { getVerifiedUser } from "@/lib/auth";

export default async function HomePage() {
  const user = await getVerifiedUser();

  return (
    <div className="flex min-h-dvh flex-col overflow-hidden">
      <header className="flex items-center justify-between px-5 py-4 sm:px-10">
        <Wordmark />
        <Link href={user ? "/studio" : "/login"} className="button-quiet">
          {user ? "Open studio" : "Log in"}
        </Link>
      </header>

      <main className="flex flex-1 flex-col">
        <div className="mt-4 -ml-8 -rotate-[1.5deg]">
          <FilmStrip direction="x" frameClass="aspect-[2.39] h-[clamp(190px,40vh,460px)]" />
        </div>
        <div className="mt-auto grid items-end gap-8 px-5 pt-12 pb-10 sm:px-10 lg:grid-cols-[1fr_390px] lg:gap-16">
          <h1 className="title-wide text-[clamp(2.5rem,6.6vw,6.4rem)]">Describe the shot. Watch it roll.</h1>
          <div>
            <p className="text-[1.1rem] leading-relaxed text-dim">
              ReelForge turns your words and stills into cinematic images and video. You see the exact price before
              every take, and a failed take costs you nothing.
            </p>
            <Link href={user ? "/studio" : "/signup"} className="button-primary mt-7">
              {user ? "Open your studio" : "Create your account"}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
