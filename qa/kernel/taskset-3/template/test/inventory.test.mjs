import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryService, MemoryStore } from '../src/inventory/index.mjs';
import { allocate, pickOrder } from '../src/inventory/allocation.mjs';

function depot({ at = '2026-04-14T09:00:00Z', holdMinutes = 30 } = {}) {
  const time = { now: Date.parse(at) };
  const store = new MemoryStore();
  const service = new InventoryService({ store, clock: () => new Date(time.now), holdMinutes });
  return { service, store, time };
}

test('receipts create lots and add to a lot that is already there', async () => {
  const { service } = depot();
  assert.deepEqual(await service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 10, expiresOn: '2026-06-30' }),
    { lotId: 'L1', onHand: 10, reserved: 0, expiresOn: '2026-06-30' });
  await service.receive({ sku: 'TEA-250', lotId: 'L2', quantity: 4, expiresOn: '2026-05-31' });
  await service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 5, expiresOn: '2026-06-30' });
  assert.deepEqual(await service.stock('TEA-250'), {
    sku: 'TEA-250', onHand: 19, reserved: 0, available: 19,
    lots: [
      { lotId: 'L2', onHand: 4, reserved: 0, expiresOn: '2026-05-31' },
      { lotId: 'L1', onHand: 15, reserved: 0, expiresOn: '2026-06-30' },
    ],
  });
});

test('a lot keeps its expiry date', async () => {
  const { service } = depot();
  await service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 10, expiresOn: '2026-06-30' });
  await assert.rejects(service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 1, expiresOn: '2026-07-01' }),
    { name: 'ConflictError', code: 'LOT_MISMATCH' });
  await assert.rejects(service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 1 }), { code: 'LOT_MISMATCH' });
});

test('input is validated', async () => {
  const { service } = depot();
  await assert.rejects(service.receive({ sku: 'tea', lotId: 'L1', quantity: 1 }), { name: 'ValidationError', code: 'INVALID_SKU' });
  await assert.rejects(service.receive({ sku: 'TEA-250', lotId: '', quantity: 1 }), { code: 'INVALID_LOT' });
  await assert.rejects(service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 0 }), { code: 'INVALID_QUANTITY' });
  await assert.rejects(service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 1, expiresOn: '2026-02-30' }), { code: 'INVALID_EXPIRY' });
  await assert.rejects(service.reserve({ sku: 'TEA-250', quantity: 1.5, orderId: 'SO-1' }), { code: 'INVALID_QUANTITY' });
  await assert.rejects(service.reserve({ sku: 'TEA-250', quantity: 1, orderId: ' ' }), { code: 'INVALID_ORDER' });
  await assert.rejects(service.reserveOrder({ orderId: 'SO-1', lines: [] }), { code: 'INVALID_ORDER' });
  await assert.rejects(service.reserve({ sku: 'TEA-250', quantity: 1, orderId: 'SO-1' }), { name: 'NotFoundError', code: 'UNKNOWN_SKU' });
  await assert.rejects(service.stock('NOPE'), { code: 'UNKNOWN_SKU' });
  assert.throws(() => new InventoryService({ store: new MemoryStore(), timeZone: 'Mars/Olympus' }), { code: 'INVALID_TIME_ZONE' });
});

test('a hold is picked from the lot that expires first and spills into the next', async () => {
  const { service } = depot();
  await service.receive({ sku: 'TEA-250', lotId: 'JUNE', quantity: 10, expiresOn: '2026-06-30' });
  await service.receive({ sku: 'TEA-250', lotId: 'MAY', quantity: 4, expiresOn: '2026-05-31' });
  const hold = await service.reserve({ sku: 'TEA-250', quantity: 6, orderId: 'SO-1' });
  assert.equal(typeof hold.id, 'string');
  assert.deepEqual({ ...hold, id: 'x' }, {
    id: 'x', sku: 'TEA-250', orderId: 'SO-1', quantity: 6,
    picks: [{ lotId: 'MAY', quantity: 4 }, { lotId: 'JUNE', quantity: 2 }],
    status: 'active', expiresAt: '2026-04-14T09:30:00.000Z',
  });
  assert.deepEqual(await service.getHold(hold.id), hold);
  const stock = await service.stock('TEA-250');
  assert.deepEqual([stock.onHand, stock.reserved, stock.available], [14, 6, 8]);
});

test('lots with the same expiry date go in the order they arrived', () => {
  const lots = [
    { lotId: 'B', onHand: 3, reserved: 0, expiresOn: '2026-05-31', receivedSeq: 2 },
    { lotId: 'C', onHand: 3, reserved: 0, expiresOn: '2026-05-01', receivedSeq: 3 },
    { lotId: 'A', onHand: 3, reserved: 0, expiresOn: '2026-05-31', receivedSeq: 1 },
  ];
  assert.deepEqual(pickOrder(lots).map((lot) => lot.lotId), ['C', 'A', 'B']);
  assert.deepEqual(allocate(lots, 5, '2026-04-14'), [{ lotId: 'C', quantity: 3 }, { lotId: 'A', quantity: 2 }]);
  assert.equal(allocate(lots, 10, '2026-04-14'), null);
});

