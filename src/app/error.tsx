"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="max-w-[460px]">
        <h1 className="title-wide text-[2.4rem]">The projector jammed</h1>
        <p className="mt-4 mb-8 text-[1.05rem] leading-relaxed text-dim">
          This page didn&apos;t load. Try again in a moment.
        </p>
        <button onClick={reset} className="button-primary">
          Try again
        </button>
      </div>
    </main>
  );
}
