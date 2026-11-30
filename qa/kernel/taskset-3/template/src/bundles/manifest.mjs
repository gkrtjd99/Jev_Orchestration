// Manifests as text: one line per consignment, sent to carriers as a gzip file.
import { ValidationError } from '../util/errors.mjs';
import { hex32 } from './bytes.mjs';
import { crc32Of } from './checksums.mjs';
import { readGzip, writeGzip } from './gzipfile.mjs';

const textOf = (lines) => {
  if (!Array.isArray(lines) || lines.some((line) => typeof line !== 'string' || line.includes('\n'))) {
    throw new ValidationError('BAD_MANIFEST', 'a manifest is an array of single-line texts');
  }
  return lines.map((line) => `${line}\n`).join('');
};

/**
 * Packs manifest lines into a gzip file with a named, checksummed header.
 * Options: { name = 'manifest.txt', mtime, comment, level }. Throws ValidationError BAD_MANIFEST.
 */
export function packManifest(lines, options = {}) {
  const { name = 'manifest.txt', mtime, comment, level } = options ?? {};
  return writeGzip(textOf(lines), { name, mtime, comment, level, headerCrc: true, text: true });
}

/** The lines of a packed manifest. Option: { limit }. */
export function unpackManifest(bytes, options) {
  const lines = readGzip(bytes, options).toString('utf8').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** The digest carriers quote when they acknowledge a manifest: the CRC-32 of its text, eight hexadecimal digits. */
export function manifestDigest(lines) {
  return hex32(crc32Of(textOf(lines)));
}
