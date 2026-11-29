import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, wordsOf, sameText } from '../src/search/normalize.mjs';
import { LEADS, isSyllable, leadOf, indexLetter } from '../src/search/hangul.mjs';
import { assertRecord, byNewest, instantOf } from '../src/search/records.mjs';
import { pageOf } from '../src/search/paging.mjs';
import { findShipments, findShipmentsPage, consigneeDirectory } from '../src/search/lookup.mjs';
import { countBy, weightBands } from '../src/search/facets.mjs';
import { highlight } from '../src/search/highlight.mjs';
import { suggestConsignees } from '../src/search/suggest.mjs';

const record = (id, consignee, city, createdAt, rest = {}) => ({ id, consignee, city, status: 'booked', tags: [], weightKg: 10, createdAt, ...rest });
const RECORDS = [
  record('HB-1001', '한진해운 부산지점', '부산', '2026-03-05T09:30:00+09:00', { status: 'in_transit', tags: ['냉장', 'Fragile'], weightKg: 1250.5 }),
  record('HB-1002', 'Acme Trading', 'Incheon', '2026-03-05T00:10:00Z', { tags: ['fragile'], weightKg: 30 }),
  record('HB-1003', 'ＡＣＭＥ  trading', '인천', '2026-03-04T23:00:00-05:00', { status: 'delivered', weightKg: 300 }),
  record('HB-1004', '감차 상회', '부산', '2026-03-05T09:30:00+09:00', { status: 'held', tags: ['냉장'], weightKg: 4200 }),
  record('HB-0999', '까치 물산', '서울', '2026-03-01T12:00:00+09:00', { weightKg: 31 }),
  record('RT-7', '7 Seas Freight', 'Busan', '2026-02-27T08:00:00+09:00', { status: 'cancelled', weightKg: 0.5 }),
];
const ids = (records) => records.map((item) => item.id);
const codeOf = (fn) => {
  try { fn(); } catch (error) { return error.code; }
  return null;
};

test('normalizeText folds width, case, spacing and decomposed Hangul', () => {
  assert.equal(normalizeText('  ＡＣＭＥ   Trading\t'), 'acme trading');
  assert.equal(normalizeText('한진'), '한진');
  assert.deepEqual(wordsOf(' 한진해운  부산지점 '), ['한진해운', '부산지점']);
  assert.deepEqual(wordsOf('   '), []);
  assert.equal(sameText('Acme Trading', 'ＡＣＭＥ  trading'), true);
});

test('lead consonants', () => {
  assert.equal(LEADS.length, 19);
  assert.equal(leadOf('한'), 'ㅎ');
  assert.equal(leadOf('까'), 'ㄲ');
  assert.equal(leadOf('읽'), 'ㅇ');
  assert.equal(leadOf('a'), null);
  assert.equal(leadOf('ㅎ'), null);
  assert.equal(isSyllable('힣'), true);
  assert.equal(isSyllable('한진'), false);
});

test('index letters of the directory', () => {
  assert.deepEqual(['한진해운', '까치 물산', 'acme', 'Ｂorealis', '7 Seas', '감차'].map(indexLetter), ['ㅎ', 'ㄱ', 'A', 'B', '#', 'ㄱ']);
});

test('records are validated and ordered newest first, then by id', () => {
  assert.equal(codeOf(() => assertRecord({ ...RECORDS[0], status: 'lost' })), 'INVALID_RECORD');
  assert.equal(codeOf(() => assertRecord({ ...RECORDS[0], id: 'hb-1' })), 'INVALID_RECORD');
  assert.equal(assertRecord(RECORDS[0]), RECORDS[0]);
  assert.equal(instantOf(RECORDS[1]), Date.UTC(2026, 2, 5, 0, 10));
  assert.deepEqual(ids([...RECORDS].sort(byNewest)), ['HB-1003', 'HB-1001', 'HB-1004', 'HB-1002', 'HB-0999', 'RT-7']);
});

