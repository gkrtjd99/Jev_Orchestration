// The four ways a figure is written on a freight document.
//
//   plain        the shortest text that still identifies the figure      1250.5, 1e+21, 0.000001
//   places       a fixed number of decimals                              1250.50
//   significant  a fixed number of significant digits                    1.251e+3, 1250.5
//   scientific   one digit, the decimals, a power of ten                 1.2505e+3
//
// The number of digits is passed on as given: the documents module decides it, and a count the
// platform refuses is refused here with the same RangeError.
import { figure, optionalCount } from './guard.mjs';

/** The plain form: what the figure looks like when nothing is asked for. */
export function toPlain(value) {
  return String(figure(value));
}

/** `places` decimals (0 when left out). */
export function toPlaces(value, places) {
  figure(value);
  return value.toFixed(optionalCount(places));
}

/** `digits` significant digits; the plain form when `digits` is left out. */
export function toSignificant(value, digits) {
  figure(value);
  return value.toPrecision(optionalCount(digits));
}

/** The scientific form with `decimals` decimals; as many as the figure needs when left out. */
export function toScientific(value, decimals) {
  figure(value);
  return value.toExponential(optionalCount(decimals));
}
