// Internal: the header of a gzip member (RFC 1952), read and written field by field. The platform
// writes only the plainest header, and the port authority's archive wants the file name, a comment
// and a header checksum in every member, so this subsystem writes headers itself.
//
//   +---+---+---+---+---+---+---+---+---+---+
//   |1f |8b | 8 |FLG|     MTIME     |XFL|OS |   then, as FLG says: extra field, name, comment, header CRC
//   +---+---+---+---+---+---+---+---+---+---+
import { crc32 } from 'node:zlib';
import { ValidationError } from '../util/errors.mjs';

const FTEXT = 1, FHCRC = 2, FEXTRA = 4, FNAME = 8, FCOMMENT = 16;
const OS_UNKNOWN = 255;

const bad = (message) => new ValidationError('BAD_GZIP', message);
const badField = (message) => new ValidationError('BAD_GZIP_FIELD', message);

/**
 * Reads the member header that starts at `offset`. Gives
 *   { text, mtime, extraFlags, os, extra, name, comment, headerCrc, length }
 * where `extra` is the raw extra field or null, `name` and `comment` are texts (Latin-1) or null,
 * `headerCrc` is null when the header has no checksum and otherwise whether it is right, and
 * `length` is the size of the header in bytes. Throws ValidationError BAD_GZIP.
 */
export function parseGzipHeader(bytes, offset = 0) {
  const need = (end) => { if (end > bytes.length) throw bad('the member header is cut short'); };
  need(offset + 10);
  if (bytes[offset] !== 0x1f || bytes[offset + 1] !== 0x8b) throw bad('not a gzip member');
  if (bytes[offset + 2] !== 8) throw bad('unknown compression method');
  const flags = bytes[offset + 3];
  if (flags & 0xe0) throw bad('reserved header flags are set');
  let at = offset + 10;
  let extra = null, name = null, comment = null, headerCrc = null;
  if (flags & FEXTRA) {
    need(at + 2);
    const size = bytes.readUInt16LE(at);
    need(at + 2 + size);
    extra = bytes.subarray(at + 2, at + 2 + size);
    at += 2 + size;
  }
  const text = () => {
    const end = bytes.indexOf(0, at);
    if (end === -1) throw bad('the member header is cut short');
    const value = bytes.latin1Slice(at, end);
    at = end + 1;
    return value;
  };
  if (flags & FNAME) name = text();
  if (flags & FCOMMENT) comment = text();
  if (flags & FHCRC) {
    need(at + 2);
    headerCrc = (crc32(bytes.subarray(offset, at)) & 0xffff) === bytes.readUInt16LE(at);
    at += 2;
  }
  return {
    text: (flags & FTEXT) !== 0,
    mtime: bytes.readUInt32LE(offset + 4),
    extraFlags: bytes[offset + 8],
    os: bytes[offset + 9],
    extra,
    name,
    comment,
    headerCrc,
    length: at - offset,
  };
}

const latin1 = (value, what) => {
  if (typeof value !== 'string' || /[^\u0001-ÿ]/.test(value)) throw badField(`${what} must be Latin-1 text without NUL`);
  return Buffer.from(`${value}\0`, 'latin1');
};

/**
 * Writes a member header. Fields: { name, comment, mtime, extra, headerCrc, text } and the value
 * of the extra-flags byte. The operating system is always written as "unknown".
 * Throws ValidationError BAD_GZIP_FIELD.
 */
export function buildGzipHeader({ name, comment, mtime = 0, extra, headerCrc = false, text = false }, extraFlags = 0) {
  if (!Number.isInteger(mtime) || mtime < 0 || mtime > 0xffffffff) throw badField('mtime must be seconds since 1970 as an unsigned 32-bit number');
  if (typeof headerCrc !== 'boolean' || typeof text !== 'boolean') throw badField('headerCrc and text are flags');
  if (extra !== undefined && (!(extra instanceof Uint8Array) || extra.length > 0xffff)) throw badField('the extra field must be at most 65535 bytes');
  const parts = [];
  let flags = (text ? FTEXT : 0) | (headerCrc ? FHCRC : 0);
  if (extra !== undefined) {
    flags |= FEXTRA;
    const size = Buffer.alloc(2);
    size.writeUInt16LE(extra.length, 0);
    parts.push(size, extra);
  }
  if (name !== undefined) { flags |= FNAME; parts.push(latin1(name, 'the name')); }
  if (comment !== undefined) { flags |= FCOMMENT; parts.push(latin1(comment, 'the comment')); }
  const fixed = Buffer.from([0x1f, 0x8b, 8, flags, 0, 0, 0, 0, extraFlags, OS_UNKNOWN]);
  fixed.writeUInt32LE(mtime, 4);
  const header = Buffer.concat([fixed, ...parts]);
  if (!headerCrc) return header;
  const sum = Buffer.alloc(2);
  sum.writeUInt16LE(crc32(header) & 0xffff, 0);
  return Buffer.concat([header, sum]);
}
