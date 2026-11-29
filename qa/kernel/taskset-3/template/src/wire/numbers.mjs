// Binary number fields.
//
// A kind names width, sign and byte order: u8 i8 u16le u16be i16le i16be u32le u32be i32le i32be,
// the 64-bit kinds u64le u64be i64le i64be (their values are bigint), the floating-point kinds
// f32le f32be f64le f64be, and uintle uintbe intle intbe for whole numbers of 1 to 6 bytes, whose
// width is given with each call.
import { ValidationError } from '../util/errors.mjs';
import { copyOf, plain, view } from './bytes.mjs';

const KINDS = Object.freeze({
  u8: ['UInt8', 1], i8: ['Int8', 1],
  u16le: ['UInt16LE', 2], u16be: ['UInt16BE', 2], i16le: ['Int16LE', 2], i16be: ['Int16BE', 2],
  u32le: ['UInt32LE', 4], u32be: ['UInt32BE', 4], i32le: ['Int32LE', 4], i32be: ['Int32BE', 4],
  u64le: ['BigUInt64LE', 8], u64be: ['BigUInt64BE', 8], i64le: ['BigInt64LE', 8], i64be: ['BigInt64BE', 8],
  f32le: ['FloatLE', 4], f32be: ['FloatBE', 4], f64le: ['DoubleLE', 8], f64be: ['DoubleBE', 8],
  uintle: ['UIntLE', 0], uintbe: ['UIntBE', 0], intle: ['IntLE', 0], intbe: ['IntBE', 0],
});

/** The names of the number kinds. */
export const NUMBER_KINDS = Object.freeze(Object.keys(KINDS));

function kindOf(kind) {
  if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind)) throw new ValidationError('BAD_KIND', 'Not a number kind');
  return KINDS[kind];
}

/** Internal: the name Buffer's read and write methods carry for a kind, without "read" or "write". Throws ValidationError BAD_KIND. */
export function methodOf(kind) {
  return kindOf(kind)[0];
}

/** The width of a kind in bytes; 0 for the kinds whose width is given with each call. Throws ValidationError BAD_KIND. */
export function numberSize(kind) {
  return kindOf(kind)[1];
}

/**
 * The number of `kind` at `offset` (0 when left out, except for the kinds with a width of their own,
 * which need both offset and byteLength). Offsets Buffer rejects are rejected with its error.
 * Throws ValidationError BAD_BYTES / BAD_KIND.
 */
export function readNumber(bytes, kind, offset, byteLength) {
  const [method] = kindOf(kind);
  return view(bytes)[`read${method}`](offset, byteLength);
}

/**
 * A copy of `bytes` with `value` written as `kind` at `offset`: { bytes, end }, `end` being the
 * position after the number. Values and offsets Buffer rejects are rejected with its error.
 * Throws ValidationError BAD_BYTES / BAD_KIND.
 */
export function writeNumber(bytes, kind, value, offset, byteLength) {
  const [method] = kindOf(kind);
  const buffer = copyOf(bytes);
  const end = buffer[`write${method}`](value, offset, byteLength);
  return { bytes: plain(buffer), end };
}

/**
 * A copy of `bytes` with the byte order of every unit of `width` bits (16, 32 or 64) reversed.
 * Throws ValidationError BAD_BYTES / BAD_WIDTH, and Buffer's error when the length is not a multiple of the unit.
 */
export function swapBytes(bytes, width) {
  const buffer = copyOf(bytes);
  if (width === 16) return plain(buffer.swap16());
  if (width === 32) return plain(buffer.swap32());
  if (width === 64) return plain(buffer.swap64());
  throw new ValidationError('BAD_WIDTH', 'The unit must be 16, 32 or 64 bits');
}
