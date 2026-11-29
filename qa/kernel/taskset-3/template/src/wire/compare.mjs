// Comparing, joining, cutting and copying bytes.
import { ValidationError } from '../util/errors.mjs';
import { MAX_BYTES, copyOf, plain, view } from './bytes.mjs';

const requireList = (list) => {
  if (!Array.isArray(list)) throw new ValidationError('BAD_LIST', 'A list of byte values is expected');
  return list;
};

/** -1, 0 or 1: how `a` sorts against `b`, byte by byte, a shorter one first when it is a prefix. Throws ValidationError BAD_BYTES. */
export function compareBytes(a, b) {
  return Buffer.compare(view(a), view(b));
}

/** True when both hold the same bytes. Throws ValidationError BAD_BYTES. */
export function equalBytes(a, b) {
  return view(a).equals(view(b));
}

/**
 * Compares source[sourceStart .. sourceEnd) with target[targetStart .. targetEnd): -1, 0 or 1.
 * Positions that are left out mean the whole; positions Buffer rejects are rejected with its error.
 */
export function compareRanges(source, target, targetStart, targetEnd, sourceStart, sourceEnd) {
  return view(source).compare(view(target), targetStart, targetEnd, sourceStart, sourceEnd);
}

/** True when `bytes` begins with `prefix`. Throws ValidationError BAD_BYTES. */
export function startsWithBytes(bytes, prefix) {
  const buffer = view(bytes);
  const head = view(prefix);
  return head.length <= buffer.length && buffer.compare(head, 0, head.length, 0, head.length) === 0;
}

/** The byte values of `list` in sorted order (see compareBytes). Throws ValidationError BAD_LIST / BAD_BYTES. */
export function sortBytes(list) {
  return requireList(list).map((item) => view(item)).sort(Buffer.compare).map(plain);
}

/**
 * The byte values of `list` one after the other. With `length` the result has exactly that many
 * bytes: cut off, or filled up with zeros.
 * Throws ValidationError BAD_LIST / BAD_BYTES / TOO_LONG (more than MAX_BYTES), and what Buffer throws for the length.
 */
export function concatBytes(list, length) {
  const buffers = requireList(list).map((item) => view(item));
  if (typeof length === 'number' && length > MAX_BYTES) throw new ValidationError('TOO_LONG', `At most ${MAX_BYTES} bytes`);
  return plain(Buffer.concat(buffers, length));
}

/** bytes[start .. end) as a value of its own; negative positions count from the end. Throws ValidationError BAD_BYTES. */
export function sliceBytes(bytes, start, end) {
  return plain(view(bytes).subarray(start, end));
}

/**
 * A copy of `target` with source[sourceStart .. sourceEnd) written at targetStart: { bytes, copied }.
 * What does not fit is left out. Positions are Buffer's, and so are the errors.
 * Throws ValidationError BAD_BYTES.
 */
export function copyBytes(target, source, targetStart, sourceStart, sourceEnd) {
  const out = copyOf(target);
  const copied = view(source).copy(out, targetStart, sourceStart, sourceEnd);
  return { bytes: plain(out), copied };
}
