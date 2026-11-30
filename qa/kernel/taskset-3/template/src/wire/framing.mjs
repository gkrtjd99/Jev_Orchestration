// Frames of the dock controller link.
//
//   byte 0      0xA5
//   byte 1      kind
//   bytes 2-3   channel, big-endian
//   bytes 4-7   length of the payload, big-endian
//   ...         payload
//   last two    checksum over everything before it, big-endian
import { ValidationError } from '../util/errors.mjs';
import { plain, view } from './bytes.mjs';

const MAGIC = 0xa5;
const HEADER_SIZE = 8;
const TRAILER_SIZE = 2;

const isWhole = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

/** The 16-bit checksum of the link (two running sums modulo 251, the second in the high byte). Throws ValidationError BAD_BYTES. */
export function checksum16(bytes) {
  let low = 1;
  let high = 0;
  for (const byte of view(bytes)) {
    low = (low + byte) % 251;
    high = (high + low) % 251;
  }
  return (high << 8) | low;
}

/**
 * The bytes of a frame { kind, channel, payload }.
 * Throws ValidationError BAD_FRAME when kind is not 0 .. 255, channel not 0 .. 65535 or payload not a byte value.
 */
export function encodeFrame(frame) {
  if (frame === null || typeof frame !== 'object' || !isWhole(frame.kind, 0xff) || !isWhole(frame.channel, 0xffff)) throw new ValidationError('BAD_FRAME', 'A frame needs kind and channel');
  const payload = view(frame.payload, 'BAD_FRAME');
  const header = Buffer.alloc(HEADER_SIZE);
  header.writeUInt8(MAGIC, 0);
  header.writeUInt8(frame.kind, 1);
  header.writeUInt16BE(frame.channel, 2);
  header.writeUInt32BE(payload.length, 4);
  const body = Buffer.concat([header, payload]);
  const trailer = Buffer.alloc(TRAILER_SIZE);
  trailer.writeUInt16BE(checksum16(body), 0);
  return plain(Buffer.concat([body, trailer]));
}

/**
 * The frame in `bytes`, which must hold exactly one: { kind, channel, payload }.
 * Throws ValidationError BAD_BYTES / TRUNCATED_FRAME / BAD_MAGIC / TRAILING_BYTES / BAD_CHECKSUM, checked in this order.
 */
export function decodeFrame(bytes) {
  const buffer = view(bytes);
  if (buffer.length < HEADER_SIZE + TRAILER_SIZE) throw new ValidationError('TRUNCATED_FRAME', 'Shorter than an empty frame');
  if (buffer.readUInt8(0) !== MAGIC) throw new ValidationError('BAD_MAGIC', 'A frame starts with 0xA5');
  const end = HEADER_SIZE + buffer.readUInt32BE(4);
  if (buffer.length < end + TRAILER_SIZE) throw new ValidationError('TRUNCATED_FRAME', 'The payload is not complete');
  if (buffer.length > end + TRAILER_SIZE) throw new ValidationError('TRAILING_BYTES', 'Bytes after the frame');
  if (buffer.readUInt16BE(end) !== checksum16(buffer.subarray(0, end))) throw new ValidationError('BAD_CHECKSUM', 'The checksum does not match');
  return { kind: buffer.readUInt8(1), channel: buffer.readUInt16BE(2), payload: plain(buffer.subarray(HEADER_SIZE, end)) };
}

/**
 * The complete frames at the start of a stream, and what is left: { frames, skipped, rest }.
 * Bytes before a frame start are skipped and counted. A frame whose checksum does not match is
 * skipped as one byte, and the search goes on behind its first byte. `rest` begins with the first
 * frame start whose frame is not complete yet (it is empty when there is none).
 * Throws ValidationError BAD_BYTES.
 */
export function splitFrames(bytes) {
  const buffer = view(bytes);
  const frames = [];
  let skipped = 0;
  let at = 0;
  for (;;) {
    const start = buffer.indexOf(MAGIC, at);
    if (start === -1) { skipped += buffer.length - at; at = buffer.length; break; }
    skipped += start - at;
    at = start;
    if (buffer.length - at < HEADER_SIZE + TRAILER_SIZE) break;
    const end = at + HEADER_SIZE + buffer.readUInt32BE(at + 4);
    if (buffer.length < end + TRAILER_SIZE) break;
    if (buffer.readUInt16BE(end) === checksum16(buffer.subarray(at, end))) {
      frames.push({ kind: buffer.readUInt8(at + 1), channel: buffer.readUInt16BE(at + 2), payload: plain(buffer.subarray(at + HEADER_SIZE, end)) });
      at = end + TRAILER_SIZE;
    } else {
      skipped += 1;
      at += 1;
    }
  }
  return { frames, skipped, rest: plain(buffer.subarray(at)) };
}
