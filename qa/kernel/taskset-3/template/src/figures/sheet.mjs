// Sheets of figures: the comma-separated blocks the weighbridge and the tally clerks send in.
import { ValidationError } from '../util/errors.mjs';
import { figures, optionalCount, text } from './guard.mjs';

/**
 * The rows of a sheet: one row per line, cells separated by commas, every cell a figure. Blank
 * lines are skipped. A cell that is not a figure makes the sheet unreadable.
 */
export function readSheet(source) {
  return text(source).split('\n').filter((line) => line.trim() !== '').map((line) => line.split(',').map((cell) => {
    const value = Number(cell);
    if (Number.isNaN(value)) throw new ValidationError('BAD_CELL', 'A cell is not a figure');
    return value;
  }));
}

/** Rows of figures as a sheet: plain figures, or `places` decimals when given. */
export function writeSheet(rows, places) {
  if (!Array.isArray(rows)) throw new TypeError('A list of rows is required');
  rows.forEach(figures);
  optionalCount(places);
  return rows.map((row) => row.map((value) => (places === undefined ? String(value) : value.toFixed(places))).join(',')).join('\n');
}
