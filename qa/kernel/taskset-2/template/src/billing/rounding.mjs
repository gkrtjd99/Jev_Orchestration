// Rounding modes. Which one applies is a business rule of the calling module, never a default to rely on.
import { ValidationError } from '../util/errors.mjs';

/**
 * The modes, with what each does to 2.5, -2.5, 2.1 and -2.1 when rounding to whole numbers:
 *
 *   half-up     nearest, a tie goes away from zero            3  -3   2  -2
 *   half-down   nearest, a tie goes toward zero               2  -2   2  -2
 *   half-even   nearest, a tie goes to the even neighbour     2  -2   2  -2   (3.5 -> 4)
 *   up          away from zero                                3  -3   3  -3
 *   down        toward zero                                   2  -2   2  -2
 *   ceiling     toward positive infinity                      3  -2   3  -2
 *   floor       toward negative infinity                      2  -3   2  -3
 */
export const ROUNDING_MODES = Object.freeze(['half-up', 'half-down', 'half-even', 'up', 'down', 'ceiling', 'floor']);

/** Throws ValidationError BAD_MODE unless `mode` is one of ROUNDING_MODES. */
export function requireMode(mode) {
  if (!ROUNDING_MODES.includes(mode)) throw new ValidationError('BAD_MODE', `Unknown rounding mode: ${String(mode)}`);
  return mode;
}

/**
 * Rounds `value` to `digits` decimals in the given mode.
 * @param {number} value
 * @param {number} digits  0 or more
 * @param {string} mode    one of ROUNDING_MODES
 * @returns {number}
 */
export function roundTo(value, digits, mode) {
  requireMode(mode);
  const factor = 10 ** digits;
  // The products and quotients that arrive here carry binary noise (1.005 * 100 is 100.49999999999999);
  // fifteen significant digits is what a double holds reliably, so the noise is cut off there.
  const scaled = Number((value * factor).toPrecision(15));
  const sign = scaled < 0 ? -1 : 1;
  const magnitude = Math.abs(scaled);
  const whole = Math.floor(magnitude);
  const rest = magnitude - whole;
  let result;
  switch (mode) {
    case 'half-up': result = sign * (rest >= 0.5 ? whole + 1 : whole); break;
    case 'half-down': result = sign * (rest > 0.5 ? whole + 1 : whole); break;
    case 'half-even': result = sign * (rest > 0.5 || (rest === 0.5 && whole % 2 === 1) ? whole + 1 : whole); break;
    case 'up': result = sign * (rest > 0 ? whole + 1 : whole); break;
    case 'down': result = sign * whole; break;
    case 'ceiling': result = Math.ceil(scaled); break;
    default: result = Math.floor(scaled); break;
  }
  return result / factor;
}
