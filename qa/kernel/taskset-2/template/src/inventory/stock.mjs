// The stock record of one SKU and the views handed to callers.
//   stock:<sku>   { sku, nextSeq, lots: [{ lotId, onHand, reserved, expiresOn, receivedSeq }] }
// `receivedSeq` numbers the lots of a SKU in the order they first arrived; `nextSeq` is the next number.
import { freeUnits, isExpired, pickOrder } from './allocation.mjs';

export const stockKey = (sku) => `stock:${sku}`;

export const emptyStock = (sku) => ({ sku, nextSeq: 1, lots: [] });

/** What callers see of a lot. */
export const lotView = (lot) => ({ lotId: lot.lotId, onHand: lot.onHand, reserved: lot.reserved, expiresOn: lot.expiresOn });

/**
 * What callers see of a SKU: totals over all its lots, the units that can still be promised today
 * (`available`: free units of the lots that have not expired) and the lots in pick order.
 */
export function stockView(doc, today) {
  const lots = pickOrder(doc.lots);
  const sum = (pick) => lots.reduce((total, lot) => total + pick(lot), 0);
  return {
    sku: doc.sku,
    onHand: sum((lot) => lot.onHand),
    reserved: sum((lot) => lot.reserved),
    available: sum((lot) => (isExpired(lot, today) ? 0 : freeUnits(lot))),
    lots: lots.map(lotView),
  };
}
