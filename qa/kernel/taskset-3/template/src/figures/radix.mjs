// Figures in another radix. The yard terminals and the weighbridge controllers of the older docks
// speak binary, octal, hexadecimal and base 36; a few label printers take anything from 2 to 36.
import { figure, optionalCount } from './guard.mjs';

/** A figure in the given radix (ten when left out). Fractions are written out after a point. */
export function toRadix(value, radix) {
  figure(value);
  return value.toString(optionalCount(radix));
}

/**
 * A tally in the given radix (ten when left out). Tallies are counted in BigInt; a whole number is
 * accepted as well and counted as the BigInt of the same value.
 */
export function tallyToRadix(tally, radix) {
  if (typeof tally !== 'bigint') figure(tally);
  optionalCount(radix);
  const count = typeof tally === 'bigint' ? tally : BigInt(tally);
  return count.toString(radix);
}
