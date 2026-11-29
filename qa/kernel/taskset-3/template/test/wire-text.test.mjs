import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  armor, armorBytes, charsetInfo, charsetName, dearmor, dearmorBytes, decodeBytes, decodeChunks, decodeStream, decodeText, encodeText, encodeUtf8,
  encodeUtf8Into, fitText, fromBase64, fromHex, isKnownEncoding, isSevenBit, isWellFormedUtf8, joinStream, parseHex, recodeText, sniffCharset,
  streamEncoding, streamLines, textByteLength, toBase64, toHex, writeText,
} from '../src/wire/index.mjs';

const bytes = (...list) => Uint8Array.from(list);
const code = (fn) => {
  try { fn(); } catch (error) { return `${error.name} ${error.code}`; }
  return 'no error';
};

test('encodeText and decodeText use the named encoding', () => {
  assert.deepEqual(encodeText('Kai 7'), bytes(75, 97, 105, 32, 55));
  assert.deepEqual(encodeText('Grüße'), bytes(71, 114, 195, 188, 195, 159, 101));
  assert.deepEqual(encodeText('Grüße', 'latin1'), bytes(71, 114, 252, 223, 101));
  assert.deepEqual(encodeText('ab', 'utf16le'), bytes(97, 0, 98, 0));
  assert.equal(decodeText(bytes(71, 114, 195, 188, 195, 159, 101)), 'Grüße');
  assert.equal(decodeText([75, 97, 105, 32, 55], 'utf8', 0, 3), 'Kai');
  assert.equal(decodeText(bytes(1, 2, 255), 'hex'), '0102ff');
  assert.equal(code(() => encodeText(7)), 'ValidationError BAD_TEXT');
  assert.equal(code(() => decodeText('Kai')), 'ValidationError BAD_BYTES');
  assert.equal(code(() => encodeText('Kai', 'morse')), 'TypeError ERR_UNKNOWN_ENCODING');
});

test('results are plain values', () => {
  const result = encodeText('Kai');
  assert.equal(Object.getPrototypeOf(result), Uint8Array.prototype);
});

test('byte lengths and encoding names', () => {
  assert.equal(textByteLength('Grüße'), 7);
  assert.equal(textByteLength('Grüße', 'utf16le'), 10);
  assert.equal(isKnownEncoding('UTF-8'), true);
  assert.equal(isKnownEncoding('morse'), false);
  assert.equal(recodeText('4b6169', 'hex', 'utf8'), 'Kai');
});

test('text is fitted and written into fields', () => {
  assert.deepEqual(fitText('pallet', 4), { bytes: bytes(112, 97, 108, 108), text: 'pall', written: 4 });
  assert.deepEqual(fitText('Köln', 2), { bytes: bytes(75), text: 'K', written: 1 });
  assert.deepEqual(writeText(new Uint8Array(6), 'dock', 1), { bytes: bytes(0, 100, 111, 99, 107, 0), written: 4 });
  assert.equal(code(() => writeText(new Uint8Array(2), 'dock', 3)), 'RangeError ERR_OUT_OF_RANGE');
});

test('hex and base64', () => {
  assert.equal(toHex(bytes(0, 171, 255)), '00abff');
  assert.deepEqual(fromHex('00abff'), bytes(0, 171, 255));
  assert.equal(code(() => parseHex('00ab f')), 'ValidationError BAD_HEX');
  assert.equal(toBase64(bytes(251, 255, 254)), '+//+');
  assert.equal(toBase64(bytes(251, 255, 254), { urlSafe: true }), '-__-');
  assert.equal(toBase64(bytes(1, 2, 3, 4, 5, 6, 7), { lineLength: 4 }), 'AQID\r\nBAUG\r\nBw==');
  assert.deepEqual(fromBase64('AQIDBA=='), bytes(1, 2, 3, 4));
  assert.deepEqual(fromBase64('AQID\r\nBA'), bytes(1, 2, 3, 4));
});

test('armor is strict', () => {
  assert.equal(armor('depot'), 'ZGVwb3Q=');
  assert.equal(dearmor('ZGVwb3Q='), 'depot');
  assert.equal(armorBytes(bytes(255, 0)), '/wA=');
  assert.deepEqual(dearmorBytes('/wA='), bytes(255, 0));
  assert.equal(code(() => dearmor('ZGVwb3Q')), 'no error');
  assert.equal(code(() => dearmor('ZGVwb3Q*')), 'InvalidCharacterError 5');
  assert.equal(code(() => armor('€')), 'InvalidCharacterError 5');
});

test('character sets', () => {
  assert.equal(charsetName('UTF8'), 'utf-8');
  assert.equal(charsetName('latin1'), 'windows-1252');
  assert.deepEqual(charsetInfo({ charset: 'utf-16', fatal: true }), { charset: 'utf-16le', fatal: true, ignoreBOM: false });
  assert.equal(code(() => charsetName('morse')), 'RangeError ERR_ENCODING_NOT_SUPPORTED');
  assert.equal(decodeBytes(bytes(71, 114, 195, 188, 195, 159, 101)), 'Grüße');
  assert.equal(decodeBytes(bytes(0xef, 0xbb, 0xbf, 75)), 'K');
  assert.equal(decodeBytes(bytes(75, 0, 97, 0), { charset: 'utf-16le' }), 'Ka');
  assert.equal(decodeBytes(bytes(75, 0xff)), 'K�');
  assert.equal(code(() => decodeBytes(bytes(75, 0xff), { fatal: true })), 'TypeError ERR_ENCODING_INVALID_ENCODED_DATA');
  assert.equal(sniffCharset(bytes(0xff, 0xfe, 75, 0)), 'utf-16le');
  assert.equal(sniffCharset(bytes(75)), null);
  assert.deepEqual(encodeUtf8('Köln'), bytes(75, 195, 182, 108, 110));
  assert.deepEqual(encodeUtf8Into('Köln', 2), { bytes: bytes(75), read: 1, written: 1 });
});

test('messages and streams in pieces', () => {
  const parts = [bytes(71, 114, 195), bytes(188, 195), bytes(159, 101)];
  assert.deepEqual(decodeChunks(parts), { pieces: ['Gr', 'ü', 'ße', ''], text: 'Grüße' });
  assert.deepEqual(decodeStream(parts), { pieces: ['Gr', 'ü', 'ße'], rest: '' });
  assert.equal(joinStream(parts, 'utf8'), 'Grüße');
  assert.deepEqual(decodeStream([bytes(1, 2), bytes(3, 4)], 'base64'), { pieces: ['', 'AQID'], rest: 'BA==' });
  assert.equal(streamEncoding('UCS2'), 'utf16le');
  assert.deepEqual(streamLines([bytes(97, 13, 10, 98), bytes(10, 99)]), { lines: ['a', 'b'], rest: 'c' });
  assert.equal(code(() => decodeStream('abc')), 'ValidationError BAD_LIST');
});

test('checks on bytes', () => {
  assert.equal(isWellFormedUtf8(bytes(195, 188)), true);
  assert.equal(isWellFormedUtf8(bytes(195)), false);
  assert.equal(isSevenBit(bytes(75, 97)), true);
  assert.equal(isSevenBit(bytes(75, 200)), false);
});
