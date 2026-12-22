import { describe, expect, it } from "vitest";
import { toHistory, type LedgerRow } from "@/lib/credit-history";

let nextId = 1;
const row = (kind: LedgerRow["kind"], amount: number, reservation_id: string | null = null): LedgerRow => ({
  id: nextId++,
  kind,
  amount,
  reservation_id,
  created_at: "2026-12-22T12:00:00Z",
});
/** Rows are written oldest first, but the page reads them newest first. */
const history = (...rows: LedgerRow[]) => toHistory(rows.reverse()).map(({ label, amount }) => [label, amount]);

describe("toHistory", () => {
  it("shows a purchase as it is", () => {
    expect(history(row("purchase", 500))).toEqual([["Credits bought", 500]]);
  });

  it.each([
    ["still running", [row("reserve", -30, "a")], "Generation in progress, credits held", -30],
    ["finished", [row("reserve", -30, "a"), row("release", 30, "a"), row("charge", -30, "a")], "Generation", -30],
    ["failed", [row("reserve", -30, "a"), row("release", 30, "a")], "Failed generation, credits returned", 0],
    [
      "refunded",
      [row("reserve", -30, "a"), row("release", 30, "a"), row("charge", -30, "a"), row("refund", 30, "a")],
      "Generation, refunded",
      0,
    ],
  ])("shows a %s generation as one line", (_name, rows, label, amount) => {
    expect(history(...rows)).toEqual([[label, amount]]);
  });

  it("keeps overlapping generations apart, newest activity first", () => {
    expect(
      history(
        row("purchase", 100),
        row("reserve", -10, "a"),
        row("reserve", -20, "b"),
        row("release", 10, "a"),
        row("charge", -10, "a"),
      ),
    ).toEqual([
      ["Generation", -10],
      ["Generation in progress, credits held", -20],
      ["Credits bought", 100],
    ]);
  });
});
