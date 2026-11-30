// Columns of figures on printed statements: the same decimals on every line, right-aligned.
import { figures, optionalCount } from './guard.mjs';

/** The figures with `places` decimals (two when left out), padded on the left to the widest one. */
export function alignFigures(values, places = 2) {
  figures(values);
  optionalCount(places);
  const cells = values.map((value) => value.toFixed(places));
  const width = cells.reduce((widest, cell) => Math.max(widest, cell.length), 0);
  return cells.map((cell) => cell.padStart(width));
}

/** The total line under a column: the figures added up in order, with the column's decimals. */
export function totalLine(values, places = 2) {
  figures(values);
  optionalCount(places);
  const total = values.reduce((sum, value) => sum + value, 0);
  return `TOTAL ${total.toFixed(places)}`;
}
