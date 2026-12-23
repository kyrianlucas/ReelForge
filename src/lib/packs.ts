/** What we sell. 1 credit = CA$0.01. The browser only ever sends us a pack's id. */
export const packs = [
  { id: "short", name: "Short", priceCents: 500, credits: 500 },
  { id: "feature", name: "Feature", priceCents: 1000, credits: 1000 },
  { id: "epic", name: "Epic", priceCents: 2500, credits: 2500 },
] as const;

export type Pack = (typeof packs)[number];

export const findPack = (id: unknown): Pack | undefined => packs.find((pack) => pack.id === id);

/** "CA$5", or "CA$5.50" when there are cents. */
export function formatPrice(cents: number): string {
  return `CA$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
}
