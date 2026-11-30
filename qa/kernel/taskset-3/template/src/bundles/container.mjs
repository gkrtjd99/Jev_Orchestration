// Containers: several documents of one consignment in a single file, the "HLB1" format the depot
// agreed on with its forwarding partners.
//
//   "HLB1"                       4 bytes
//   number of entries            16 bits
//   for every entry:
//     method                     8 bits   0 = stored as it is, 8 = bare deflate stream
//     reserved                   8 bits   0
//     length of the name         16 bits
//     CRC-32 of the document     32 bits
//     size of the document       32 bits
//     size of the payload        32 bits
//     name                       UTF-8
//     payload
//   CRC-32 of everything above   32 bits
//
// All numbers are little-endian. A document is deflated only when that makes it smaller.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { ConflictError, NotFoundError, ValidationError } from '../util/errors.mjs';
import { hex32, u32le, view } from './bytes.mjs';
import { packOptions } from './options.mjs';

const MAGIC = Buffer.from('HLB1', 'latin1');
const STORED = 0, DEFLATED = 8;
const METHOD_NAMES = Object.freeze({ [STORED]: 'stored', [DEFLATED]: 'deflated' });

const documentBytes = (data) => {
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (data instanceof Uint8Array) return view(data, 'BAD_ENTRY');
  throw new ValidationError('BAD_ENTRY', 'a document is text or bytes');
};

/**
 * Builds a container from [{ name, data }]. Options: the packing options { level, strategy, window }.
 * Throws ValidationError BAD_ENTRY for a malformed entry and ConflictError DUPLICATE_ENTRY when
 * two entries have the same name.
 */
export function buildContainer(entries, options) {
  const packing = packOptions(options);
  delete packing.dictionary; // documents are unpacked by partners that have no dictionaries
  if (!Array.isArray(entries) || entries.length > 0xffff) throw new ValidationError('BAD_ENTRY', 'entries must be an array of at most 65535 documents');
  const count = Buffer.alloc(2);
  count.writeUInt16LE(entries.length, 0);
  const parts = [MAGIC, count];
  const seen = new Set();
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || typeof entry.name !== 'string') throw new ValidationError('BAD_ENTRY', 'an entry is { name, data }');
    const name = Buffer.from(entry.name, 'utf8');
    if (name.length === 0 || name.length > 0xffff) throw new ValidationError('BAD_ENTRY', 'a name has 1 to 65535 bytes');
    if (seen.has(entry.name)) throw new ConflictError('DUPLICATE_ENTRY', `two entries are named ${entry.name}`);
    seen.add(entry.name);
    const document = documentBytes(entry.data);
    const packed = deflateRawSync(document, packing);
    const deflated = packed.length < document.length;
    const payload = deflated ? packed : document;
    const head = Buffer.alloc(4);
    head[0] = deflated ? DEFLATED : STORED;
    head.writeUInt16LE(name.length, 2);
    parts.push(head, u32le(crc32(document)), u32le(document.length), u32le(payload.length), name, payload);
  }
  let sum = 0;
  for (const part of parts) sum = crc32(part, sum);
  parts.push(u32le(sum));
  return Buffer.concat(parts);
}

// The entries of a container with their payloads, not yet unpacked.
function parseContainer(bytes) {
  const file = view(bytes, 'NOT_A_CONTAINER');
  if (file.length < 4 || !file.subarray(0, 4).equals(MAGIC)) throw new ValidationError('NOT_A_CONTAINER', 'the file does not start with HLB1');
  const need = (end) => { if (end > file.length - 4) throw new ValidationError('CONTAINER_CUT', 'the container is cut short'); };
  need(6);
  const count = file.readUInt16LE(4);
  const entries = [];
  let at = 6;
  for (let index = 0; index < count; index += 1) {
    need(at + 16);
    const method = file[at];
    if (!Object.hasOwn(METHOD_NAMES, method) || file[at + 1] !== 0) throw new ValidationError('BAD_METHOD', `entry ${index} uses an unknown method`);
    const nameLength = file.readUInt16LE(at + 2);
    const sum = file.readUInt32LE(at + 4);
    const size = file.readUInt32LE(at + 8);
    const packedSize = file.readUInt32LE(at + 12);
    need(at + 16 + nameLength + packedSize);
    const name = file.toString('utf8', at + 16, at + 16 + nameLength);
    const payload = file.subarray(at + 16 + nameLength, at + 16 + nameLength + packedSize);
    entries.push({ name, method, sum, size, packedSize, payload });
    at += 16 + nameLength + packedSize;
  }
  if (at !== file.length - 4) throw new ValidationError('CONTAINER_CUT', 'the container does not end after its last entry');
  if (crc32(file.subarray(0, at)) !== file.readUInt32LE(at)) throw new ValidationError('CONTAINER_DAMAGED', 'the checksum of the container is wrong');
  return entries;
}

// The document of one parsed entry, verified against the entry's size and checksum.
function extract(entry) {
  const data = entry.method === DEFLATED ? inflateRawSync(entry.payload) : Buffer.from(entry.payload);
  if (data.length !== entry.size) throw new ValidationError('SIZE_MISMATCH', `${entry.name} has ${data.length} bytes, the container says ${entry.size}`);
  if (crc32(data) !== entry.sum) throw new ValidationError('CRC_MISMATCH', `${entry.name} does not have the checksum the container says`);
  return data;
}

/**
 * The table of contents: [{ name, method, size, packedSize, crc32 }], method 'stored' or 'deflated'.
 * Throws ValidationError NOT_A_CONTAINER, CONTAINER_CUT, BAD_METHOD, CONTAINER_DAMAGED.
 */
export function listContainer(bytes) {
  return parseContainer(bytes).map(({ name, method, size, packedSize, sum }) => Object.freeze({
    name, method: METHOD_NAMES[method], size, packedSize, crc32: hex32(sum),
  }));
}

/**
 * One document of a container. Throws what listContainer throws, NotFoundError NO_SUCH_ENTRY,
 * ValidationError SIZE_MISMATCH or CRC_MISMATCH when the document is not what its entry says, and
 * the error of the compression library when the payload cannot be unpacked.
 */
export function readEntry(bytes, name) {
  const entry = parseContainer(bytes).find((candidate) => candidate.name === name);
  if (entry === undefined) throw new NotFoundError('NO_SUCH_ENTRY', `the container has no entry ${String(name)}`);
  return extract(entry);
}

/** Every document of a container: [{ name, data }]. Errors as in readEntry. */
export function readContainer(bytes) {
  return parseContainer(bytes).map((entry) => ({ name: entry.name, data: extract(entry) }));
}

/**
 * Checks every document without giving up at the first bad one: [{ name, status }] where status
 * is 'ok' or the code of the error readEntry would throw for that document.
 */
export function verifyContainer(bytes) {
  return parseContainer(bytes).map((entry) => {
    try {
      extract(entry);
      return { name: entry.name, status: 'ok' };
    } catch (error) {
      return { name: entry.name, status: String(error?.code) };
    }
  });
}

/** The same documents in a new container built with other packing options. */
export function repackContainer(bytes, options) {
  return buildContainer(readContainer(bytes), options);
}
