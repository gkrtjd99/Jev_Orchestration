// Which lots a hold is picked from.
//
// The depot picks first expired, first out: the lot with the earliest expiry date goes first, so that
// dated stock leaves the building before it turns. Lots without an expiry date keep, so they are picked
// last. Lots with the same expiry date (or both without one) are picked in the order they were received.
// A lot whose expiry date has passed is never picked; on its expiry date it still is.
import { compareDates } from './dates.mjs';

function comparePick(a, b) {
  const byDate = compareDates(a.expiresOn ?? '', b.expiresOn ?? '');
  return byDate !== 0 ? byDate : a.receivedSeq - b.receivedSeq;
}

/** The lots in the order they are picked. The input is not changed. */
export function pickOrder(lots) {
  return [...lots].sort(comparePick);
}

/** True when the lot can no longer be picked on `today` ('YYYY-MM-DD'). */
export function isExpired(lot, today) {
  return lot.expiresOn !== null && compareDates(lot.expiresOn, today) < 0;
}

/** Units of the lot that no hold has claimed. */
export const freeUnits = (lot) => lot.onHand - lot.reserved;

/**
 * Plans the picks for `quantity` units: [{ lotId, quantity }] in pick order, or null when the lots that
 * can be picked today do not have that many free units. Nothing is changed.
 */
export function allocate(lots, quantity, today) {
  const picks = [];
  let remaining = quantity;
  for (const lot of pickOrder(lots)) {
    if (remaining === 0) break;
    if (isExpired(lot, today)) continue;
    const take = Math.min(freeUnits(lot), remaining);
    if (take <= 0) continue;
    picks.push({ lotId: lot.lotId, quantity: take });
    remaining -= take;
  }
  return remaining === 0 ? picks : null;
}

/** Marks the picked units as reserved in their lots. */
export function claim(lots, picks) {
  for (const pick of picks) {
    const lot = lots.find((entry) => entry.lotId === pick.lotId);
    lot.reserved += pick.quantity;
  }
}

/** Gives the picked units back to their lots: they are on hand and free again. */
export function unclaim(lots, picks) {
  for (const pick of picks) {
    const lot = lots.find((entry) => entry.lotId === pick.lotId);
    if (lot) lot.reserved -= pick.quantity;
  }
}

/** Takes the picked units out of the building. Returns the lots that still hold something. */
export function ship(lots, picks) {
  for (const pick of picks) {
    const lot = lots.find((entry) => entry.lotId === pick.lotId);
    if (!lot) continue;
    lot.reserved -= pick.quantity;
    lot.onHand -= pick.quantity;
  }
  return lots.filter((lot) => lot.onHand > 0);
}
