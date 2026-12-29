import Link from "next/link";
import type { ReactNode } from "react";
import { Wordmark } from "./wordmark";

/** Pieces shared by the admin pages. */

export function AdminHeader() {
  return (
    <header className="flex items-center justify-between gap-2 border-b border-seam px-5 py-3 sm:px-10">
      <Wordmark href="/studio" />
      <nav className="flex items-center gap-1 sm:gap-3">
        <Link href="/admin" className="button-quiet">
          Dashboard
        </Link>
        <Link href="/studio" className="button-quiet">
          Studio
        </Link>
      </nav>
    </header>
  );
}

type SectionProps = { title: string; note?: string; empty: string; children: ReactNode[] };

/** A titled list. Says so plainly when there is nothing in it. */
export function Section({ title, note, empty, children }: SectionProps) {
  return (
    <section className="min-w-0">
      <h2 className="text-[1.35rem] font-semibold">{title}</h2>
      {note && <p className="mt-1 max-w-[56ch] leading-relaxed text-dim">{note}</p>}
      {children.length > 0 ? (
        <ul className="mt-4 max-h-[560px] overflow-y-auto border-b border-seam">{children}</ul>
      ) : (
        <p className="mt-4 border-t border-seam pt-4 text-dim">{empty}</p>
      )}
    </section>
  );
}

type RowProps = { title: ReactNode; detail?: ReactNode; side?: ReactNode; children?: ReactNode };

export function Row({ title, detail, side, children }: RowProps) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-t border-seam py-4 pr-2">
      <div className="min-w-0 flex-1 basis-[220px]">
        <p className="break-words">{title}</p>
        {detail && <p className="mt-1 text-[0.95rem] leading-snug break-words text-dim">{detail}</p>}
        {children}
      </div>
      {side && <div className="shrink-0 text-[0.95rem] tabular-nums">{side}</div>}
    </li>
  );
}

/** A deleted account keeps a scrambled address, which means nothing to anyone. */
export const showEmail = (email: string) => (email.includes("@") ? email : "Deleted account");

export function UserLink({ id, email }: { id: string; email: string }) {
  return (
    <Link href={`/admin/users/${id}`} className="text-link break-all">
      {showEmail(email)}
    </Link>
  );
}

/** Our database only stores Stripe's id as the reason. This says what the id is about. */
export function FlagReason({ reason }: { reason: string }) {
  const id = /^Stripe (\S+)$/.exec(reason)?.[1];
  if (!id) return reason;
  const kind = id.startsWith("dp_") || id.startsWith("du_") ? "Chargeback" : "Refund or fraud warning";
  return `${kind} in Stripe (${id})`;
}

/** Says the status in words, so it never depends on colour alone. */
export function StatusLabel({ status }: { status: "active" | "flagged" | "suspended" }) {
  const words = { active: "Active", flagged: "Flagged", suspended: "Suspended" };
  return <span className={status === "active" ? "text-dim" : "font-semibold text-alert"}>{words[status]}</span>;
}

/** Today's spending as a strip of film: frames light up on the way to the cap. */
export function SpendingMeter({ spentUsd, capUsd }: { spentUsd: number; capUsd: number }) {
  const percent = capUsd > 0 ? Math.min(100, (spentUsd / capUsd) * 100) : 100;
  const isHigh = percent >= 80;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <p className="font-medium">fal costs today</p>
        <p className="tabular-nums">
          US${spentUsd.toFixed(2)} <span className="text-dim">of US${capUsd.toFixed(2)}</span>
        </p>
      </div>
      <div
        role="meter"
        aria-label="fal costs today, compared with the daily cap"
        aria-valuemin={0}
        aria-valuemax={capUsd}
        aria-valuenow={Math.min(spentUsd, capUsd)}
        aria-valuetext={`US$${spentUsd.toFixed(2)} of US$${capUsd.toFixed(2)}`}
        className="meter mt-3"
      >
        <div style={{ width: `${percent}%` }} className={isHigh ? "bg-alert" : "bg-tungsten"} />
      </div>
      {isHigh && <p className="mt-2 text-alert">Close to the cap. New takes stop when it is reached.</p>}
    </div>
  );
}
