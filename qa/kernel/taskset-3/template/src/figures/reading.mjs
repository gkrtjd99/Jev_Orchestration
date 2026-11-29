// Figures typed in at a desk or scanned from a document.
//
//   readFigure         the whole text has to be one figure        ' 12.50 ' -> 12.5, '12 kg' -> NaN
//   readLeadingFigure  the figure the text starts with            '12.50 kg' -> 12.5
//   readWhole          the whole number the text starts with, in a radix (terminal words, bay numbers)
//   readTally          the whole text as a tally (BigInt)
//
// What counts as a figure is what the platform reads as one; the desks have typed figures that way
// for years (hexadecimal weighbridge readings included), so none of it is narrowed down here.
import { optionalCount, text } from './guard.mjs';

/** The whole text as a figure; NaN when it is not one. */
export function readFigure(source) {
  return Number(text(source));
}

/** The figure at the start of the text; NaN when there is none. */
export function readLeadingFigure(source) {
  return parseFloat(text(source));
}

/** The whole number at the start of the text in the given radix; NaN when there is none. */
export function readWhole(source, radix) {
  text(source);
  return parseInt(source, optionalCount(radix));
}

/** The whole text as a tally. Text that is not a whole number is refused the way the platform refuses it. */
export function readTally(source) {
  return BigInt(text(source));
}
