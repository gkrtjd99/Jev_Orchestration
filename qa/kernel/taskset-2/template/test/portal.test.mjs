import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccess } from '../src/portal/access.mjs';
import { fixedClock, steppingClock } from '../src/portal/clock.mjs';
import {
  cleanCode, cleanDate, cleanEmail, cleanNotes, cleanOptionalDate, cleanTags, cleanText, expectFields, readVersion,
} from '../src/portal/fields.mjs';
import { createIdempotency, readIdempotencyKey } from '../src/portal/idempotency.mjs';
import { createIds } from '../src/portal/ids.mjs';
import { isFinal, step } from '../src/portal/lifecycle.mjs';
import { page, readQuery } from '../src/portal/listing.mjs';
import { diff, view } from '../src/portal/records.mjs';

const code = (expected) => (error) => error.code === expected;

test('names are tidied and have to say something', () => {
  assert.equal(cleanText('  Nordic   Freight\tAB ', 'INVALID_NAME'), 'Nordic Freight AB');
  assert.equal(cleanText('Café Cargo', 'INVALID_NAME'), 'Café Cargo');
  assert.throws(() => cleanText('   ', 'INVALID_NAME'), code('INVALID_NAME'));
  assert.throws(() => cleanText('x'.repeat(61), 'INVALID_NAME', { max: 60 }), code('INVALID_NAME'));
  assert.throws(() => cleanText(42, 'INVALID_NAME'), code('INVALID_NAME'));
});

test('codes are matched in upper case', () => {
  assert.equal(cleanCode(' icn01 ', /^[A-Z]{3}[0-9]{2}$/, 'INVALID_CODE'), 'ICN01');
  assert.throws(() => cleanCode('ICN-01', /^[A-Z]{3}[0-9]{2}$/, 'INVALID_CODE'), code('INVALID_CODE'));
});

test('notes may be missing', () => {
  assert.equal(cleanNotes(undefined, 'INVALID_NOTES'), null);
  assert.equal(cleanNotes('  ', 'INVALID_NOTES'), null);
  assert.equal(cleanNotes(' ring the bell ', 'INVALID_NOTES'), 'ring the bell');
});

test('tags come back as a tidy set', () => {
  assert.deepEqual(cleanTags(['Reefer', ' adr', 'reefer'], 'INVALID_TAGS'), ['adr', 'reefer']);
  assert.throws(() => cleanTags(['no spaces please'], 'INVALID_TAGS'), code('INVALID_TAGS'));
  assert.throws(() => cleanTags('adr', 'INVALID_TAGS'), code('INVALID_TAGS'));
});

test('dates are days of the calendar', () => {
  assert.equal(cleanDate('2028-02-29', 'INVALID_DATE'), '2028-02-29');
  assert.throws(() => cleanDate('2027-02-29', 'INVALID_DATE'), code('INVALID_DATE'));
  assert.throws(() => cleanDate('2027-2-9', 'INVALID_DATE'), code('INVALID_DATE'));
  assert.equal(cleanOptionalDate(undefined, 'INVALID_DATE'), null);
});

test('mail addresses are lower-cased', () => {
  assert.equal(cleanEmail(' Dispatch@Example.TEST ', 'INVALID_EMAIL'), 'dispatch@example.test');
  assert.throws(() => cleanEmail('dispatch at example', 'INVALID_EMAIL'), code('INVALID_EMAIL'));
});

test('input has to be an object of known fields, a version a positive whole number', () => {
  assert.throws(() => expectFields([], ['name']), code('INVALID_INPUT'));
  assert.throws(() => expectFields({ name: 'x', nmae: 'y' }, ['name']), code('UNKNOWN_FIELD'));
  assert.equal(readVersion(3), 3);
  assert.throws(() => readVersion('3'), code('INVALID_VERSION'));
});

test('ids count per kind and can pick up where a snapshot left off', () => {
  const ids = createIds();
  assert.equal(ids.next('carrier'), 'car-000001');
  assert.equal(ids.next('carrier'), 'car-000002');
  assert.equal(ids.next('depot'), 'dep-000001');
  assert.deepEqual(ids.sequences(), { car: 2, dep: 1 });
  const later = createIds();
  later.resume({ car: 41 });
  assert.equal(later.next('carrier'), 'car-000042');
  assert.throws(() => ids.next('unicorn'));
});

test('roles decide what an actor may do', () => {
  const access = createAccess();
  assert.equal(access.allows({ id: 'u-1', roles: ['viewer'] }, 'carriers:read'), true);
  assert.equal(access.allows({ id: 'u-1', roles: ['viewer'] }, 'carriers:write'), false);
  assert.equal(access.allows({ id: 'u-2', roles: ['editor', 'intern'] }, 'depots:write'), true);
  assert.equal(access.allows({ id: 'u-2', roles: ['editor'] }, 'depots:delete'), false);
  assert.equal(access.allows({ id: 'u-3', roles: ['admin'] }, 'portal:admin'), true);
  assert.throws(() => access.require({ id: 'u-4', roles: [] }, 'carriers:read'), (error) => error.name === 'ForbiddenError' && error.code === 'FORBIDDEN');
  assert.throws(() => access.require(undefined, 'carriers:read'), code('FORBIDDEN'));
});

