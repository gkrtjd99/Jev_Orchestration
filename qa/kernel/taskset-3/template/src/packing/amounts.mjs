// Weights and volumes as the loading desk enters them: decimal text with at most three places after
// the point ('12', '12.5', '0.075'). Weights are kilograms, volumes are litres.
import { ValidationError } from '../util/errors.mjs';

const AMOUNT = /^(0|[1-9]\d*)(\.\d{1,3})?$/;

/** Whether the value is amount text. */
export const isAmount = (value) => typeof value === 'string' && AMOUNT.test(value);

/** Amount text -> number. Anything else throws ValidationError with the given code. */
export function toNumber(value, code, what) {
  if (!isAmount(value)) throw new ValidationError(code, `${what} must be an amount such as '12.5'`);
  return Number(value);
}

/** A sum of amounts, rounded back to three places for display. */
export const round3 = (value) => Math.round(value * 1000) / 1000;
