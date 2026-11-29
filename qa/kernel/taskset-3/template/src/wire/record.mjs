// Fixed-layout records of the customs terminal: a list of fields, one after the other.
//
// A field is  { name, type: 'text',  width, encoding = 'latin1', pad = ' ' }   text, padded on the right
//             { name, type: 'bytes', width }                                    bytes, zero-padded on the right
//             { name, type: <a number kind with a fixed width, see numbers.mjs> }
import { ValidationError } from '../util/errors.mjs';
import { plain, requireSize, view } from './bytes.mjs';
import { methodOf, numberSize } from './numbers.mjs';

function fieldSize(field) {
  if (field === null || typeof field !== 'object' || typeof field.name !== 'string' || field.name === '') throw new ValidationError('BAD_LAYOUT', 'A field needs a name');
  if (field.type === 'text' || field.type === 'bytes') return requireSize(field.width, 'BAD_LAYOUT');
  let size = 0;
  try { size = numberSize(field.type); } catch { size = 0; }
  if (size === 0) throw new ValidationError('BAD_LAYOUT', `Field ${field.name} has no usable type`);
  return size;
}

/** The size of a record in bytes. Throws ValidationError BAD_LAYOUT. */
export function recordSize(layout) {
  if (!Array.isArray(layout)) throw new ValidationError('BAD_LAYOUT', 'A layout is a list of fields');
  return layout.reduce((total, field) => total + fieldSize(field), 0);
}

/**
 * The bytes of a record. Text that is too long for its field is cut off before the first character
 * that does not fit as a whole; bytes that are too long are ValidationError FIELD_TOO_LONG.
 * Throws ValidationError BAD_LAYOUT / MISSING_FIELD / BAD_FIELD / FIELD_TOO_LONG, and what Buffer
 * throws for a number that does not fit its kind, an encoding or a pad.
 */
export function packRecord(layout, values) {
  const record = Buffer.alloc(recordSize(layout));
  if (values === null || typeof values !== 'object') throw new ValidationError('MISSING_FIELD', 'No values');
  let at = 0;
  for (const field of layout) {
    const size = fieldSize(field);
    if (!Object.hasOwn(values, field.name)) throw new ValidationError('MISSING_FIELD', `No value for ${field.name}`);
    const value = values[field.name];
    if (field.type === 'text') {
      const { encoding = 'latin1', pad = ' ' } = field;
      if (typeof value !== 'string') throw new ValidationError('BAD_FIELD', `${field.name} must be text`);
      record.fill(pad, at, at + size, encoding);
      record.write(value, at, size, encoding);
    } else if (field.type === 'bytes') {
      const bytes = view(value, 'BAD_FIELD');
      if (bytes.length > size) throw new ValidationError('FIELD_TOO_LONG', `${field.name} takes ${size} bytes`);
      bytes.copy(record, at);
    } else {
      record[`write${methodOf(field.type)}`](value, at);
    }
    at += size;
  }
  return plain(record);
}

/**
 * The values of a record, by field name. Text loses the pad characters at its end; bytes come as they are.
 * Throws ValidationError BAD_LAYOUT / BAD_BYTES / BAD_RECORD_SIZE, and what Buffer throws for an encoding.
 */
export function unpackRecord(layout, bytes) {
  const size = recordSize(layout);
  const record = view(bytes);
  if (record.length !== size) throw new ValidationError('BAD_RECORD_SIZE', `A record has ${size} bytes`);
  const values = {};
  let at = 0;
  for (const field of layout) {
    const width = fieldSize(field);
    if (field.type === 'text') {
      const { encoding = 'latin1', pad = ' ' } = field;
      let text = record.toString(encoding, at, at + width);
      if (typeof pad === 'string' && pad !== '') while (text.endsWith(pad)) text = text.slice(0, -pad.length);
      values[field.name] = text;
    } else if (field.type === 'bytes') {
      values[field.name] = plain(record.subarray(at, at + width));
    } else {
      values[field.name] = record[`read${methodOf(field.type)}`](at);
    }
    at += width;
  }
  return values;
}
