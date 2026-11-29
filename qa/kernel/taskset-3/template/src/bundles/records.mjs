// Records: one payload in the zlib format (RFC 1950), which is what the carriers' EDI mailboxes
// store and what the customs gateway returns for a declaration. A record is a two-byte header,
// optionally the id of a preset dictionary, the compressed payload and its Adler-32.
import { constants, deflateSync, inflateSync } from 'node:zlib';
import { ValidationError } from '../util/errors.mjs';
import { hex32, view } from './bytes.mjs';
import { packOptions, unpackOptions } from './options.mjs';

const LEVEL_HINTS = Object.freeze(['fastest', 'fast', 'default', 'best']);

/** Packs a payload (text or bytes) into a record. Options: see options.mjs. */
export function packRecord(data, options) {
  return deflateSync(data, packOptions(options));
}

/**
 * Unpacks a record. A record that is damaged, cut short, needs a dictionary the caller did not
 * pass or is larger than `limit` fails with the error of the compression library, unchanged.
 */
export function unpackRecord(bytes, options) {
  return inflateSync(bytes, unpackOptions(options));
}

/**
 * What the header of a record says, without unpacking it:
 *   { method, window, level, dictionary, valid }
 * `level` is the header's hint about how hard the sender compressed, `dictionary` the id of the
 * preset dictionary the record needs (eight hexadecimal digits) or null, `valid` whether the header
 * passes its own check and names a method and window this subsystem can read.
 * Throws ValidationError BAD_RECORD when there is no complete header.
 */
export function recordHeader(bytes) {
  const record = view(bytes, 'BAD_RECORD');
  if (record.length < 2) throw new ValidationError('BAD_RECORD', 'a record starts with two header bytes');
  const [cmf, flags] = record;
  const needsDictionary = (flags & 0x20) !== 0;
  if (needsDictionary && record.length < 6) throw new ValidationError('BAD_RECORD', 'the dictionary id is cut short');
  const method = cmf & 0x0f;
  const window = (cmf >> 4) + 8;
  return Object.freeze({
    method,
    window,
    level: LEVEL_HINTS[flags >> 6],
    dictionary: needsDictionary ? hex32(record.readUInt32BE(2)) : null,
    valid: ((cmf << 8) | flags) % 31 === 0 && method === 8 && window <= 15,
  });
}

/**
 * Splits a mailbox file, which is records written one after the other without any separator.
 * Gives [{ offset, length, data }] with the position and packed length of every record and its
 * unpacked payload. Whatever follows the last complete record has to be a record as well.
 */
export function splitRecords(bytes, options) {
  const file = view(bytes, 'BAD_RECORD');
  const unpacking = unpackOptions(options);
  const records = [];
  let offset = 0;
  while (offset < file.length) {
    const { buffer, engine } = inflateSync(file.subarray(offset), { ...unpacking, info: true });
    records.push(Object.freeze({ offset, length: engine.bytesWritten, data: buffer }));
    offset += engine.bytesWritten;
  }
  return records;
}

/**
 * Unpacks as much of a record as there is. A complete record gives { complete: true, data }.
 * A record whose transfer was cut gives { complete: false, data } with everything that can be
 * unpacked from the bytes that arrived. A damaged record fails as in unpackRecord.
 */
export function salvageRecord(bytes, options) {
  const { dictionary } = unpackOptions(options);
  const unpacking = dictionary === undefined ? {} : { dictionary };
  try {
    return { complete: true, data: inflateSync(bytes, unpacking) };
  } catch (error) {
    if (error?.code !== 'Z_BUF_ERROR') throw error;
  }
  return { complete: false, data: inflateSync(bytes, { ...unpacking, finishFlush: constants.Z_SYNC_FLUSH }) };
}
