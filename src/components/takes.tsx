import type { ReactNode } from "react";
import { animateTake, deleteTake } from "@/actions/takes";
import type { StudioModel, Take } from "@/lib/studio";
import { ConfirmButton } from "./confirm-button";
import { PlayBoth } from "./play-both";
import { TakesRefresher } from "./takes-refresher";

const failures: Record<NonNullable<Take["failure"]>, string> = {
  rejected: "The model refused this take",
  failed: "This take didn't work out",
  timed_out: "This take ran out of time",
  blocked: "Our safety check stopped this take",
};

type TakesProps = { takes: Take[]; models: StudioModel[]; emptyTitle: string; emptyText: string };

/** Generations as a contact sheet: frames on a sheet of film. A comparison is one wide frame. */
export function Takes({ takes, models, emptyTitle, emptyText }: TakesProps) {
  const open = takes.filter(({ status }) => status === "queued" || status === "running");
  const frames = [...Map.groupBy(takes, (take) => take.comparison_id ?? take.id).values()];
  const nameOf = (take: Take) => models.find(({ id }) => id === take.model_id)?.name ?? take.model_id;

  return (
    <section aria-label="Your takes" className="film film-x mt-12 overflow-hidden rounded-[10px]">
      {open.length > 0 && <TakesRefresher key={open.map(({ id }) => id).join()} />}
      {takes.length === 0 ? (
        <div className="grid min-h-[260px] flex-1 place-items-center rounded-[5px] bg-seat px-6 py-14 text-center">
          <div>
            <p className="text-[1.35rem] font-semibold text-balance">{emptyTitle}</p>
            <p className="mx-auto mt-2 max-w-[44ch] leading-relaxed text-balance text-dim">{emptyText}</p>
          </div>
        </div>
      ) : (
        <ul className="grid min-w-0 flex-1 grid-flow-dense gap-[10px] sm:grid-cols-2 lg:grid-cols-3">
          {frames.map((pair) =>
            pair.length === 2 ? (
              <Comparison key={pair[0]!.id} pair={pair} nameOf={nameOf} />
            ) : (
              <li key={pair[0]!.id} className="flex min-w-0 flex-col overflow-hidden rounded-[5px] bg-seat">
                <Frame take={pair[0]!} name={nameOf(pair[0]!)}>
                  <p className="line-clamp-2 leading-snug break-words">{pair[0]!.prompt}</p>
                </Frame>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}

function Comparison({ pair, nameOf }: { pair: Take[]; nameOf: (take: Take) => string }) {
  // The comparison is named after its first take, so the sides never swap.
  const sides = pair.toSorted((a, b) => Number(b.id === b.comparison_id) - Number(a.id === a.comparison_id));
  const canPlayBoth = sides.every(({ status, seconds, days_left: days }) => status === "succeeded" && seconds && days);
  const frames = (
    <div className="grid gap-px bg-black sm:grid-cols-2">
      {sides.map((take) => (
        <div key={take.id} className="flex min-w-0 flex-col bg-seat">
          <Frame take={take} name={nameOf(take)} />
        </div>
      ))}
    </div>
  );
  return (
    <li className="min-w-0 overflow-hidden rounded-[5px] bg-seat sm:col-span-full">
      <p className="m-4 line-clamp-2 leading-snug break-words">{sides[0]!.prompt}</p>
      {canPlayBoth ? <PlayBoth>{frames}</PlayBoth> : frames}
    </li>
  );
}

function Frame({ take, name, children }: { take: Take; name: string; children?: ReactNode }) {
  const credits = `${take.credits} ${take.credits === 1 ? "credit" : "credits"}`;
  const shape = take.aspect_ratio === "auto" ? "from a picture" : take.aspect_ratio;
  const details = [take.seconds && `${take.seconds} s`, shape, take.status === "succeeded" && credits];

  return (
    <>
      <div className="relative grid aspect-video place-items-center bg-black/40">
        <Picture take={take} credits={credits} />
      </div>
      <div className="flex flex-1 flex-col p-4">
        {children}
        <p className="mt-2 mb-3 text-[0.95rem] text-dim">
          <span className={children ? "" : "font-semibold text-screen"}>{name}</span>, {details.filter(Boolean).join(", ")}
        </p>
        <Actions take={take} />
      </div>
    </>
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
  if (take.days_left === 0) {
    return (
      <p className="px-6 text-center leading-relaxed">
        <span className="font-semibold">Deleted</span>
        <br />
        <span className="text-dim">The time we keep files is over</span>
      </p>
    );
  }
  if (take.status !== "succeeded") {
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
  const [file, preview] = [`/media/${take.id}/file`, `/media/${take.id}/preview`];
  const className = "absolute inset-0 size-full object-contain";
  return take.seconds ? (
    // Nothing but the preview is downloaded until someone presses play.
    <video src={file} poster={preview} controls loop playsInline preload="none" className={className} />
  ) : (
    <a href={file} target="_blank" className="absolute inset-0">
      {/* Already small, and private. The image optimiser would store it a second time. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={preview} alt={take.prompt} loading="lazy" className={className} />
    </a>
  );
}

const WARN_DAYS = 7;

/** What can be done with a finished take, and how long it is kept. */
function Actions({ take }: { take: Take }) {
  if (take.status !== "succeeded" && take.status !== "failed") return null;
  const days = take.days_left;
  const isSoon = days !== null && days <= WARN_DAYS;
  const link = "text-link inline-flex min-h-[40px] items-center";

  return (
    <div className="mt-auto border-t border-seam pt-2 text-[0.95rem]">
      {days ? (
        <p className={`pt-1 ${isSoon ? "font-medium text-alert" : "text-dim"}`}>
          {days === 1 ? "Deletes itself within a day" : `Deletes itself in ${days} days`}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-5">
        {days ? (
          <a href={`/media/${take.id}/download`} className={link}>
            {isSoon ? "Download now" : "Download"}
          </a>
        ) : null}
        {days && !take.seconds ? (
          <ConfirmButton action={animateTake} label="Animate" hidden={{ takeId: take.id }} className={link} />
        ) : null}
        <ConfirmButton
          action={deleteTake}
          label={days ? "Delete" : "Remove"}
          confirm={days ? "Yes, delete it" : "Yes, remove it"}
          hidden={{ takeId: take.id }}
          className={link}
        />
      </div>
    </div>
  );
}
