import test from 'node:test';
import assert from 'node:assert/strict';
import { isAmount, toNumber } from '../src/packing/amounts.mjs';
import { GOODS, canShare, needsCold } from '../src/packing/goods.mjs';
import { normalizeParcel } from '../src/packing/parcel.mjs';
import { normalizeContainer } from '../src/packing/container.mjs';
import { packInOrder, auditLoad } from '../src/packing/loads.mjs';

const code = (expected) => (error) => error.name === 'ValidationError' && error.code === expected;
const parcel = (id, weightKg, volumeL, extra = {}) => ({ id, weightKg, volumeL, goods: 'general', stop: 1, ...extra });

test('amount text has at most three decimal places', () => {
  for (const good of ['0', '12', '12.5', '0.075', '100.250']) assert.equal(isAmount(good), true, good);
  for (const bad of ['', '.5', '1.', '01', '1.2345', '-1', '1e3', ' 1', 12]) assert.equal(isAmount(bad), false, String(bad));
  assert.equal(toNumber('12.5', 'INVALID_PARCEL', 'weightKg'), 12.5);
  assert.throws(() => toNumber('12,5', 'INVALID_PARCEL', 'weightKg'), code('INVALID_PARCEL'));
});

test('goods that have to be kept apart', () => {
  assert.equal(canShare('food', 'chemical'), false);
  assert.equal(canShare('chemical', 'food'), false);
  assert.equal(canShare('food', 'general'), true);
  assert.equal(canShare('general', 'chemical'), true);
  assert.equal(canShare('live', 'live'), true);
  assert.equal(canShare('frozen', 'food'), true);
  assert.deepEqual(GOODS.filter(needsCold), ['frozen']);
});

test('parcels and containers are checked', () => {
  assert.deepEqual(normalizeParcel(parcel('P1', '2.5', '10', { goods: 'food', stop: 3, note: 'this side up' })), { id: 'P1', weightKg: 2.5, volumeL: 10, goods: 'food', stop: 3 });
  assert.throws(() => normalizeParcel(parcel('', '1', '1')), code('INVALID_PARCEL'));
  assert.throws(() => normalizeParcel(parcel('P1', 2.5, '1')), code('INVALID_PARCEL'));
  assert.throws(() => normalizeParcel(parcel('P1', '0', '1')), code('INVALID_PARCEL'));
  assert.throws(() => normalizeParcel(parcel('P1', '1', '1', { goods: 'gold' })), code('INVALID_PARCEL'));
  assert.throws(() => normalizeParcel(parcel('P1', '1', '1', { stop: 0 })), code('INVALID_PARCEL'));
  assert.deepEqual(normalizeContainer({ id: 'C1', maxWeightKg: '250', maxVolumeL: '800' }), { id: 'C1', maxWeightKg: 250, maxVolumeL: 800, cold: false });
  assert.throws(() => normalizeContainer({ id: 'C1', maxWeightKg: '250', maxVolumeL: '0' }), code('INVALID_CONTAINER'));
  assert.throws(() => normalizeContainer({ id: 'C1', maxWeightKg: '250', maxVolumeL: '800', cold: 'yes' }), code('INVALID_CONTAINER'));
});

test('packInOrder fills the first container that has room', () => {
  const containers = [{ id: 'C1', maxWeightKg: '20', maxVolumeL: '100' }, { id: 'C2', maxWeightKg: '50', maxVolumeL: '100' }];
  const parcels = [parcel('P1', '12', '40'), parcel('P2', '9', '20'), parcel('P3', '7.5', '30'), parcel('P4', '60', '10'), parcel('P5', '0.5', '70')];
  assert.deepEqual(packInOrder(parcels, containers), {
    containers: [
      { id: 'C1', parcels: ['P1', 'P3'], weightKg: 19.5, volumeL: 70 },
      { id: 'C2', parcels: ['P2', 'P5'], weightKg: 9.5, volumeL: 90 },
    ],
    unassigned: ['P4'],
  });
});

test('packInOrder checks its arguments', () => {
  assert.throws(() => packInOrder({}, []), code('INVALID_INPUT'));
  assert.throws(() => packInOrder([parcel('P1', '1', '1'), parcel('P1', '2', '2')], []), code('DUPLICATE_ID'));
  assert.throws(() => packInOrder([], [{ id: 'C1', maxWeightKg: '5', maxVolumeL: '5' }, { id: 'C1', maxWeightKg: '5', maxVolumeL: '5' }]), code('DUPLICATE_ID'));
  assert.throws(() => packInOrder([parcel('P1', '1kg', '1')], []), code('INVALID_PARCEL'));
  assert.deepEqual(packInOrder([parcel('P1', '1', '1')], []), { containers: [], unassigned: ['P1'] });
});

test('auditLoad names what is wrong with a load', () => {
  const box = { id: 'C1', maxWeightKg: '20', maxVolumeL: '50' };
  assert.deepEqual(auditLoad(box, [parcel('P1', '5', '10'), parcel('P2', '5', '10', { goods: 'food' })]), []);
  assert.deepEqual(auditLoad(box, [parcel('P1', '15', '40'), parcel('P2', '8', '20')]), ['OVERWEIGHT', 'OVERVOLUME']);
  assert.deepEqual(auditLoad(box, [parcel('P1', '5', '10', { goods: 'frozen' }), parcel('P2', '5', '10', { goods: 'chemical' })]), ['NEEDS_COLD', 'KEEP_APART']);
  assert.deepEqual(auditLoad({ ...box, cold: true }, [parcel('P1', '5', '10', { goods: 'frozen' }), parcel('P2', '5', '10', { goods: 'food' })]), []);
});
