export type LedgerRow = {
  id: number;
  kind: "purchase" | "bonus" | "reserve" | "release" | "charge" | "refund" | "reversal" | "adjustment";
  amount: number;
  reservation_id: string | null;
  created_at: string;
};

export type HistoryLine = {
  id: number;
  label: string;
  /** What this did to the user's credits in the end. Zero means they got everything back. */
  amount: number;
  date: string;
};

const simpleLabels: Partial<Record<LedgerRow["kind"], string>> = {
  purchase: "Credits bought",
  bonus: "Free credits",
  reversal: "Payment returned, credits removed",
  adjustment: "Balance correction",
};

/**
 * The ledger writes several rows for one generation (reserve, release, charge).
 * People only care how it ended, so this turns them into one line each.
 * Expects the newest rows first, and keeps that order.
 */
export function toHistory(rows: LedgerRow[]): HistoryLine[] {
  const generations = Map.groupBy(
    rows.filter((row) => row.reservation_id),
    (row) => row.reservation_id,
  );

  return rows.flatMap((row) => {
    if (!row.reservation_id) {
      return { id: row.id, label: simpleLabels[row.kind] ?? row.kind, amount: row.amount, date: row.created_at };
    }
    const group = generations.get(row.reservation_id)!;
    // One line per generation, placed where its newest row is.
    if (group[0] !== row) return [];
    return { id: row.id, date: row.created_at, ...describeGeneration(group) };
  });
}

function describeGeneration(group: LedgerRow[]): Pick<HistoryLine, "label" | "amount"> {
  const find = (kind: LedgerRow["kind"]) => group.find((row) => row.kind === kind);
  if (find("refund")) return { label: "Generation, refunded", amount: 0 };

  const charge = find("charge");
  if (charge) return { label: "Generation", amount: charge.amount };
  if (find("release")) return { label: "Failed generation, credits returned", amount: 0 };
  return { label: "Generation in progress, credits held", amount: group[0]!.amount };
}
