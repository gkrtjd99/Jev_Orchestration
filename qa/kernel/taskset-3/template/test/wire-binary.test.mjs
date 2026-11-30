import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_BYTES, NUMBER_KINDS, allocBytes, bytesFromJson, bytesToJson, compareBytes, compareRanges, concatBytes, copyBytes, countBytes, equalBytes, fillBytes,
  includesBytes, indexOfBytes, lastIndexOfBytes, numberSize, padText, readNumber, sliceBytes, sortBytes, splitBytes, startsWithBytes, swapBytes, toBytes,
  writeNumber,
} from '../src/wire/index.mjs';

const bytes = (...list) => Uint8Array.from(list);
const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('numbers are read in both byte orders', () => {
  const field = bytes(1, 2, 3, 4, 5, 6, 7, 8);
  assert.equal(readNumber(field, 'u8', 7), 8);
  assert.equal(readNumber(field, 'u16be'), 0x0102);
  assert.equal(readNumber(field, 'u16le', 2), 0x0403);
  assert.equal(readNumber(field, 'u32be', 4), 0x05060708);
  assert.equal(readNumber(bytes(0xff, 0xfe), 'i16be'), -2);
  assert.equal(readNumber(field, 'u64be'), 0x0102030405060708n);
  assert.equal(readNumber(bytes(0, 0, 0x80, 0x3f), 'f32le'), 1);
  assert.equal(readNumber(field, 'uintbe', 1, 3), 0x020304);
  assert.equal(code(() => readNumber(field, 'u32be', 6)), 'RangeError ERR_OUT_OF_RANGE');
  assert.equal(code(() => readNumber(field, 'u12')), 'ValidationError BAD_KIND');
});

test('numbers are written into a copy', () => {
  const field = new Uint8Array(4);
  assert.deepEqual(writeNumber(field, 'u16be', 0x0102, 1), { bytes: bytes(0, 1, 2, 0), end: 3 });
  assert.deepEqual(writeNumber(field, 'i32le', -2), { bytes: bytes(0xfe, 0xff, 0xff, 0xff), end: 4 });
  assert.deepEqual(field, new Uint8Array(4));
  assert.equal(code(() => writeNumber(field, 'u8', 256)), 'RangeError ERR_OUT_OF_RANGE');
  assert.equal(numberSize('f64le'), 8);
  assert.equal(NUMBER_KINDS.includes('i64be'), true);
});

test('swapBytes reverses units', () => {
  assert.deepEqual(swapBytes(bytes(1, 2, 3, 4), 16), bytes(2, 1, 4, 3));
  assert.deepEqual(swapBytes(bytes(1, 2, 3, 4), 32), bytes(4, 3, 2, 1));
  assert.equal(code(() => swapBytes(bytes(1, 2, 3), 16)), 'RangeError ERR_INVALID_BUFFER_SIZE');
  assert.equal(code(() => swapBytes(bytes(1, 2), 8)), 'ValidationError BAD_WIDTH');
});

test('filling and allocating', () => {
  assert.deepEqual(fillBytes(new Uint8Array(5), 7, 1, 4), bytes(0, 7, 7, 7, 0));
  assert.deepEqual(fillBytes(new Uint8Array(5), 'ab'), bytes(97, 98, 97, 98, 97));
  assert.deepEqual(allocBytes(3, 'x'), bytes(120, 120, 120));
  assert.equal(code(() => allocBytes(MAX_BYTES + 1)), 'ValidationError TOO_LONG');
  assert.deepEqual(padText('B7', 5), bytes(66, 55, 32, 32, 32));
  assert.deepEqual(padText('B7', 5, { pad: '0', align: 'right' }), bytes(48, 48, 48, 66, 55));
  assert.deepEqual(padText('B7-east', 5), bytes(66, 55, 45, 101, 97));
});

test('searching and splitting', () => {
  const stream = bytes(97, 44, 98, 44, 44, 99);
  assert.equal(indexOfBytes(stream, 44), 1);
  assert.equal(indexOfBytes(stream, ',', 2), 3);
  assert.equal(lastIndexOfBytes(stream, ','), 4);
  assert.equal(includesBytes(stream, bytes(44, 44)), true);
  assert.equal(includesBytes(stream, 'z'), false);
  assert.deepEqual(splitBytes(stream, ','), [bytes(97), bytes(98), bytes(), bytes(99)]);
  assert.equal(countBytes(stream, ','), 3);
  assert.equal(code(() => splitBytes(stream, '')), 'ValidationError BAD_SEPARATOR');
});

test('comparing, joining, cutting and copying', () => {
  assert.equal(compareBytes([1, 2], [1, 3]), -1);
  assert.equal(equalBytes(bytes(1, 2), [1, 2]), true);
  assert.equal(compareRanges(bytes(9, 1, 2), bytes(1, 2, 9), 0, 2, 1, 3), 0);
  assert.equal(startsWithBytes(bytes(1, 2, 3), [1, 2]), true);
  assert.deepEqual(sortBytes([[2], [1, 5], [1]]), [bytes(1), bytes(1, 5), bytes(2)]);
  assert.deepEqual(concatBytes([[1], bytes(2, 3)]), bytes(1, 2, 3));
  assert.deepEqual(concatBytes([[1], bytes(2, 3)], 5), bytes(1, 2, 3, 0, 0));
  assert.deepEqual(sliceBytes(bytes(1, 2, 3, 4), 1, -1), bytes(2, 3));
  assert.deepEqual(copyBytes(new Uint8Array(4), bytes(7, 8, 9), 2), { bytes: bytes(0, 0, 7, 8), copied: 2 });
  assert.equal(code(() => concatBytes('ab')), 'ValidationError BAD_LIST');
});

test('byte values and their JSON form', () => {
  assert.deepEqual(toBytes([1, 2, 255]), bytes(1, 2, 255));
  assert.deepEqual(bytesToJson(bytes(1, 2)), { type: 'Buffer', data: [1, 2] });
  assert.deepEqual(bytesFromJson({ type: 'Buffer', data: [1, 2] }), bytes(1, 2));
  assert.equal(code(() => toBytes([1, 256])), 'ValidationError BAD_BYTES');
  assert.equal(code(() => bytesFromJson({ data: [1] })), 'ValidationError BAD_JSON');
});
