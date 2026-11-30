import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adler32Of, buildDictionary, checksumLine, crc32Of, crc32OfParts, dictionaryId, frameBlob, needsDictionary, packRecord,
  pickDictionary, recordHeader, salvageRecord, splitRecords, STRATEGIES, unframeAll, unframeBlob, unpackRecord,
  unpackWithAny, verifyChecksum,
} from '../src/bundles/index.mjs';

const hex = (text) => Buffer.from(text.replace(/\s+/g, ''), 'hex');
// "status: cleared" as a record written by a carrier's system.
const CLEARED = hex('789c 2b2e 492c 292d b652 48ce 494d 2c4a 4d01 002f 4e05 cf');

test('checksums of text and bytes', () => {
  assert.equal(crc32Of('hello'), 0x3610a686);
  assert.equal(crc32Of('lo', crc32Of('hel')), crc32Of('hello'));
  assert.equal(crc32OfParts(['hel', Buffer.from('lo')]), crc32Of('hello'));
  assert.equal(adler32Of('hello'), 0x062c0215);
  assert.equal(adler32Of(Buffer.alloc(0)), 1);
  assert.equal(checksumLine('hello'), 'crc32:3610a686 adler32:062c0215 bytes:5');
  assert.equal(verifyChecksum('hello', 'crc32:3610a686'), true);
  assert.equal(verifyChecksum('hello', 'adler32:00000001'), false);
  assert.throws(() => verifyChecksum('hello', 'md5:00'), { name: 'ValidationError', code: 'BAD_CHECKSUM' });
  assert.throws(() => crc32OfParts('hello'), { name: 'ValidationError', code: 'BAD_PARTS' });
  assert.throws(() => crc32Of(42), { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE' });
});

test('a record from a partner is unpacked and described', () => {
  assert.equal(unpackRecord(CLEARED).toString(), 'status: cleared');
  assert.deepEqual({ ...recordHeader(CLEARED) }, { method: 8, window: 15, level: 'default', dictionary: null, valid: true });
  assert.throws(() => recordHeader(Buffer.from([0x78])), { name: 'ValidationError', code: 'BAD_RECORD' });
  assert.throws(() => unpackRecord(CLEARED, { limit: 0 }), { name: 'ValidationError', code: 'BAD_LIMIT' });
  assert.throws(() => unpackRecord(CLEARED, { limit: 4 }), { name: 'RangeError', code: 'ERR_BUFFER_TOO_LARGE' });
});

test('packing a record gives a header that says how it was packed, and the record unpacks again', () => {
  const text = 'consignment 4471: 12 pallets, dock 7\n'.repeat(40);
  for (const options of [undefined, { level: 0 }, { level: 9 }, { strategy: 'huffman' }, { window: 10 }]) {
    const record = packRecord(text, options);
    assert.equal(unpackRecord(record).toString(), text);
    assert.equal(record.readUInt32BE(record.length - 4), adler32Of(text));
  }
  assert.equal(recordHeader(packRecord(text, { level: 9 })).level, 'best');
  assert.equal(recordHeader(packRecord(text, { level: 1 })).level, 'fastest');
  assert.equal(recordHeader(packRecord(text, { window: 10 })).window, 10);
  assert.ok(packRecord(text).length < text.length / 4);
  assert.deepEqual([...STRATEGIES], ['default', 'filtered', 'huffman', 'rle', 'fixed']);
  assert.throws(() => packRecord(text, { level: 10 }), { name: 'ValidationError', code: 'BAD_LEVEL' });
  assert.throws(() => packRecord(text, { strategy: 'best' }), { name: 'ValidationError', code: 'BAD_STRATEGY' });
  assert.throws(() => packRecord(text, { window: 8 }), { name: 'ValidationError', code: 'BAD_WINDOW' });
});

test('a damaged record and a record that was cut are told apart', () => {
  const damaged = Buffer.from(CLEARED);
  damaged[damaged.length - 1] ^= 1;
  assert.throws(() => unpackRecord(damaged), { name: 'Error', code: 'Z_DATA_ERROR' });
  assert.throws(() => unpackRecord(CLEARED.subarray(0, 12)), { name: 'Error', code: 'Z_BUF_ERROR' });
  assert.deepEqual(salvageRecord(CLEARED), { complete: true, data: Buffer.from('status: cleared') });
  const partial = salvageRecord(CLEARED.subarray(0, 12));
  assert.equal(partial.complete, false);
  assert.ok('status: cleared'.startsWith(partial.data.toString()) && partial.data.length > 0);
  assert.throws(() => salvageRecord(damaged), { code: 'Z_DATA_ERROR' });
});

test('a mailbox file is split into its records', () => {
  const second = packRecord('status: held');
  const records = splitRecords(Buffer.concat([CLEARED, second]));
  assert.deepEqual(records.map(({ offset, length }) => [offset, length]), [[0, CLEARED.length], [CLEARED.length, second.length]]);
  assert.deepEqual(records.map(({ data }) => data.toString()), ['status: cleared', 'status: held']);
  assert.deepEqual(splitRecords(Buffer.alloc(0)), []);
});

test('records with a preset dictionary', () => {
  const samples = ['status: cleared\nport: NLRTM\n', 'status: held\nport: NLRTM\n', 'status: cleared\nport: DEHAM\n'];
  const dictionary = buildDictionary(samples);
  assert.equal(dictionary.toString(), 'port: DEHAM\nstatus: held\nport: NLRTM\nstatus: cleared\n');
  const record = packRecord('status: cleared\nport: NLRTM\n', { dictionary });
  assert.equal(recordHeader(record).dictionary, dictionaryId(dictionary));
  assert.equal(needsDictionary(record), true);
  assert.equal(needsDictionary(CLEARED), false);
  assert.equal(unpackRecord(record, { dictionary }).toString(), 'status: cleared\nport: NLRTM\n');
  assert.throws(() => unpackRecord(record), { code: 'Z_NEED_DICT' });
  assert.throws(() => unpackRecord(record, { dictionary: Buffer.from('something else') }), { code: 'Z_NEED_DICT' });
  assert.equal(pickDictionary(record, [Buffer.from('x'), dictionary]), 1);
  assert.equal(pickDictionary(CLEARED, [dictionary]), null);
  assert.equal(unpackWithAny(record, [Buffer.from('x'), dictionary]).toString(), 'status: cleared\nport: NLRTM\n');
  assert.throws(() => unpackWithAny(record, [Buffer.from('x')]), { name: 'NotFoundError', code: 'NO_DICTIONARY' });
});

test('frames of the carrier link', () => {
  // "aaaaaaaaaa" and "dock 7", as the link sends them
  const link = hex('0a000000 4b4c 8401 00  06000000 4bc9 4fce 5630 0700');
  assert.deepEqual(unframeAll(link).map(({ offset, length, data }) => [offset, length, data.toString()]), [[0, 9, 'aaaaaaaaaa'], [9, 12, 'dock 7']]);
  assert.equal(unframeBlob(link.subarray(0, 9)).toString(), 'aaaaaaaaaa');
  const wrong = Buffer.from(link.subarray(0, 9));
  wrong[0] = 11;
  assert.throws(() => unframeBlob(wrong), { name: 'ValidationError', code: 'LENGTH_MISMATCH' });
  assert.throws(() => unframeBlob(Buffer.from([1, 0])), { name: 'ValidationError', code: 'BAD_FRAME' });
  const frame = frameBlob('pallet '.repeat(30));
  assert.equal(frame.readUInt32LE(0), 210);
  assert.equal(unframeBlob(frame).toString(), 'pallet '.repeat(30));
});
