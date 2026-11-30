// Input checks shared by the service calls. Each throws ValidationError with a code of its own.
import { ValidationError } from '../util/errors.mjs';
import { isCalendarDate } from './dates.mjs';

const SKU = /^[A-Z0-9][A-Z0-9-]{0,31}$/;
const LOT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

export function requireSku(sku) {
  if (typeof sku !== 'string' || !SKU.test(sku)) throw new ValidationError('INVALID_SKU', `Not a SKU: ${String(sku)}`);
  return sku;
}

export function requireLotId(lotId) {
  if (typeof lotId !== 'string' || !LOT.test(lotId)) throw new ValidationError('INVALID_LOT', `Not a lot id: ${String(lotId)}`);
  return lotId;
}

/** Quantities are whole units, at least one. */
export function requireQuantity(quantity) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new ValidationError('INVALID_QUANTITY', `Not a quantity: ${String(quantity)}`);
  }
  return quantity;
}

/** A lot either has no expiry date (null) or a calendar date. */
export function requireExpiry(expiresOn) {
  if (expiresOn !== null && !isCalendarDate(expiresOn)) {
    throw new ValidationError('INVALID_EXPIRY', `Not a calendar date: ${String(expiresOn)}`);
  }
  return expiresOn;
}

export function requireOrderId(orderId) {
  if (typeof orderId !== 'string' || orderId.trim() === '') throw new ValidationError('INVALID_ORDER', 'An order id is a non-empty string');
  return orderId;
}

/** The lines of an order: a non-empty array of { sku, quantity } objects. The fields are checked line by line later. */
export function requireLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0 || lines.some((line) => line === null || typeof line !== 'object')) {
    throw new ValidationError('INVALID_ORDER', 'An order has at least one line');
  }
  return lines;
}

export function requireHoldMinutes(minutes) {
  if (!Number.isSafeInteger(minutes) || minutes < 1) throw new ValidationError('INVALID_HOLD_MINUTES', 'holdMinutes is a whole number of minutes');
  return minutes;
}
