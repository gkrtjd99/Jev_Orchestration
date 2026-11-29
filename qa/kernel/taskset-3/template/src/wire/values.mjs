// Byte values at the edge of the subsystem: normalising what callers give, and the JSON form in
// which byte values travel through the job queue.
import { ValidationError } from '../util/errors.mjs';
import { copyOf, plain, view } from './bytes.mjs';

/** A plain Uint8Array copy of a Uint8Array or a list of byte values. Throws ValidationError BAD_BYTES. */
export function toBytes(input) {
  return plain(copyOf(input));
}

/** The JSON form of a byte value: { type: 'Buffer', data: [byte, ...] }. Throws ValidationError BAD_BYTES. */
export function bytesToJson(bytes) {
  return view(bytes).toJSON();
}

/**
 * The byte value of a JSON form. The numbers in `data` are taken as Buffer takes them (wrapped to
 * 0 .. 255), because old queue entries hold signed bytes.
 * Throws ValidationError BAD_JSON when the record is not such a form.
 */
export function bytesFromJson(record) {
  if (record === null || typeof record !== 'object' || record.type !== 'Buffer' || !Array.isArray(record.data)) {
    throw new ValidationError('BAD_JSON', 'Not the JSON form of a byte value');
  }
  return plain(Buffer.from(record.data));
}
