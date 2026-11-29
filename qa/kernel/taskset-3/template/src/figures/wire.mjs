// The field line exchanged with label printers and hand scanners: 'pieces=12;gross=1250.5;hold=Y'.
import { ValidationError } from '../util/errors.mjs';
import { text } from './guard.mjs';

const FIELD_NAME = /^[a-z][A-Za-z0-9]*$/;
const TALLY_TEXT = /^-?\d+n$/;

function encodeValue(value) {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'boolean') return value ? 'Y' : 'N';
  if (typeof value === 'string' && !/[;=]/.test(value)) return value;
  throw new ValidationError('BAD_FIELD', 'A field holds a figure, a tally, a flag or plain text');
}

/** A record of figures, tallies (BigInt), flags and plain text as a field line. */
export function encodeFields(record) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) throw new TypeError('A record is required');
  return Object.entries(record).map(([name, value]) => {
    if (!FIELD_NAME.test(name)) throw new ValidationError('BAD_FIELD', 'Bad field name');
    return `${name}=${encodeValue(value)}`;
  }).join(';');
}

function decodeValue(raw) {
  if (raw === 'Y') return true;
  if (raw === 'N') return false;
  if (TALLY_TEXT.test(raw)) return BigInt(raw.slice(0, -1));
  if (raw.trim() !== '' && !Number.isNaN(Number(raw))) return Number(raw);
  return raw;
}

/** A field line as a list of [name, value] pairs, figures and tallies read back as such. */
export function decodeFields(line) {
  if (text(line) === '') return [];
  return line.split(';').map((field) => {
    const at = field.indexOf('=');
    if (at < 0 || !FIELD_NAME.test(field.slice(0, at))) throw new ValidationError('BAD_FIELD', 'Bad field');
    return [field.slice(0, at), decodeValue(field.slice(at + 1))];
  });
}
