/**
 * Pure grouping for offered floor-plan layouts.
 *
 * Product direction: complementary layouts (different activities/spaces) are
 * all accessible; alternatives within the same group require a client choice.
 * Group key prefers explicit offerGroupKey, then template spaceId, then a
 * stable label slug — event-type agnostic.
 */
export type OfferGroupInput = {
  offerId: string;
  templateId: string;
  name: string;
  spaceId?: string | null;
  /** Venue/setup override when present. */
  offerGroupKey?: string | null;
  sortOrder?: number;
};

export type OfferGroup = {
  groupKey: string;
  offers: OfferGroupInput[];
  /** True when the couple must pick among alternatives in this group. */
  requiresSelection: boolean;
  /** Sole offer in group — eligible for auto-seed / direct access. */
  soleOffer: OfferGroupInput | null;
};

function slugLabel(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "layout";
}

export function resolveOfferGroupKey(offer: OfferGroupInput): string {
  const explicit = (offer.offerGroupKey ?? "").trim();
  if (explicit) return explicit;
  const space = (offer.spaceId ?? "").trim();
  if (space) return `space:${space}`;
  return `label:${slugLabel(offer.name)}`;
}

export function groupFloorPlanOffers(offers: OfferGroupInput[]): OfferGroup[] {
  const map = new Map<string, OfferGroupInput[]>();
  const ordered = [...offers].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name),
  );
  for (const offer of ordered) {
    const key = resolveOfferGroupKey(offer);
    const list = map.get(key) ?? [];
    list.push(offer);
    map.set(key, list);
  }
  return [...map.entries()].map(([groupKey, groupOffers]) => ({
    groupKey,
    offers: groupOffers,
    requiresSelection: groupOffers.length > 1,
    soleOffer: groupOffers.length === 1 ? groupOffers[0]! : null,
  }));
}

/**
 * Ceremony + Reception with distinct names and null space_id become two
 * complementary groups (not one exclusive chooser).
 */
export function complementaryGroupsWithoutSpaces(example: {
  ceremonyName: string;
  receptionName: string;
}): OfferGroup[] {
  return groupFloorPlanOffers([
    { offerId: "c", templateId: "tc", name: example.ceremonyName, spaceId: null, sortOrder: 0 },
    { offerId: "r", templateId: "tr", name: example.receptionName, spaceId: null, sortOrder: 1 },
  ]);
}
