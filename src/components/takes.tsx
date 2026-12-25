import type { StudioModel, Take } from "@/lib/studio";
import { TakesRefresher } from "./takes-refresher";

const failures: Record<NonNullable<Take["failure"]>, string> = {
  rejected: "The model refused this take",
  failed: "This take didn't work out",
  timed_out: "This take ran out of time",
  blocked: "Our safety check stopped this take",
};

/** The user's generations as a contact sheet: frames on a sheet of film. */
export function Takes({ takes, models }: { takes: Take[]; models: StudioModel[] }) {
  const open = takes.filter(({ status }) => status === "queued" || status === "running");

  return (
    <section aria-label="Your reel" className="film film-x mt-12 overflow-hidden rounded-[10px]">
      {open.length > 0 && <TakesRefresher key={open.map(({ id }) => id).join()} />}
      {takes.length === 0 ? (
        <div className="grid min-h-[260px] flex-1 place-items-center rounded-[5px] bg-seat px-6 py-14 text-center">
          <div>
            <p className="text-[1.35rem] font-semibold text-balance">Your first take will appear here</p>
            <p className="mx-auto mt-2 max-w-[44ch] leading-relaxed text-balance text-dim">
              Describe a shot above, check the price, and press Generate.
            </p>
          </div>
        </div>
      ) : (
        <ul className="grid min-w-0 flex-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-3">
          {takes.map((take) => (
            <Frame key={take.id} take={take} model={models.find(({ id }) => id === take.model_id)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Frame({ take, model }: { take: Take; model: StudioModel | undefined }) {
  const credits = `${take.credits} ${take.credits === 1 ? "credit" : "credits"}`;
  const details = [model?.name ?? take.model_id, take.seconds && `${take.seconds} s`, take.aspect_ratio];

  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-[5px] bg-seat">
      <div className="relative grid aspect-video place-items-center bg-black/40">
        <Picture take={take} credits={credits} />
      </div>
      <div className="p-4">
        <p className="line-clamp-2 leading-snug break-words">{take.prompt}</p>
        <p className="mt-2 text-[0.95rem] text-dim">
          {details.filter(Boolean).join(", ")}
          {take.status === "succeeded" && `, ${credits}`}
        </p>
      </div>
    </li>
  );
}

function Picture({ take, credits }: { take: Take; credits: string }) {
  if (take.status === "failed") {
    return (
      <p className="px-6 text-center leading-relaxed">
        <span className="font-semibold">{failures[take.failure ?? "failed"]}</span>
        <br />
        <span className="text-dim">{credits} returned</span>
      </p>
    );
  }
  if (!take.result_url) {
    return (
      <div className="developing grid size-full place-items-center">
        <p role="status" className="text-center leading-relaxed">
          <span className="font-semibold">Developing…</span>
          <br />
          <span className="text-dim">{credits} held</span>
        </p>
      </div>
    );
  }
  const className = "absolute inset-0 size-full object-contain";
  return take.seconds ? (
    <video src={take.result_url} controls loop muted playsInline preload="metadata" className={className} />
  ) : (
    // Results come from fal's servers for now; Phase 6 stores and resizes them.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={take.result_url} alt={take.prompt} loading="lazy" className={className} />
  );
}
