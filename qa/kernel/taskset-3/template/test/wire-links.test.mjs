import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCarrierMessage, buildScan, checksum16, decodeFrame, decodeText, describeBytes, encodeFrame, hexDump, packRecord, parseCarrierMessage, parseScan,
  parseScans, recordSize, splitFrames, unpackRecord,
} from '../src/wire/index.mjs';

const bytes = (...list) => Uint8Array.from(list);
const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('frames round trip', () => {
  const frame = { kind: 3, channel: 258, payload: bytes(1, 2, 3) };
  const encoded = encodeFrame(frame);
  assert.deepEqual([...encoded.slice(0, 8)], [0xa5, 3, 1, 2, 0, 0, 0, 3]);
  assert.equal(encoded.length, 13);
  assert.deepEqual(decodeFrame(encoded), frame);
  assert.equal(checksum16([]), 1);
  const damaged = Uint8Array.from(encoded);
  damaged[9] ^= 1;
  assert.equal(code(() => decodeFrame(damaged)), 'ValidationError BAD_CHECKSUM');
  assert.equal(code(() => decodeFrame(encoded.slice(0, 12))), 'ValidationError TRUNCATED_FRAME');
  assert.equal(code(() => encodeFrame({ kind: 300, channel: 1, payload: [] })), 'ValidationError BAD_FRAME');
});

test('splitFrames finds frames in a stream', () => {
  const one = encodeFrame({ kind: 1, channel: 1, payload: bytes(9) });
  const two = encodeFrame({ kind: 2, channel: 1, payload: bytes() });
  const stream = Uint8Array.from([0, 0, ...one, ...two, ...one.slice(0, 5)]);
  const result = splitFrames(stream);
  assert.deepEqual(result.frames.map((frame) => frame.kind), [1, 2]);
  assert.equal(result.skipped, 2);
  assert.deepEqual(result.rest, one.slice(0, 5));
});

test('scanner telegrams', () => {
  const telegram = buildScan({ symbology: 'C', text: 'HL-000417' });
  assert.equal(telegram[0], 2);
  assert.equal(decodeText(telegram.slice(-4), 'latin1'), '68\r\n');
  assert.deepEqual(parseScan(telegram), { symbology: 'C', text: 'HL-000417', checksum: '68', valid: true });
  const result = parseScans(Uint8Array.from([...telegram, ...telegram, 2, 67]));
  assert.equal(result.scans.length, 2);
  assert.deepEqual(result.rest, bytes(2, 67));
  assert.equal(code(() => parseScan(bytes(1, 2, 3))), 'ValidationError NOT_A_SCAN');
  assert.equal(code(() => buildScan({ symbology: '7', text: 'x' })), 'ValidationError BAD_SCAN');
});

test('carrier messages', () => {
  const message = buildCarrierMessage({ headers: { Carrier: 'NORDFRACHT' }, text: 'Sendung 17 für Köln', transfer: 'base64' });
  assert.equal(decodeText(message, 'latin1'), 'Carrier: NORDFRACHT\r\nCharset: utf-8\r\nTransfer: base64\r\n\r\nU2VuZHVuZyAxNyBmw7xyIEvDtmxu');
  assert.deepEqual(parseCarrierMessage(message), { headers: { carrier: 'NORDFRACHT', charset: 'utf-8', transfer: 'base64' }, text: 'Sendung 17 für Köln' });
  const wide = buildCarrierMessage({ text: 'Kai', charset: 'utf-16le' });
  assert.deepEqual([...wide.slice(-8)], [0xff, 0xfe, 75, 0, 97, 0, 105, 0]);
  assert.equal(parseCarrierMessage(wide).text, 'Kai');
  assert.equal(code(() => parseCarrierMessage(bytes(65, 66))), 'ValidationError NO_BODY');
  assert.equal(code(() => buildCarrierMessage({ text: 'x', transfer: 'zip' })), 'ValidationError BAD_TRANSFER');
});

test('fixed-layout records', () => {
  const layout = [{ name: 'id', type: 'u32be' }, { name: 'code', type: 'text', width: 6 }, { name: 'seal', type: 'bytes', width: 2 }, { name: 'weight', type: 'f32le' }];
  assert.equal(recordSize(layout), 16);
  const record = packRecord(layout, { id: 7, code: 'AB', seal: [9], weight: 1.5 });
  assert.deepEqual([...record], [0, 0, 0, 7, 65, 66, 32, 32, 32, 32, 9, 0, 0, 0, 0xc0, 0x3f]);
  assert.deepEqual(unpackRecord(layout, record), { id: 7, code: 'AB', seal: bytes(9, 0), weight: 1.5 });
  assert.equal(code(() => packRecord(layout, { id: 7 })), 'ValidationError MISSING_FIELD');
  assert.equal(code(() => unpackRecord(layout, bytes(1))), 'ValidationError BAD_RECORD_SIZE');
  assert.equal(code(() => recordSize([{ name: 'x', type: 'text' }])), 'ValidationError BAD_LAYOUT');
});

test('dumps for the log', () => {
  assert.deepEqual(hexDump(bytes(72, 65, 82, 66, 79, 82, 0, 255, 55), { width: 8 }), [
    '00000000  48 41 52 42 4f 52 00 ff  |HARBOR..|',
    '00000008  37                       |7|',
  ]);
  assert.deepEqual(describeBytes(bytes(75, 195, 182)), { length: 3, hex: '4bc3b6', base64: 'S8O2', ascii: 'KC6', text: 'Kö' });
  assert.equal(describeBytes(bytes(75, 195)).text, null);
});