test('an expired lot is not picked and does not count as available', async () => {
  const { service, time } = depot({ at: '2026-04-14T12:00:00Z' });
  await service.receive({ sku: 'MILK-1L', lotId: 'OLD', quantity: 5, expiresOn: '2026-04-14' });
  await service.receive({ sku: 'MILK-1L', lotId: 'NEW', quantity: 5, expiresOn: '2026-04-20' });
  const today = await service.reserve({ sku: 'MILK-1L', quantity: 2, orderId: 'SO-1' });
  assert.deepEqual(today.picks, [{ lotId: 'OLD', quantity: 2 }]);
  time.now = Date.parse('2026-04-15T12:00:00Z');
  const next = await service.reserve({ sku: 'MILK-1L', quantity: 2, orderId: 'SO-2' });
  assert.deepEqual(next.picks, [{ lotId: 'NEW', quantity: 2 }]);
  const stock = await service.stock('MILK-1L');
  assert.deepEqual([stock.onHand, stock.reserved, stock.available], [10, 4, 3]);
  await assert.rejects(service.reserve({ sku: 'MILK-1L', quantity: 4, orderId: 'SO-3' }), { name: 'ConflictError', code: 'INSUFFICIENT_STOCK' });
  assert.equal((await service.stock('MILK-1L')).reserved, 4);
});

test('releasing a hold frees its units, once', async () => {
  const { service } = depot();
  await service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 5, expiresOn: '2026-06-30' });
  const hold = await service.reserve({ sku: 'TEA-250', quantity: 5, orderId: 'SO-1' });
  await assert.rejects(service.reserve({ sku: 'TEA-250', quantity: 1, orderId: 'SO-2' }), { code: 'INSUFFICIENT_STOCK' });
  assert.equal((await service.release(hold.id)).status, 'released');
  assert.equal((await service.stock('TEA-250')).available, 5);
  await assert.rejects(service.release(hold.id), { name: 'ConflictError', code: 'HOLD_NOT_ACTIVE' });
  await assert.rejects(service.commit(hold.id), { code: 'HOLD_NOT_ACTIVE' });
  await assert.rejects(service.release('nope'), { name: 'NotFoundError', code: 'UNKNOWN_HOLD' });
});

test('committing a hold takes the units out and drops an empty lot', async () => {
  const { service } = depot();
  await service.receive({ sku: 'TEA-250', lotId: 'MAY', quantity: 2, expiresOn: '2026-05-31' });
  await service.receive({ sku: 'TEA-250', lotId: 'JUNE', quantity: 5, expiresOn: '2026-06-30' });
  const hold = await service.reserve({ sku: 'TEA-250', quantity: 3, orderId: 'SO-1' });
  assert.equal((await service.commit(hold.id)).status, 'committed');
  assert.deepEqual(await service.stock('TEA-250'), {
    sku: 'TEA-250', onHand: 4, reserved: 0, available: 4, lots: [{ lotId: 'JUNE', onHand: 4, reserved: 0, expiresOn: '2026-06-30' }],
  });
});

test('expireHolds ends the holds that have run out', async () => {
  const { service, time } = depot({ holdMinutes: 10 });
  await service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 5, expiresOn: '2026-06-30' });
  const early = await service.reserve({ sku: 'TEA-250', quantity: 2, orderId: 'SO-1' });
  time.now += 6 * 60000;
  const late = await service.reserve({ sku: 'TEA-250', quantity: 1, orderId: 'SO-2' });
  time.now += 3 * 60000;
  assert.deepEqual(await service.expireHolds(), []);
  time.now += 60000;
  assert.deepEqual(await service.expireHolds(), [early.id]);
  assert.equal((await service.getHold(early.id)).status, 'expired');
  assert.equal((await service.getHold(late.id)).status, 'active');
  assert.equal((await service.stock('TEA-250')).reserved, 1);
  assert.deepEqual(await service.expireHolds(), []);
});

test('an order gets one hold per line', async () => {
  const { service } = depot();
  await service.receive({ sku: 'TEA-250', lotId: 'L1', quantity: 5, expiresOn: '2026-06-30' });
  await service.receive({ sku: 'MUG-01', lotId: 'M1', quantity: 2 });
  const holds = await service.reserveOrder({ orderId: 'SO-9', lines: [{ sku: 'MUG-01', quantity: 2 }, { sku: 'TEA-250', quantity: 1 }] });
  assert.deepEqual(holds.map((hold) => [hold.sku, hold.quantity, hold.orderId, hold.status]),
    [['MUG-01', 2, 'SO-9', 'active'], ['TEA-250', 1, 'SO-9', 'active']]);
  assert.equal((await service.stock('MUG-01')).available, 0);
});

test('the store only writes over the version it was told to expect', async () => {
  const store = new MemoryStore();
  const first = await store.put('k', { n: 1 }, { ifVersion: 0 });
  await assert.rejects(store.put('k', { n: 2 }, { ifVersion: 0 }), { name: 'ConflictError', code: 'VERSION_MISMATCH' });
  const second = await store.put('k', { n: 2 }, { ifVersion: first });
  assert.ok(second > first);
  await assert.rejects(store.put('k', { n: 3 }, { ifVersion: first }), { code: 'VERSION_MISMATCH' });
  assert.deepEqual(await store.get('k'), { value: { n: 2 }, version: second });
  assert.equal(await store.get('missing'), null);
  assert.deepEqual((await store.list('k')).map((row) => row.key), ['k']);
});
