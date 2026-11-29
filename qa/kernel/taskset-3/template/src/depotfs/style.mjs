// The two ways a path can be written, and what "fully qualified" means in each.
//
// The back office runs on POSIX hosts; the packing stations and the front office are Windows
// workstations that reach the depot's folders through shares. Paths of both kinds end up in the
// same tables, so every function that is not tied to one kind takes the style as an argument.
import { posix, win32 } from 'node:path';
import { ValidationError } from '../util/errors.mjs';

/** The styles a path can be written in. */
export const STYLES = Object.freeze(['posix', 'windows']);

/**
 * The platform's path functions for a style.
 * Throws ValidationError BAD_STYLE for anything but 'posix' and 'windows'.
 */
export function flavour(style) {
  if (style === 'posix') return posix;
  if (style === 'windows') return win32;
  throw new ValidationError('BAD_STYLE', `Not a path style: ${String(style)}`);
}

/**
 * The characters a style separates with: path segments, and the entries of a search path.
 *
 *   separatorsOf('windows')  -> { separator: '\\', delimiter: ';' }
 */
export function separatorsOf(style) {
  const { sep, delimiter } = flavour(style);
  return { separator: sep, delimiter };
}

/**
 * Whether a path says by itself where it is, on any machine and whatever the current directory:
 * rooted, and on Windows with a drive or a share in front. `\\folder` and `C:folder` are not.
 */
export function isQualified(path, style) {
  const paths = flavour(style);
  if (!paths.isAbsolute(path)) return false;
  return style === 'posix' || paths.parse(path).root.length >= 3;
}

/** Throws ValidationError (BAD_BASE unless another code is given) for a path that is not fully qualified. */
export function requireQualified(path, style, code = 'BAD_BASE') {
  if (!isQualified(path, style)) throw new ValidationError(code, `Not a fully qualified path: ${String(path)}`);
  return path;
}

/** Throws ValidationError with `code` unless `value` is an array. */
export function requireList(value, code) {
  if (!Array.isArray(value)) throw new ValidationError(code, 'A list is required');
  return value;
}
