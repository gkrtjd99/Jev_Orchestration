import test from 'node:test';
import assert from 'node:assert/strict';
import { containsExpectation, indexOfRecord, kindCounts, kindOf, sameRecord, sameRecordLoosely, sameShape } from '../src/reconcile/index.mjs';

class Pallet {
  constructor(sku, units) { this.sku = sku; this.units = units; }
}

test('sameRecord compares deeply and strictly', () => {
  assert.equal(sameRecord({ sku: 'A-1', units: 40, lots: ['x', 'y'] }, { units: 40, sku: 'A-1', lots: ['x', 'y'] }), true);
  assert.equal(sameRecord({ sku: 'A-1', units: 40 }, { sku: 'A-1', units: '40' }), false);
  assert.equal(sameRecord(new Pallet('A-1', 40), { sku: 'A-1', units: 40 }), false);
  assert.equal(sameRecord(new Map([['A-1', 40]]), new Map([['A-1', 40]])), true);
  assert.equal(sameRecord(new Date(86400000), new Date(86400000)), true);
  assert.equal(sameRecord([1, 2, 3], [1, 3, 2]), false);
});

test('sameRecordLoosely accepts numbers that arrive as text', () => {
  assert.equal(sameRecordLoosely({ sku: 'A-1', units: 40 }, { sku: 'A-1', units: '40' }), true);
  assert.equal(sameRecordLoosely({ sku: 'A-1', units: 40 }, { sku: 'A-1', units: '41' }), false);
  assert.equal(sameRecordLoosely(new Pallet('A-1', 40), { sku: 'A-1', units: 40 }), true);
});

test('sameShape does not look at prototypes', () => {
  assert.equal(sameShape(new Pallet('A-1', 40), { sku: 'A-1', units: 40 }), true);
  assert.equal(sameShape(new Pallet('A-1', 40), { sku: 'A-1', units: '40' }), false);
});

test('containsExpectation lets the record have more', () => {
  const record = { sku: 'A-1', units: 40, bay: { row: 3, level: 1 } };
  assert.equal(containsExpectation(record, { sku: 'A-1', bay: { row: 3 } }), true);
  assert.equal(containsExpectation(record, { sku: 'A-1', bay: { row: 4 } }), false);
  assert.equal(containsExpectation(record, { weight: 12 }), false);
});

test('indexOfRecord finds an equal record', () => {
  const lines = [{ sku: 'A-1' }, { sku: 'B-2' }];
  assert.equal(indexOfRecord(lines, { sku: 'B-2' }), 1);
  assert.equal(indexOfRecord(lines, { sku: 'C-3' }), -1);
  assert.equal(indexOfRecord('lines', { sku: 'B-2' }), -1);
});

test('kindOf names what a feeder handed over', () => {
  assert.equal(kindOf(null), 'null');
  assert.equal(kindOf(12), 'number');
  assert.equal(kindOf([1]), 'array');
  assert.equal(kindOf(new Map()), 'map');
  assert.equal(kindOf(new Date(0)), 'date');
  assert.equal(kindOf(/^A-\d+$/), 'pattern');
  assert.equal(kindOf(new Uint8Array(2)), 'bytes');
  assert.equal(kindOf({ sku: 'A-1' }), 'record');
  assert.equal(kindOf(new Pallet('A-1', 1)), 'instance');
  assert.deepEqual(kindCounts([1, 'a', 2, null, {}]), { number: 2, string: 1, null: 1, record: 1 });
});
