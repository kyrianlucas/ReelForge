import Link from "next/link";
import { logOut } from "@/actions/auth";
import { formatCredits, getMyCredits } from "@/lib/credits";
import { Wordmark } from "./wordmark";

/** Top bar for signed-in pages. The balance is always in sight. */
export async function StudioHeader() {
  const { balance } = await getMyCredits();

  return (
    <header className="flex items-center justify-between gap-2 border-b border-seam px-5 py-3 sm:px-10">
      <Wordmark href="/studio" />
      <div className="flex items-center gap-1 sm:gap-3">
        <Link href="/credits" className="button-quiet whitespace-nowrap">
          <span className="mr-1.5 font-semibold tabular-nums">{formatCredits(balance)}</span>
          <span className="text-dim">{balance === 1 ? "credit" : "credits"}</span>
        </Link>
        <form action={logOut}>
          <button className="button-quiet whitespace-nowrap">Log out</button>
        </form>
      </div>
    </header>
  );
}
