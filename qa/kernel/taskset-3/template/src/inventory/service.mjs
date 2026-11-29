// Stock control of the depot: lots, holds and shipments.
//
// Stock is kept per SKU as a list of lots. A lot has units on hand, some of them reserved by holds, and
// an optional expiry date. The expiry date is a calendar date at the depot: a lot may be picked up to
// and including that day (the depot's day, see `timeZone`), and never after it.
//
// A hold reserves units of one SKU for an order. It names the lots the units will be picked from
// (allocation.mjs) and it ends exactly once:
//   released    the order was cancelled; the units are free again
//   committed   the units left the building; they are no longer on hand
//   expired     nobody did either before `expiresAt`; expireHolds, which the scheduler calls every
//               minute on every worker, frees the units
// Until a hold ends, its units are reserved and nobody else can get them. Time alone does not end a
// hold: a hold that has run out stays active, and can still be released or committed, until
// expireHolds gets to it.
//
// Every worker process of the depot creates its own InventoryService on the shared database
// (store.mjs describes the client). Records:
//   stock:<sku>   see stock.mjs
//   hold:<id>     see holds.mjs
import { ConflictError, NotFoundError, ValidationError } from '../util/errors.mjs';
import { allocate, claim, ship, unclaim } from './allocation.mjs';
import { calendarDate, minutesAfter, requireTimeZone } from './dates.mjs';
import { HOLD_PREFIX, holdKey, holdView, isOverdue, newHold, requireActive, unknownHold } from './holds.mjs';
import { emptyStock, lotView, stockKey, stockView } from './stock.mjs';
import {
  requireExpiry, requireHoldMinutes, requireLines, requireLotId, requireOrderId, requireQuantity, requireSku,
} from './validation.mjs';

export class InventoryService {
  /**
   * @param {object} options
   * @param {object} options.store      database client: get, put, list (store.mjs)
   * @param {() => Date} [options.clock]  the current instant; injected so that tests can move time
   * @param {string} [options.timeZone]   IANA time zone of the depot. Expiry dates are days in this zone.
   * @param {number} [options.holdMinutes]  how long a hold lasts before expireHolds may end it
   */
  constructor({ store, clock = () => new Date(), timeZone = 'UTC', holdMinutes = 30 } = {}) {
    if (!store || typeof store.get !== 'function' || typeof store.put !== 'function' || typeof store.list !== 'function') {
      throw new ValidationError('INVALID_STORE', 'A store with get, put and list is required');
    }
    this.store = store;
    this.clock = clock;
    this.timeZone = requireTimeZone(timeZone);
    this.holdMinutes = requireHoldMinutes(holdMinutes);
    this.issued = 0;
  }

  /** The depot's current day, 'YYYY-MM-DD'. */
  today() {
    return calendarDate(this.clock());
  }

  /** A new hold id. Ids are opaque to callers. */
  nextHoldId() {
    this.issued += 1;
    return `H${this.clock().getTime().toString(36)}-${this.issued}`;
  }

  async loadStock(sku) {
    const found = await this.store.get(stockKey(sku));
    if (!found) throw new NotFoundError('UNKNOWN_SKU', `Nothing was ever received for ${sku}`);
    return found.value;
  }

  async loadHold(id) {
    if (typeof id !== 'string' || id === '') throw unknownHold(id);
    const found = await this.store.get(holdKey(id));
    if (!found) throw unknownHold(id);
    return found.value;
  }

  /**
   * Books units into a lot. The first receipt of a lot id creates the lot; later receipts of the same
   * lot add to it and must name the same expiry date (ConflictError LOT_MISMATCH otherwise).
   * Resolves to the lot: { lotId, onHand, reserved, expiresOn }.
   */
  async receive({ sku, lotId, quantity, expiresOn = null } = {}) {
    requireSku(sku);
    requireLotId(lotId);
    requireQuantity(quantity);
    requireExpiry(expiresOn);
    const found = await this.store.get(stockKey(sku));
    const doc = found ? found.value : emptyStock(sku);
    let lot = doc.lots.find((entry) => entry.lotId === lotId);
    if (lot) {
      if (lot.expiresOn !== expiresOn) {
        throw new ConflictError('LOT_MISMATCH', `Lot ${lotId} of ${sku} expires on ${lot.expiresOn ?? 'no date'}`);
      }
      lot.onHand += quantity;
    } else {
      lot = { lotId, onHand: quantity, reserved: 0, expiresOn, receivedSeq: doc.nextSeq };
      doc.nextSeq += 1;
      doc.lots.push(lot);
    }
    await this.store.put(stockKey(sku), doc);
    return lotView(lot);
  }

