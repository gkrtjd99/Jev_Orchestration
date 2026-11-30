// Frames: what travels over the carrier link, where every byte counts. A frame is the size of the
// payload as a 32-bit little-endian number followed by the payload as a bare deflate stream
// (RFC 1951), no header and no checksum. Frames follow each other without a separator; where a
// frame ends is known only from its deflate stream.
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { ValidationError } from '../util/errors.mjs';
import { byteLength, u32le, view } from './bytes.mjs';
import { packOptions, unpackOptions } from './options.mjs';

/** Packs a payload (text or bytes) into a frame. Options: see options.mjs. */
export function frameBlob(data, options) {
  const body = deflateRawSync(data, packOptions(options));
  return Buffer.concat([u32le(byteLength(data)), body]);
}

const declaredSize = (frame, offset) => {
  if (frame.length - offset < 4) throw new ValidationError('BAD_FRAME', 'a frame starts with four size bytes');
  return frame.readUInt32LE(offset);
};

/**
 * Unpacks one frame. Throws ValidationError BAD_FRAME when the size is missing and LENGTH_MISMATCH
 * when the payload does not have the announced size; a stream that cannot be unpacked fails with
 * the error of the compression library. Options: { dictionary, limit }.
 */
export function unframeBlob(bytes, options) {
  const frame = view(bytes, 'BAD_FRAME');
  const unpacking = unpackOptions(options);
  const size = declaredSize(frame, 0);
  const data = inflateRawSync(frame.subarray(4), unpacking);
  if (data.length !== size) throw new ValidationError('LENGTH_MISMATCH', `the frame announces ${size} bytes and holds ${data.length}`);
  return data;
}

/** Unpacks frames that follow each other: [{ offset, length, data }]. Errors as in unframeBlob. */
export function unframeAll(bytes, options) {
  const link = view(bytes, 'BAD_FRAME');
  const unpacking = unpackOptions(options);
  const frames = [];
  let offset = 0;
  while (offset < link.length) {
    const size = declaredSize(link, offset);
    const { buffer, engine } = inflateRawSync(link.subarray(offset + 4), { ...unpacking, info: true });
    if (buffer.length !== size) throw new ValidationError('LENGTH_MISMATCH', `the frame at ${offset} announces ${size} bytes and holds ${buffer.length}`);
    const length = 4 + engine.bytesWritten;
    frames.push(Object.freeze({ offset, length, data: buffer }));
    offset += length;
  }
  return frames;
}
