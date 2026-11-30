import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContainer, bundleKind, crc32Of, inspectBundle, listContainer, readContainer, readEntry, repackContainer, verifyContainer,
} from '../src/bundles/index.mjs';

const waybill = 'consignee: Van Dijk BV; goods: machine parts; weight: 1840 kg\n'.repeat(60);
// Bytes without any pattern: the same generator every run.
const noise = Buffer.alloc(600);
for (let i = 0, state = 77; i < noise.length; i += 1) { state = (state * 48271) % 2147483647; noise[i] = state >> 8; }
const entries = [{ name: 'waybill.txt', data: waybill }, { name: 'seal.bin', data: noise }, { name: 'empty', data: '' }];

test('a container holds its documents, deflated only where that helps', () => {
  const file = buildContainer(entries);
  assert.equal(bundleKind(file), 'container');
  const list = listContainer(file);
  assert.deepEqual(list.map(({ name, method, size, crc32 }) => [name, method, size, crc32]), [
    ['waybill.txt', 'deflated', waybill.length, crc32Of(waybill).toString(16).padStart(8, '0')],
    ['seal.bin', 'stored', 600, crc32Of(noise).toString(16).padStart(8, '0')],
    ['empty', 'stored', 0, '00000000'],
  ]);
  assert.ok(list[0].packedSize < waybill.length / 4);
  assert.equal(list[1].packedSize, 600);
  assert.equal(readEntry(file, 'waybill.txt').toString(), waybill);
  assert.deepEqual(readEntry(file, 'seal.bin'), noise);
  assert.deepEqual(readContainer(file).map(({ name }) => name), ['waybill.txt', 'seal.bin', 'empty']);
  assert.deepEqual(verifyContainer(file).map(({ status }) => status), ['ok', 'ok', 'ok']);
  assert.throws(() => readEntry(file, 'missing'), { name: 'NotFoundError', code: 'NO_SUCH_ENTRY' });
  assert.equal(inspectBundle(file).size, waybill.length + 600);
});

test('level 0 stores everything, and repacking keeps the documents', () => {
  const stored = buildContainer(entries, { level: 0 });
  assert.deepEqual(listContainer(stored).map(({ method }) => method), ['stored', 'stored', 'stored']);
  const repacked = repackContainer(stored, { level: 9 });
  assert.deepEqual(listContainer(repacked).map(({ method }) => method), ['deflated', 'stored', 'stored']);
  assert.deepEqual(readContainer(repacked), readContainer(stored));
});

test('a container that is damaged is refused, a damaged document is reported', () => {
  const file = buildContainer(entries, { level: 0 });
  assert.throws(() => listContainer(file.subarray(0, file.length - 1)), { name: 'ValidationError', code: 'CONTAINER_CUT' });
  assert.throws(() => listContainer(Buffer.from('HLB2....')), { name: 'ValidationError', code: 'NOT_A_CONTAINER' });
  const flipped = Buffer.from(file);
  flipped[40] ^= 1;
  assert.throws(() => listContainer(flipped), { name: 'ValidationError', code: 'CONTAINER_DAMAGED' });
  assert.throws(() => buildContainer([{ name: 'a', data: '' }, { name: 'a', data: '' }]), { name: 'ConflictError', code: 'DUPLICATE_ENTRY' });
  assert.throws(() => buildContainer([{ name: '', data: '' }]), { name: 'ValidationError', code: 'BAD_ENTRY' });
});