test('an idempotency key remembers what it was used for', () => {
  const idempotency = createIdempotency();
  assert.equal(idempotency.find('carrier', 'u-1', 'k-1', { name: 'A' }), null);
  idempotency.remember('carrier', 'u-1', 'k-1', { name: 'A', scac: 'AAA' }, 'car-000001');
  assert.equal(idempotency.find('carrier', 'u-1', 'k-1', { scac: 'AAA', name: 'A' }), 'car-000001');
  assert.equal(idempotency.find('carrier', 'u-2', 'k-1', { name: 'B', scac: 'BBB' }), null);
  assert.throws(() => idempotency.find('carrier', 'u-1', 'k-1', { name: 'B', scac: 'BBB' }), code('IDEMPOTENCY_MISMATCH'));
  assert.equal(readIdempotencyKey(undefined), null);
  assert.equal(readIdempotencyKey({ idempotencyKey: 'k-9' }), 'k-9');
  assert.throws(() => readIdempotencyKey({ idempotencyKey: '' }), code('INVALID_IDEMPOTENCY_KEY'));
});

test('a status table says where an action leads', () => {
  const table = { open: { close: 'closed' }, closed: {} };
  assert.equal(step(table, 'open', 'close'), 'closed');
  assert.throws(() => step(table, 'closed', 'close'), code('ILLEGAL_TRANSITION'));
  assert.equal(isFinal(table, 'closed'), true);
  assert.equal(isFinal(table, 'open'), false);
});

test('diff lists the fields that differ', () => {
  const before = { name: 'A', tags: ['x'], notes: null, version: 1 };
  const after = { name: 'B', tags: ['x'], notes: 'hello', version: 2 };
  assert.deepEqual(diff(['name', 'tags', 'notes'], before, after), { name: { from: 'A', to: 'B' }, notes: { from: null, to: 'hello' } });
  assert.deepEqual(diff(['name', 'notes'], null, { name: 'A', notes: null }), { name: { from: null, to: 'A' } });
});

test('a view cannot be used to reach the stored record', () => {
  const row = { id: 'car-000001', tags: ['x'] };
  const copy = view(row);
  assert.throws(() => { copy.tags.push('y'); }, TypeError);
  assert.deepEqual(row.tags, ['x']);
});

test('a list query is read strictly', () => {
  const offer = { sortable: ['id', 'name'], filters: ['tag'] };
  assert.deepEqual(readQuery({}, offer), { limit: 25, cursor: null, sort: 'id', order: 'asc', includeDeleted: false, filters: {} });
  assert.deepEqual(readQuery({ limit: 100, sort: 'name', order: 'desc', tag: 'adr' }, offer).filters, { tag: 'adr' });
  assert.throws(() => readQuery({ limit: 101 }, offer), code('INVALID_LIMIT'));
  assert.throws(() => readQuery({ sort: 'colour' }, offer), code('INVALID_SORT'));
  assert.throws(() => readQuery({ order: 'down' }, offer), code('INVALID_ORDER'));
  assert.throws(() => readQuery({ colour: 'red' }, offer), code('INVALID_FILTER'));
});

test('pages follow each other without gaps or repeats', () => {
  const rows = ['c', 'a', 'b', 'a', 'c', 'b', 'a'].map((name, index) => ({ id: `row-${index + 1}`, name }));
  const first = page(rows, { limit: 3, cursor: null, sort: 'name', order: 'desc' });
  assert.deepEqual(first.items.map((row) => row.id), ['row-1', 'row-5', 'row-3']);
  assert.equal(first.total, 7);
  const second = page(rows, { limit: 3, cursor: first.nextCursor, sort: 'name', order: 'desc' });
  assert.deepEqual(second.items.map((row) => row.id), ['row-6', 'row-2', 'row-4']);
  const third = page(rows, { limit: 3, cursor: second.nextCursor, sort: 'name', order: 'desc' });
  assert.deepEqual(third.items.map((row) => row.id), ['row-7']);
  assert.equal(third.nextCursor, null);
  assert.throws(() => page(rows, { limit: 3, cursor: first.nextCursor, sort: 'name', order: 'asc' }), code('INVALID_CURSOR'));
});

test('test clocks', () => {
  const still = fixedClock('2026-03-02T08:00:00.000Z');
  assert.equal(still.now(), still.now());
  still.advance(1500);
  assert.equal(still.now(), '2026-03-02T08:00:01.500Z');
  const ticking = steppingClock('2026-03-02T08:00:00.000Z', 250);
  assert.deepEqual([ticking.now(), ticking.now()], ['2026-03-02T08:00:00.000Z', '2026-03-02T08:00:00.250Z']);
});
