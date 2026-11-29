// Checksums as the partners' formats define them: CRC-32 (gzip members, containers, the customs
// gateway's receipts) and Adler-32 (records, dictionary ids).
import { crc32, deflateSync, gzipSync } from 'node:zlib';
import { ValidationError } from '../util/errors.mjs';
import { hex32 } from './bytes.mjs';

/**
 * CRC-32 of text (as UTF-8) or of the bytes of a Buffer, typed array or DataView, as an unsigned
 * number. `seed` is the CRC of what came before, so a payload can be summed piece by piece:
 * crc32Of('lo', crc32Of('hel')) is crc32Of('hello').
 */
export function crc32Of(data, seed = 0) {
  return crc32(data, seed);
}

/** CRC-32 of the pieces of a payload, taken in order. Throws ValidationError BAD_PARTS when `parts` is not an array. */
export function crc32OfParts(parts, seed = 0) {
  if (!Array.isArray(parts)) throw new ValidationError('BAD_PARTS', 'parts must be an array');
  let sum = crc32('', seed);
  for (const part of parts) sum = crc32(part, sum);
  return sum;
}

/**
 * Adler-32 of a payload as an unsigned number. The platform has no function for it, but every
 * record ends with the Adler-32 of its content, so the sum is read off a record that stores the
 * payload uncompressed.
 */
export function adler32Of(data) {
  const record = deflateSync(data, { level: 0 });
  return record.readUInt32BE(record.length - 4);
}

/**
 * The line the customs gateway prints on a receipt: both sums and the size of the payload,
 * `crc32:0a1b2c3d adler32:0a1b2c3d bytes:1234`. The CRC and the size are those a gzip member of
 * the payload would end with.
 */
export function checksumLine(data) {
  const member = gzipSync(data, { level: 0 });
  const crc = member.readUInt32LE(member.length - 8);
  const size = member.readUInt32LE(member.length - 4);
  return `crc32:${hex32(crc)} adler32:${hex32(adler32Of(data))} bytes:${size}`;
}

const EXPECTED = /^(crc32|adler32):([0-9a-f]{8})$/;

/**
 * Whether a payload has the sum a partner announced, written `crc32:0a1b2c3d` or
 * `adler32:0a1b2c3d`. Throws ValidationError BAD_CHECKSUM for anything else.
 */
export function verifyChecksum(data, expected) {
  const match = typeof expected === 'string' ? EXPECTED.exec(expected) : null;
  if (match === null) throw new ValidationError('BAD_CHECKSUM', 'expected "crc32:" or "adler32:" and eight hexadecimal digits');
  const actual = match[1] === 'crc32' ? crc32Of(data) : adler32Of(data);
  return hex32(actual) === match[2];
}
