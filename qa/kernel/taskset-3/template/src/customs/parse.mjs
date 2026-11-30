// Reads the lines of a declaration from the text format of the brokers' entry sheets.
// The format is described in docs/data-formats.md, "Entry sheets".
import { ValidationError } from '../util/errors.mjs';

const FIELDS = 8;

const malformed = (why) => new ValidationError('MALFORMED_ENTRY_LINE', why);

/** A figure as a plain decimal text: thousands separators are dropped. */
const figure = (text) => text.replace(',', '');

function measured(field, what) {
  const parts = field.split(/\s+/);
  if (parts.length !== 2 || parts[0] === '' || parts[1] === '') throw malformed(`${what} must be a figure and a unit: ${field}`);
  return { value: figure(parts[0]), unit: parts[1] };
}

/**
 * One line of an entry sheet as a line of a declaration.
 *
 *   lineNo | hsCode | origin | quantity unit | net weight unit | gross weight unit | invoice value | description
 *
 * @param {string} text
 * @returns {{lineNo: number, hsCode: string, origin: string, quantity: object, netWeight: object,
 *   grossWeight: object, invoiceValue: string, description: string}}
 * @throws {ValidationError} MALFORMED_ENTRY_LINE
 */
export function parseEntryLine(text) {
  if (typeof text !== 'string') throw malformed('an entry line is a text');
  const parts = text.split('|');
  if (parts.length < FIELDS) throw malformed(`expected ${FIELDS} fields, found ${parts.length}`);
  const [lineNo, hsCode, origin, quantity, netWeight, grossWeight, invoiceValue] = parts.slice(0, FIELDS - 1).map((part) => part.trim());
  const description = parts[FIELDS - 1].trim();
  if (!/^\d+$/.test(lineNo)) throw malformed(`the line number must be digits: ${lineNo}`);
  return {
    lineNo: Number(lineNo),
    hsCode,
    origin,
    quantity: measured(quantity, 'quantity'),
    netWeight: measured(netWeight, 'net weight'),
    grossWeight: measured(grossWeight, 'gross weight'),
    invoiceValue: figure(invoiceValue),
    description,
  };
}

/**
 * The lines of an entry sheet. Empty lines and lines that start with "#" are skipped.
 * @param {string} text
 * @returns {Array<object>} the lines in the order of the sheet
 */
export function parseEntrySheet(text) {
  return String(text)
    .split(/\r?\n/)
    .filter((row) => row.trim() !== '' && !row.trimStart().startsWith('#'))
    .map((row) => parseEntryLine(row));
}
