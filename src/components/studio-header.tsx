import Link from "next/link";
import { logOut } from "@/actions/auth";
import { formatCredits, getMyCredits } from "@/lib/credits";
import { Wordmark } from "./wordmark";

/** Top bar for signed-in pages. The balance is always in sight. */
export async function StudioHeader() {
  const { balance } = await getMyCredits();

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-2 border-b border-seam px-5 py-3 sm:px-10">
      <Wordmark href="/studio" />
      <nav className="-mx-3 flex items-center max-sm:[&_.button-quiet]:px-3 sm:mx-0 sm:gap-2">
        <Link href="/studio" className="button-quiet">
          Studio
        </Link>
        <Link href="/gallery" className="button-quiet">
          Gallery
        </Link>
        <Link href="/credits" className="button-quiet whitespace-nowrap">
          <span className="mr-1.5 font-semibold tabular-nums">{formatCredits(balance)}</span>
          <span className="text-dim">{balance === 1 ? "credit" : "credits"}</span>
        </Link>
        <form action={logOut}>
          <button className="button-quiet whitespace-nowrap">Log out</button>
        </form>
      </nav>
    </header>
  );
}
