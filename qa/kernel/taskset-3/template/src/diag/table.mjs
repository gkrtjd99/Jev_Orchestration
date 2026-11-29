// Lists of records as a table for the operator screens and for plain-text mail.
import { inspect } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { profile } from './profiles.mjs';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumeric = (value) => typeof value === 'number' || typeof value === 'bigint';

/**
 * A table: a header row with the column names, a row of dashes, then one row per record. A cell is
 * the value on one line ('audit' profile, one level deep, texts cut after 24 characters); a record
 * without the column has an empty cell. Columns are as wide as their widest cell and separated by
 * two spaces; numbers are right-aligned, everything else left-aligned, and rows carry no trailing
 * spaces.
 *
 *   recordTable([{ id: 'P-9', kg: 412.5 }, { id: 'P-10', kg: 80 }], ['id', 'kg'])
 *   -> "id      kg\n------  -----\n'P-9'   412.5\n'P-10'     80"
 *
 * Throws ValidationError BAD_RECORD_LIST when `records` is not a list of records, BAD_COLUMNS when
 * `columns` is not a non-empty list of text.
 */
export function recordTable(records, columns) {
  if (!Array.isArray(records) || !records.every(isRecord)) throw new ValidationError('BAD_RECORD_LIST', 'A list of records is required');
  if (!Array.isArray(columns) || columns.length === 0 || columns.some((column) => typeof column !== 'string')) {
    throw new ValidationError('BAD_COLUMNS', 'A list of column names is required');
  }
  const options = profile('audit', { depth: 1, maxStringLength: 24, maxArrayLength: 4 });
  const cells = records.map((record) => columns.map((column) => {
    if (!Object.hasOwn(record, column)) return { text: '', right: false };
    return { text: inspect(record[column], options), right: isNumeric(record[column]) };
  }));
  const widths = columns.map((column, index) => cells.reduce((width, row) => Math.max(width, row[index].text.length), column.length));
  const line = (texts, rights) => texts.map((text, index) => (rights[index] ? text.padStart(widths[index]) : text.padEnd(widths[index])))
    .join('  ').trimEnd();
  return [
    line(columns, columns.map(() => false)),
    line(widths.map((width) => '-'.repeat(width)), columns.map(() => false)),
    ...cells.map((row) => line(row.map((cell) => cell.text), row.map((cell) => cell.right))),
  ].join('\n');
}
