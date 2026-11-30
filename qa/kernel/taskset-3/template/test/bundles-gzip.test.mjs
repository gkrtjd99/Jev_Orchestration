import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bundleKind, gzipMembers, inspectBundle, manifestDigest, openBundle, packManifest, packRecord, quickGzip, readGzip,
  unpackManifest, writeGzip,
} from '../src/bundles/index.mjs';

const hex = (text) => Buffer.from(text.replace(/\s+/g, ''), 'hex');
// "hello" as gzip writes it, and the same payload with a file name in the header.
const HELLO = hex('1f8b 0800 0000 0000 0003 cb48 cdc9 c907 0086 a610 3605 0000 00');
const NAMED = hex('1f8b 0808 8096 9865 0003 612e 7478 7400 cb48 cdc9 c907 0086 a610 3605 0000 00');

test('gzip files from partners are unpacked, members joined', () => {
  assert.equal(readGzip(HELLO).toString(), 'hello');
  assert.equal(readGzip(Buffer.concat([HELLO, NAMED])).toString(), 'hellohello');
  assert.equal(readGzip(Buffer.concat([HELLO, Buffer.alloc(3)])).toString(), 'hello');
  assert.throws(() => readGzip(HELLO.subarray(0, 20)), { name: 'Error', code: 'Z_BUF_ERROR' });
  const damaged = Buffer.from(HELLO);
  damaged[18] ^= 0x10;
  assert.throws(() => readGzip(damaged), { name: 'Error', code: 'Z_DATA_ERROR' });
});

test('the members of a gzip file are listed with their header fields', () => {
  const members = gzipMembers(Buffer.concat([HELLO, NAMED]));
  assert.deepEqual(members.map(({ offset, length, name, mtime, size, crc32, intact }) => [offset, length, name, mtime, size, crc32, intact]), [
    [0, 25, null, 0, 5, '3610a686', true],
    [25, 31, 'a.txt', 1704498816, 5, '3610a686', true],
  ]);
  assert.throws(() => gzipMembers(Buffer.from('not gzip at all')), { name: 'ValidationError', code: 'BAD_GZIP' });
});

test('a written gzip file carries the header fields it was given', () => {
  const text = 'MSKU1234565;40HC;Rotterdam;cleared\n'.repeat(50);
  const file = writeGzip(text, { name: 'units.csv', comment: 'night shift', mtime: 1700000000, headerCrc: true, level: 9 });
  assert.equal(readGzip(file).toString(), text);
  const [member] = gzipMembers(file);
  assert.deepEqual(
    [member.offset, member.length, member.name, member.comment, member.mtime, member.headerCrc, member.size, member.intact],
    [0, file.length, 'units.csv', 'night shift', 1700000000, true, text.length, true],
  );
  assert.equal(file[8], 2);
  assert.equal(file[9], 255);
  assert.ok(file.length < text.length / 4);
  assert.throws(() => writeGzip(text, { name: 'a\0b' }), { name: 'ValidationError', code: 'BAD_GZIP_FIELD' });
  const quick = quickGzip(text, { mtime: 86400 });
  assert.equal(quick.subarray(0, 10).toString('hex'), '1f8b08008051010000ff');
  assert.equal(readGzip(quick).toString(), text);
});

test('manifests travel as gzip files', () => {
  const lines = ['4471;12 pallets;dock 7', '4472;3 crates;dock 2', 'Łódź;1 pallet;dock 9'];
  const file = packManifest(lines, { mtime: 1700000000 });
  assert.deepEqual(unpackManifest(file), lines);
  assert.equal(gzipMembers(file)[0].name, 'manifest.txt');
  assert.equal(manifestDigest(lines), manifestDigest([...lines]));
  assert.match(manifestDigest(lines), /^[0-9a-f]{8}$/);
  assert.throws(() => packManifest(['a\nb']), { name: 'ValidationError', code: 'BAD_MANIFEST' });
});

test('bundles are recognised by their first bytes and opened whichever of the two they are', () => {
  const record = packRecord('status: held');
  assert.equal(bundleKind(HELLO), 'gzip');
  assert.equal(bundleKind(record), 'record');
  assert.equal(bundleKind(Buffer.from('plain text')), 'unknown');
  assert.equal(openBundle(HELLO).toString(), 'hello');
  assert.equal(openBundle(record).toString(), 'status: held');
  assert.deepEqual(inspectBundle(HELLO), { kind: 'gzip', ok: true, error: null, size: 5, crc32: '3610a686' });
  assert.deepEqual(inspectBundle(HELLO.subarray(0, 12)), { kind: 'gzip', ok: false, error: 'Z_BUF_ERROR', size: null, crc32: null });
  assert.deepEqual(inspectBundle(Buffer.from('plain text')), { kind: 'unknown', ok: false, error: 'UNKNOWN_KIND', size: null, crc32: null });
  assert.throws(() => bundleKind('text'), { name: 'ValidationError', code: 'BAD_BUNDLE' });
});