  /**
   * The SKU as callers see it: { sku, onHand, reserved, available, lots } with the lots in pick order.
   * NotFoundError UNKNOWN_SKU when nothing was ever received for it.
   */
  async stock(sku) {
    requireSku(sku);
    return stockView(await this.loadStock(sku), this.today());
  }

  /**
   * Reserves `quantity` units of a SKU for an order and resolves to the hold:
   * { id, sku, orderId, quantity, picks: [{ lotId, quantity }], status: 'active', expiresAt }.
   * ConflictError INSUFFICIENT_STOCK when the lots that can be picked today do not have that many free
   * units; nothing is reserved then.
   */
  async reserve({ sku, quantity, orderId } = {}) {
    requireSku(sku);
    requireQuantity(quantity);
    requireOrderId(orderId);
    const doc = await this.loadStock(sku);
    const picks = allocate(doc.lots, quantity, this.today());
    if (!picks) throw new ConflictError('INSUFFICIENT_STOCK', `Not enough free stock of ${sku} for ${quantity}`);
    claim(doc.lots, picks);
    await this.store.put(stockKey(sku), doc);
    const hold = newHold({
      id: this.nextHoldId(), sku, orderId, quantity, picks, expiresAt: minutesAfter(this.clock(), this.holdMinutes),
    });
    await this.store.put(holdKey(hold.id), hold);
    return holdView(hold);
  }

  /**
   * Reserves every line of an order, one hold per line, and resolves to the holds in line order.
   * An order is all or nothing: when a line cannot be reserved the call rejects with that line's error
   * and none of the order's lines stays on hold.
   */
  async reserveOrder({ orderId, lines } = {}) {
    requireOrderId(orderId);
    requireLines(lines);
    const holds = [];
    for (const line of lines) {
      holds.push(await this.reserve({ sku: line.sku, quantity: line.quantity, orderId }));
    }
    return holds;
  }

  /** The hold with that id. NotFoundError UNKNOWN_HOLD when there is none. */
  async getHold(id) {
    return holdView(await this.loadHold(id));
  }

  async endHold(hold, status) {
    const ended = { ...hold, status };
    await this.store.put(holdKey(hold.id), ended);
    return ended;
  }

  /**
   * Cancels a hold: its units are free again. Resolves to the hold with status 'released'.
   * NotFoundError UNKNOWN_HOLD; ConflictError HOLD_NOT_ACTIVE when the hold has already ended.
   */
  async release(id) {
    const hold = requireActive(await this.loadHold(id));
    const doc = await this.loadStock(hold.sku);
    unclaim(doc.lots, hold.picks);
    await this.store.put(stockKey(hold.sku), doc);
    return holdView(await this.endHold(hold, 'released'));
  }

  /**
   * Ships a hold: its units leave their lots for good, and a lot with nothing left on hand is dropped.
   * Resolves to the hold with status 'committed'.
   * NotFoundError UNKNOWN_HOLD; ConflictError HOLD_NOT_ACTIVE when the hold has already ended.
   */
  async commit(id) {
    const hold = requireActive(await this.loadHold(id));
    const doc = await this.loadStock(hold.sku);
    doc.lots = ship(doc.lots, hold.picks);
    await this.store.put(stockKey(hold.sku), doc);
    return holdView(await this.endHold(hold, 'committed'));
  }

  /**
   * Ends every active hold that has run out (expiresAt at or before now) as 'expired' and frees its
   * units. Resolves to the ids of the holds this call expired, sorted.
   */
  async expireHolds() {
    const now = this.clock();
    const rows = await this.store.list(HOLD_PREFIX);
    const expired = [];
    for (const { value: hold } of rows) {
      if (!isOverdue(hold, now)) continue;
      const doc = await this.loadStock(hold.sku);
      unclaim(doc.lots, hold.picks);
      await this.store.put(stockKey(hold.sku), doc);
      await this.endHold(hold, 'expired');
      expired.push(hold.id);
    }
    return expired.sort();
  }
}
