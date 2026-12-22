import type { ReactNode } from "react";
import { FilmStrip } from "./film-strip";
import { Wordmark } from "./wordmark";

type AuthScreenProps = { title: string; intro?: ReactNode; children?: ReactNode };

/** Shared layout for every sign-in page: the form beside a running reel. */
export function AuthScreen({ title, intro, children }: AuthScreenProps) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(480px,5fr)_7fr]">
      <main className="flex flex-col px-6 py-6 sm:px-12 lg:px-16 lg:py-9">
        <Wordmark />
        <div className="my-auto w-full max-w-[400px] py-14">
          <h1 className="title-wide text-[2.35rem] sm:text-[2.75rem]">{title}</h1>
          {intro && <div className="mt-4 text-[1.05rem] leading-relaxed text-dim">{intro}</div>}
          {children && <div className="mt-9">{children}</div>}
        </div>
      </main>
      <div className="relative hidden overflow-hidden bg-seat lg:block">
        <div className="absolute -top-[12%] left-1/2 -translate-x-1/2 rotate-[7deg]">
          <FilmStrip direction="y" frameClass="h-[25vw] w-[46vw]" />
        </div>
      </div>
    </div>
  );
}
