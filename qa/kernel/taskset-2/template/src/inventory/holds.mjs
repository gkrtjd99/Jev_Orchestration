// Hold records.
//   hold:<id>   { id, sku, orderId, quantity, picks: [{ lotId, quantity }], status, expiresAt }
// A hold starts 'active' and ends exactly once as 'released', 'committed' or 'expired'.
import { ConflictError, NotFoundError } from '../util/errors.mjs';

export const HOLD_PREFIX = 'hold:';
export const holdKey = (id) => `${HOLD_PREFIX}${id}`;

export const ACTIVE = 'active';
export const ENDINGS = Object.freeze(['released', 'committed', 'expired']);

export function newHold({ id, sku, orderId, quantity, picks, expiresAt }) {
  return { id, sku, orderId, quantity, picks: picks.map((pick) => ({ ...pick })), status: ACTIVE, expiresAt };
}

/** What callers see of a hold. */
export function holdView(hold) {
  return {
    id: hold.id,
    sku: hold.sku,
    orderId: hold.orderId,
    quantity: hold.quantity,
    picks: hold.picks.map((pick) => ({ lotId: pick.lotId, quantity: pick.quantity })),
    status: hold.status,
    expiresAt: hold.expiresAt,
  };
}

export function unknownHold(id) {
  return new NotFoundError('UNKNOWN_HOLD', `No hold ${String(id)}`);
}

/** Throws ConflictError HOLD_NOT_ACTIVE unless the hold can still be ended. */
export function requireActive(hold) {
  if (hold.status !== ACTIVE) throw new ConflictError('HOLD_NOT_ACTIVE', `Hold ${hold.id} is already ${hold.status}`);
  return hold;
}

/** True when the hold has run out at `now` (a Date): at its `expiresAt` instant it is overdue. */
export function isOverdue(hold, now) {
  return hold.status === ACTIVE && Date.parse(hold.expiresAt) <= now.getTime();
}
