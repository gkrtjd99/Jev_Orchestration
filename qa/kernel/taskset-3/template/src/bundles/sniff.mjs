// What kind of bundle a file is, and opening the two kinds partners send interchangeably.
import { unzipSync } from 'node:zlib';
import { view } from './bytes.mjs';
import { unpackOptions } from './options.mjs';
import { recordHeader } from './records.mjs';

/**
 * 'gzip', 'container', 'record' or 'unknown', judged by the first bytes only.
 * Throws ValidationError BAD_BUNDLE when the input is not bytes.
 */
export function bundleKind(bytes) {
  const file = view(bytes, 'BAD_BUNDLE');
  if (file.length >= 2 && file[0] === 0x1f && file[1] === 0x8b) return 'gzip';
  if (file.length >= 4 && file.latin1Slice(0, 4) === 'HLB1') return 'container';
  if (file.length >= 2 && recordHeader(file).valid) return 'record';
  return 'unknown';
}

/**
 * Unpacks a bundle that is either a gzip file or a record; the mailboxes of some carriers hold
 * both. Options: { dictionary, limit }. Fails with the error of the compression library.
 */
export function openBundle(bytes, options) {
  return unzipSync(bytes, unpackOptions(options));
}