test('pageOf cuts numbered pages', () => {
  assert.deepEqual(pageOf([1, 2, 3, 4, 5], { page: 2, pageSize: 2 }), { items: [3, 4], page: 2, pageSize: 2, total: 5, pages: 3 });
  assert.deepEqual(pageOf([], {}), { items: [], page: 1, pageSize: 20, total: 0, pages: 0 });
  assert.equal(codeOf(() => pageOf([1], { page: 0 })), 'INVALID_PAGE');
  assert.equal(codeOf(() => pageOf([1], { pageSize: 101 })), 'INVALID_PAGE');
});

test('findShipments looks for the text in consignee, city and id', () => {
  assert.deepEqual(ids(findShipments(RECORDS, 'acme')), ['HB-1003', 'HB-1002']);
  assert.deepEqual(ids(findShipments(RECORDS, '부산')), ['HB-1001', 'HB-1004']);
  assert.deepEqual(ids(findShipments(RECORDS, 'hb-100')), ['HB-1003', 'HB-1001', 'HB-1004', 'HB-1002']);
  assert.deepEqual(ids(findShipments(RECORDS, '해운 부산')), ['HB-1001']);
  assert.deepEqual(findShipments(RECORDS, '  '), []);
  assert.deepEqual(ids(findShipmentsPage(RECORDS, 'hb-', { page: 2, pageSize: 2 }).items), ['HB-1004', 'HB-1002']);
});

test('the consignee directory', () => {
  assert.deepEqual(consigneeDirectory(RECORDS), [
    { letter: 'ㄱ', names: ['감차 상회', '까치 물산'] },
    { letter: 'ㅎ', names: ['한진해운 부산지점'] },
    { letter: 'A', names: ['ＡＣＭＥ trading'] },
    { letter: '#', names: ['7 Seas Freight'] },
  ]);
});

test('counts per status, city, tag and weight band', () => {
  assert.deepEqual(countBy(RECORDS, 'status'), [
    { value: 'booked', count: 2 }, { value: 'in_transit', count: 1 }, { value: 'held', count: 1 }, { value: 'delivered', count: 1 }, { value: 'cancelled', count: 1 },
  ]);
  assert.deepEqual(countBy(RECORDS, 'tag'), [{ value: 'fragile', count: 2 }, { value: '냉장', count: 2 }]);
  assert.deepEqual(countBy(RECORDS, 'city').slice(0, 2), [{ value: '부산', count: 2 }, { value: 'busan', count: 1 }]);
  assert.equal(codeOf(() => countBy(RECORDS, 'weight')), 'UNKNOWN_FACET');
  assert.deepEqual(weightBands(RECORDS).map((row) => row.count), [2, 2, 1, 1]);
});

test('highlight marks every occurrence and keeps the text as stored', () => {
  assert.deepEqual(highlight('Acme Trading ACME', 'acme'), [{ text: 'Acme', hit: true }, { text: ' Trading ', hit: false }, { text: 'ACME', hit: true }]);
  assert.deepEqual(highlight('한진해운', '해운'), [{ text: '한진', hit: false }, { text: '해운', hit: true }]);
  assert.deepEqual(highlight('Acme', ' '), [{ text: 'Acme', hit: false }]);
  assert.deepEqual(highlight('', 'x'), []);
});

test('suggestions complete a word of the consignee name', () => {
  const more = [...RECORDS, record('HB-1005', 'acme trading', 'Seoul', '2026-03-06T10:00:00+09:00')];
  assert.deepEqual(suggestConsignees(more, 'tra'), [{ name: 'acme trading', shipments: 3 }]);
  assert.deepEqual(suggestConsignees(more, '부'), [{ name: '한진해운 부산지점', shipments: 1 }]);
  assert.deepEqual(suggestConsignees(more, 'rading'), []);
  assert.deepEqual(suggestConsignees(more, ''), []);
});
