import Link from "next/link";

/** The mark is an "R" cut from a piece of film. Keep it in step with src/app/icon.svg. */
export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center gap-2.5 rounded-sm">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden="true">
        <path
          fillRule="evenodd"
          className="fill-tungsten"
          d="M4 3h15a9.5 9.5 0 0 1 4.6 17.8L29 29h-8.4l-4.5-7H11v7H4Zm7 6v7h7.5a3.5 3.5 0 0 0 0-7Z"
        />
        <path className="fill-room" d="M6.200 6h2.600v3H6.200Zm0 6h2.600v3H6.200Zm0 6h2.600v3H6.200Zm0 6h2.600v3H6.200Z" />
      </svg>
      <span className="font-display text-[1.06rem] font-[650] tracking-[-0.02em] [font-stretch:118%]">ReelForge</span>
    </Link>
  );
}
