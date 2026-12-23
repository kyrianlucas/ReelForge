export type ReversalEffect = {
  /** Is this money gone from us right now? */
  takesMoney: boolean;
  /** "active" means leave the account alone. */
  accountAction: "active" | "flagged" | "suspended";
  /** Final states win if two messages arrive with the same timestamp. */
  isFinal: boolean;
};

export function refundEffect(status: string | null): ReversalEffect {
  const cameBack = status === "failed" || status === "canceled";
  return { takesMoney: !cameBack, accountAction: "active", isFinal: cameBack || status === "succeeded" };
}

export function disputeEffect(status: string): ReversalEffect {
  switch (status) {
    // An "inquiry": the bank is only asking. No money has moved.
    case "warning_needs_response":
    case "warning_under_review":
      return { takesMoney: false, accountAction: "flagged", isFinal: false };
    case "warning_closed":
      return { takesMoney: false, accountAction: "active", isFinal: true };
    // We won. The money and credits return, but an admin lifts the suspension.
    case "won":
      return { takesMoney: false, accountAction: "active", isFinal: true };
    case "lost":
      return { takesMoney: true, accountAction: "suspended", isFinal: true };
    // Settled before it became a full chargeback.
    case "prevented":
      return { takesMoney: true, accountAction: "flagged", isFinal: true };
    // Open disputes, and any new status Stripe adds later: assume the worst.
    default:
      return { takesMoney: true, accountAction: "suspended", isFinal: false };
  }
}
