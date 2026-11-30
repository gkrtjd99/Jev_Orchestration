// The columns of a manifest and how a header row names them. See FORMAT.md, section 3.
import { ValidationError } from '../util/errors.mjs';

/** The columns in their fixed order. Errors of one record are reported in this order. */
export const COLUMNS = [
  { name: 'shipment_id', required: true, aliases: ['id', 'shipment'] },
  { name: 'consignee', required: true, aliases: ['consignee_name', 'receiver'] },
  { name: 'weight', required: true, aliases: ['gross_weight'] },
  { name: 'pieces', required: false, aliases: ['pcs', 'quantity'] },
  { name: 'declared_value', required: false, aliases: ['value'] },
  { name: 'ready_date', required: false, aliases: ['ready', 'pickup_date'] },
  { name: 'notes', required: false, aliases: ['remarks'] },
];

// "Shipment ID", "shipment-id" and "SHIPMENT_ID" all become "shipmentid".
const squash = (name) => name.toLowerCase().replace(/[\s_-]+/g, '');

const BY_NAME = new Map();
for (const column of COLUMNS) {
  for (const name of [column.name, ...column.aliases]) BY_NAME.set(squash(name), column.name);
}

function unreadable(code, message, column) {
  const error = new ValidationError(code, message);
  error.column = column;
  return error;
}

/**
 * Reads the header record.
 * @param {{ text: string }[]} cells the fields of the first record
 * @returns {{ width: number, positions: Map<string, number> }} how many cells the header has, and for every
 *   column that is present the position of its cell
 */
export function mapHeader(cells) {
  const positions = new Map();
  cells.forEach((cell, position) => {
    const column = BY_NAME.get(squash(cell.text));
    if (column === undefined) return;
    if (positions.has(column)) throw unreadable('DUPLICATE_COLUMN', `The header names ${column} twice`, column);
    positions.set(column, position);
  });
  for (const column of COLUMNS) {
    if (column.required && !positions.has(column.name)) {
      throw unreadable('MISSING_COLUMN', `The header has no ${column.name} column`, column.name);
    }
  }
  return { width: cells.length, positions };
}
