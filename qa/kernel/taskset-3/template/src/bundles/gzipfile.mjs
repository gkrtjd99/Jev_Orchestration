// gzip files: what the port authority's archive and most carriers exchange. A file is one or more
// members, each a header, a compressed payload and a trailer with the CRC-32 and the size of the
// payload. Files that were appended to have several members and unpack to the payloads joined.
import { crc32, deflateRawSync, gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';
import { ValidationError } from '../util/errors.mjs';
import { byteLength, hex32, u32le, view } from './bytes.mjs';
import { buildGzipHeader, parseGzipHeader } from './gzipheader.mjs';
import { gzipExtraFlags, packOptions, unpackOptions } from './options.mjs';

/**
 * Writes a payload (text or bytes) as a gzip file with one member.
 * Options: { name, comment, mtime, extra, headerCrc, text } for the header (see gzipheader.mjs)
 * and { level, strategy } for the compressor (see options.mjs).
 */
export function writeGzip(data, options = {}) {
  const { level, strategy, ...fields } = options ?? {};
  const packing = packOptions({ level, strategy });
  const header = buildGzipHeader(fields, gzipExtraFlags(packing));
  const body = deflateRawSync(data, packing);
  return Buffer.concat([header, body, u32le(crc32(data)), u32le(byteLength(data))]);
}

/**
 * The plainest gzip file of a payload, as the platform writes it, with the given modification
 * time and the operating system set to "unknown" so that files do not differ between hosts.
 * Options: { level, mtime }.
 */
export function quickGzip(data, options = {}) {
  const { level, mtime = 0 } = options ?? {};
  if (!Number.isInteger(mtime) || mtime < 0 || mtime > 0xffffffff) throw new ValidationError('BAD_GZIP_FIELD', 'mtime must be seconds since 1970 as an unsigned 32-bit number');
  const file = gzipSync(data, packOptions({ level }));
  file.writeUInt32LE(mtime, 4);
  file[9] = 255;
  return file;
}

/**
 * Unpacks a gzip file: the payloads of all its members, joined. Zero bytes after a member end the
 * file (tapes and some transfer tools pad with them). Option: { limit }. A file that is damaged,
 * cut short or too large fails with the error of the compression library, unchanged.
 */
export function readGzip(bytes, options) {
  const { maxOutputLength } = unpackOptions(options);
  return gunzipSync(bytes, maxOutputLength === undefined ? {} : { maxOutputLength });
}

/**
 * The members of a gzip file, one record each:
 *   { offset, length, name, comment, mtime, text, extra, headerCrc, size, crc32, intact }
 * `offset` and `length` locate the member in the file, `size` and `crc32` describe its unpacked
 * payload, `intact` says whether they are what the member's trailer announces, `headerCrc` is null
 * when the header carries no checksum and otherwise whether it is right.
 * Throws ValidationError BAD_GZIP for a header or trailer that cannot be read; a payload that
 * cannot be unpacked fails with the error of the compression library.
 */
export function gzipMembers(bytes) {
  const file = view(bytes, 'BAD_GZIP');
  const members = [];
  let offset = 0;
  while (offset < file.length && file[offset] !== 0) {
    const header = parseGzipHeader(file, offset);
    const start = offset + header.length;
    const { buffer, engine } = inflateRawSync(file.subarray(start), { info: true });
    const end = start + engine.bytesWritten;
    if (end + 8 > file.length) throw new ValidationError('BAD_GZIP', 'the member trailer is cut short');
    const sum = crc32(buffer);
    members.push(Object.freeze({
      offset,
      length: end + 8 - offset,
      name: header.name,
      comment: header.comment,
      mtime: header.mtime,
      text: header.text,
      extra: header.extra,
      headerCrc: header.headerCrc,
      size: buffer.length,
      crc32: hex32(sum),
      intact: file.readUInt32LE(end) === sum && file.readUInt32LE(end + 4) === buffer.length,
    }));
    offset = end + 8;
  }
  return members;
}
