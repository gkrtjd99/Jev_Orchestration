// Imports a shipping manifest. FORMAT.md in this directory is the description partners work from.
import { ValidationError } from '../util/errors.mjs';
import { toText } from './text.mjs';
import { readRecords } from './reader.mjs';
import { COLUMNS, mapHeader } from './header.mjs';
import { FieldError, PARSERS } from './fields.mjs';

const DELIMITERS = [',', ';'];

// The name each column has in an accepted shipment.
const STORED_AS = {
  shipment_id: 'id',
  consignee: 'consignee',
  weight: 'weightGrams',
  pieces: 'pieces',
  declared_value: 'valueCents',
  ready_date: 'readyDate',
  notes: 'notes',
};

/** The text of one column of a record; empty when the header or the record does not have it. */
function cellOf(record, header, name) {
  const position = header.positions.get(name);
  return position === undefined ? '' : record.fields[position]?.text ?? '';
}

/** Reads every column of one record. Returns the stored values and the errors, both by column name. */
function readFields(record, header) {
  const values = {};
  const problems = {};
  for (const column of COLUMNS) {
    try {
      values[column.name] = PARSERS[column.name](cellOf(record, header, column.name));
    } catch (error) {
      if (!(error instanceof FieldError)) throw error;
      problems[column.name] = error.code;
    }
  }
  return { values, problems };
}

function summarise(records, shipments) {
  const total = (key) => shipments.reduce((sum, shipment) => sum + (shipment[key] ?? 0), 0);
  return {
    records,
    imported: shipments.length,
    rejected: records - shipments.length,
    totalWeightGrams: total('weightGrams'),
    totalPieces: total('pieces'),
    totalValueCents: total('valueCents'),
  };
}

/**
 * @param {string | Uint8Array} input the manifest: text, or the bytes of a UTF-8 file
 * @param {{ delimiter?: ',' | ';', knownIds?: Iterable<string> }} [options]
 * @returns {{ shipments: object[], errors: { line: number, field: string | null, code: string }[], summary: object }}
 * @throws {ValidationError} when the file cannot be read at all, see FORMAT.md, section 8
 */
export function importManifest(input, options = {}) {
  const delimiter = options.delimiter ?? ',';
  if (!DELIMITERS.includes(delimiter)) throw new ValidationError('INVALID_DELIMITER', 'The delimiter is "," or ";"');
  const known = new Set(options.knownIds ?? []);

  const [first, ...records] = readRecords(toText(input), delimiter);
  if (first === undefined) throw new ValidationError('EMPTY_MANIFEST', 'The manifest has no header');
  const header = mapHeader(first.fields);

  const shipments = [];
  const errors = [];
  const seen = new Set();
  for (const record of records) {
    const { line } = record;
    if (record.fields.slice(header.width).some((field) => field.text !== '')) {
      errors.push({ line, field: null, code: 'TOO_MANY_FIELDS' });
      continue;
    }
    const { values, problems } = readFields(record, header);
    const key = cellOf(record, header, 'shipment_id').trim().toUpperCase();
    if (key !== '') {
      if (known.has(key)) problems.shipment_id = 'ALREADY_IMPORTED';
      else if (seen.has(key)) problems.shipment_id = 'DUPLICATE_ID';
      seen.add(key);
    }
    const rejected = COLUMNS.filter((column) => problems[column.name] !== undefined);
    if (rejected.length > 0) {
      for (const column of rejected) errors.push({ line, field: column.name, code: problems[column.name] });
      continue;
    }
    const shipment = { line };
    for (const column of COLUMNS) shipment[STORED_AS[column.name]] = values[column.name];
    shipments.push(shipment);
  }
  return { shipments, errors, summary: summarise(records.length, shipments) };
}
