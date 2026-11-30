// Short forms of figures for labels and dashboard tiles, where there is room for a dozen characters.
import { figure, optionalCount } from './guard.mjs';

/**
 * A figure in at most six significant digits without trailing zeros; very large and very small
 * figures in the scientific form with three decimals.
 */
export function compactFigure(value) {
  figure(value);
  if (!Number.isFinite(value)) return String(value);
  const size = Math.abs(value);
  if (size !== 0 && (size >= 1e9 || size < 1e-3)) return value.toExponential(3);
  return String(Number(value.toPrecision(6)));
}

/**
 * The engineering form: `digits` significant digits (three when left out) and a power of ten that
 * is a multiple of three, as the weighbridge displays show it: 12500 -> '12.5e+3'.
 */
export function engineeringFigure(value, digits = 3) {
  figure(value);
  optionalCount(digits);
  if (!Number.isFinite(value)) return String(value);
  const [mantissa, exponentText] = value.toExponential(digits - 1).split('e');
  const exponent = parseInt(exponentText, 10);
  const shift = ((exponent % 3) + 3) % 3;
  const sign = mantissa.startsWith('-') ? '-' : '';
  const [head, tail = ''] = (sign ? mantissa.slice(1) : mantissa).split('.');
  const padded = tail.padEnd(shift, '0');
  const rest = padded.slice(shift);
  const power = exponent - shift;
  return `${sign}${head}${padded.slice(0, shift)}${rest ? `.${rest}` : ''}e${power < 0 ? '-' : '+'}${Math.abs(power)}`;
}
