import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortal, fixedClock, steppingClock } from '../src/portal/index.mjs';

const admin = { id: 'u-admin', roles: ['admin'] };
const planner = { id: 'u-planner', roles: ['editor'] };
const lead = { id: 'u-lead', roles: ['manager'] };
const guest = { id: 'u-guest', roles: ['viewer'] };
const code = (expected) => (error) => error.code === expected;

function seeded(clock = fixedClock('2026-03-02T08:00:00.000Z')) {
  const portal = createPortal({ clock });
  const carrier = portal.carriers.create(admin, { name: 'Nordic Freight', scac: 'NORF' });
  const depot = portal.depots.create(admin, { name: 'Incheon North', code: 'ICN01', city: 'Incheon' });
  const customer = portal.customers.create(admin, { name: 'Hanbit Foods', account: 'HANBIT01', segment: 'retail' });
  return { portal, clock, carrier, depot, customer };
}

test('a carrier is stored the way the portal writes things', () => {
  const { portal } = seeded();
  const carrier = portal.carriers.create(planner, { name: '  Baltic   Lines ', scac: 'balt', tags: ['Reefer', 'adr'] });
  assert.deepEqual(carrier, {
    id: 'car-000002', version: 1,
    createdAt: '2026-03-02T08:00:00.000Z', createdBy: 'u-planner', updatedAt: '2026-03-02T08:00:00.000Z', updatedBy: 'u-planner', deletedAt: null,
    name: 'Baltic Lines', scac: 'BALT', tags: ['adr', 'reefer'], notes: null,
  });
  assert.throws(() => portal.carriers.create(planner, { name: 'Baltic Lines II', scac: 'BALT' }), code('DUPLICATE'));
  assert.throws(() => portal.carriers.create(guest, { name: 'Guest Cargo', scac: 'GUES' }), code('FORBIDDEN'));
});

test('an update needs the current version', () => {
  const { portal, carrier } = seeded();
  const renamed = portal.carriers.update(planner, carrier.id, 1, { name: 'Nordic Freight AB' });
  assert.equal(renamed.version, 2);
  assert.equal(renamed.updatedBy, 'u-planner');
  assert.throws(() => portal.carriers.update(planner, carrier.id, 1, { notes: 'late' }), code('STALE_VERSION'));
  assert.throws(() => portal.carriers.update(planner, carrier.id, 2, { fleet: 12 }), code('UNKNOWN_FIELD'));
  assert.throws(() => portal.carriers.update(planner, 'car-000099', 1, { notes: 'x' }), code('NOT_FOUND'));
});

test('a driver goes through suspension and retirement', () => {
  const { portal, carrier } = seeded();
  const driver = portal.drivers.create(planner, { name: 'Jo Min-seo', licence: 'k1234567', carrierId: carrier.id });
  assert.equal(driver.status, 'active');
  assert.throws(() => portal.drivers.reinstate(planner, driver.id, 1), code('ILLEGAL_TRANSITION'));
  const suspended = portal.drivers.suspend(planner, driver.id, 1);
  assert.equal(suspended.status, 'suspended');
  assert.equal(portal.drivers.reinstate(planner, driver.id, 2).status, 'active');
  const retired = portal.drivers.retire(lead, driver.id, 3);
  assert.equal(retired.status, 'retired');
  assert.throws(() => portal.drivers.update(planner, driver.id, 4, { notes: 'gone fishing' }), code('READ_ONLY'));
  assert.deepEqual(portal.drivers.list(guest, { status: 'retired' }).items.map((item) => item.id), [driver.id]);
});

test('a carrier with vehicles cannot be removed', () => {
  const { portal, carrier, depot } = seeded();
  const van = portal.vehicles.create(planner, { plate: '12ga-3456', carrierId: carrier.id, depotId: depot.id, type: 'van' });
  assert.equal(van.plate, '12GA-3456');
  assert.throws(() => portal.carriers.remove(lead, carrier.id, 1), code('IN_USE'));
  assert.throws(() => portal.vehicles.remove(planner, van.id, 1), code('FORBIDDEN'));
  portal.vehicles.remove(lead, van.id, 1);
  const removed = portal.carriers.remove(lead, carrier.id, 1);
  assert.equal(removed.deletedAt, '2026-03-02T08:00:00.000Z');
  assert.throws(() => portal.carriers.get(guest, carrier.id), code('NOT_FOUND'));
  assert.equal(portal.carriers.get(guest, carrier.id, { includeDeleted: true }).version, 2);
  assert.throws(() => portal.vehicles.create(planner, { plate: '34NA-7890', carrierId: carrier.id, type: 'rigid' }), code('BROKEN_REFERENCE'));
});

test('a contract runs from one day to another', () => {
  const { portal, carrier, customer } = seeded();
  const base = { customerId: customer.id, carrierId: carrier.id };
  assert.throws(() => portal.contracts.create(planner, { ...base, number: 'C2026001', validFrom: '2026-04-01', validTo: '2026-03-31' }), code('INVALID_PERIOD'));
  const contract = portal.contracts.create(planner, { ...base, number: 'C2026001', validFrom: '2026-04-01', validTo: '2026-09-30' });
  const open = portal.contracts.create(planner, { ...base, number: 'C2026002', validFrom: '2026-10-01' });
  assert.equal(open.validTo, null);
  assert.throws(() => portal.contracts.update(planner, contract.id, 1, { validFrom: '2026-10-01' }), code('INVALID_PERIOD'));
  const on = (day) => portal.contracts.list(guest, { activeOn: day }).items.map((item) => item.number);
  assert.deepEqual(on('2026-09-30'), ['C2026001']);
  assert.deepEqual(on('2027-01-15'), ['C2026002']);
  assert.deepEqual(on('2026-03-31'), []);
});

test('rates of a contract', () => {
  const { portal, carrier, customer } = seeded();
  const contract = portal.contracts.create(planner, { number: 'C2026003', customerId: customer.id, carrierId: carrier.id, validFrom: '2026-01-01' });
  const rate = (validFrom, validTo, amountMinor) => portal.rates.create(planner, { contractId: contract.id, mode: 'road', validFrom, validTo, amountMinor, currency: 'EUR' });
  rate('2026-01-01', '2026-06-30', 41000);
  const summer = rate('2026-06-01', null, 43500);
  assert.deepEqual(portal.rates.applicable(guest, contract.id, 'road', '2026-06-15').map((item) => item.amountMinor), [43500, 41000]);
  assert.deepEqual(portal.rates.applicable(guest, contract.id, 'rail', '2026-06-15'), []);
  assert.throws(() => portal.contracts.remove(lead, contract.id, 1), code('IN_USE'));
  assert.equal(portal.rates.update(planner, summer.id, 1, { amountMinor: 43500 }).version, 1);
});

test('equipment stands in a zone of its own depot', () => {
  const { portal, depot } = seeded();
  const other = portal.depots.create(admin, { name: 'Busan South', code: 'PUS02', city: 'Busan' });
  const chilled = portal.zones.create(planner, { name: 'Chilled A', depotId: depot.id, kind: 'chilled', capacity: 120 });
  const elsewhere = portal.zones.create(planner, { name: 'Ambient 1', depotId: other.id, kind: 'ambient', capacity: 800 });
  const truck = portal.equipment.create(planner, { serial: 'fl200417', depotId: depot.id, zoneId: chilled.id, type: 'forklift' });
  assert.equal(truck.status, 'inService');
  assert.throws(() => portal.equipment.update(planner, truck.id, 1, { zoneId: elsewhere.id }), code('REFERENCE_MISMATCH'));
  assert.throws(() => portal.zones.remove(lead, chilled.id, 1), code('IN_USE'));
  assert.throws(() => portal.zones.update(planner, chilled.id, 1, { depotId: other.id }), code('IN_USE'));
  assert.equal(portal.zones.update(planner, chilled.id, 1, { capacity: 140 }).version, 2);
  assert.equal(portal.equipment.ground(planner, truck.id, 1).status, 'maintenance');
});

test('closures tell whether a depot takes freight', () => {
  const { portal, depot } = seeded();
  portal.closures.create(planner, { depotId: depot.id, validFrom: '2026-05-01', validTo: '2026-05-03', notes: ' Stocktaking ' });
  assert.equal(portal.closures.closedOn(guest, depot.id, '2026-05-03'), true);
  assert.equal(portal.closures.closedOn(guest, depot.id, '2026-05-04'), false);
  assert.equal(portal.closures.list(guest).items[0].notes, 'Stocktaking');
  const gate = portal.gates.create(planner, { name: 'Gate 2', depotId: depot.id, direction: 'both' });
  portal.closures.create(planner, { depotId: depot.id, gateId: gate.id, validFrom: '2026-06-10', validTo: '2026-06-12', notes: 'Barrier replaced' });
  assert.equal(portal.closures.closedOn(guest, depot.id, '2026-06-11'), false);
  assert.equal(portal.closures.list(guest, { gateId: gate.id, activeOn: '2026-06-11' }).total, 1);
});

test('contacts can be found by tag', () => {
  const { portal, carrier } = seeded();
  portal.contacts.create(planner, { name: 'Lee Ha-eun', email: 'Haeun.Lee@Example.test', carrierId: carrier.id, role: 'operations', tags: ['Night-Desk'] });
  portal.contacts.create(planner, { name: 'Park Jun', email: 'jun@example.test', role: 'billing' });
  const found = portal.contacts.list(guest, { tag: 'night-desk' });
  assert.equal(found.total, 1);
  assert.equal(found.items[0].email, 'haeun.lee@example.test');
  assert.equal(portal.contacts.list(guest, { carrierId: carrier.id, role: 'billing' }).total, 0);
});

test('changes leave a trail and are announced', () => {
  const clock = steppingClock('2026-03-02T08:00:00.000Z', 60000);
  const { portal, customer } = seeded(clock);
  const heard = [];
  const stop = portal.events.subscribe((event) => heard.push(event));
  const held = portal.customers.hold(planner, customer.id, 1);
  portal.customers.update(planner, customer.id, 2, { tags: ['key-account'] });
  stop();
  portal.customers.release(planner, customer.id, 3);
  assert.deepEqual(heard.map((event) => event.topic), ['customer.held', 'customer.updated']);
  assert.equal(heard[0].record.status, 'onHold');
  const trail = portal.audit.entries({ kind: 'customer', id: customer.id });
  assert.deepEqual(trail.map((entry) => [entry.action, entry.version, entry.actorId]), [
    ['create', 1, 'u-admin'], ['hold', 2, 'u-planner'], ['update', 3, 'u-planner'], ['release', 4, 'u-planner'],
  ]);
  assert.equal(trail[1].at, held.updatedAt);
  assert.deepEqual(trail[1].changes, { status: { from: 'active', to: 'onHold' } });
  assert.deepEqual(trail[2].changes, { tags: { from: [], to: ['key-account'] } });
});

test('a retried creation does not make a second record', () => {
  const { portal, depot } = seeded();
  const input = { name: 'Gate 4', depotId: depot.id, direction: 'inbound' };
  const gate = portal.gates.create(planner, input, { idempotencyKey: 'req-7f3a' });
  assert.deepEqual(portal.gates.create(planner, input, { idempotencyKey: 'req-7f3a' }), gate);
  assert.equal(portal.gates.list(guest).total, 1);
  assert.throws(() => portal.gates.create(planner, { ...input, name: 'Gate 5' }, { idempotencyKey: 'req-7f3a' }), code('IDEMPOTENCY_MISMATCH'));
});

test('lists come in pages', () => {
  const { portal, carrier } = seeded();
  for (let i = 1; i <= 7; i += 1) {
    portal.certificates.create(planner, { carrierId: carrier.id, type: i % 2 ? 'insurance' : 'customs', issuer: `Issuer ${i}`, validFrom: `2026-0${1 + (i % 3)}-01` });
  }
  const first = portal.certificates.list(guest, { limit: 3, sort: 'validFrom', order: 'desc' });
  assert.deepEqual(first.items.map((item) => item.id), ['cer-000002', 'cer-000005', 'cer-000001']);
  assert.equal(first.total, 7);
  const second = portal.certificates.list(guest, { limit: 3, sort: 'validFrom', order: 'desc', cursor: first.nextCursor });
  assert.deepEqual(second.items.map((item) => item.id), ['cer-000004', 'cer-000007', 'cer-000003']);
  assert.equal(portal.certificates.list(guest, { type: 'customs' }).total, 3);
  assert.throws(() => portal.certificates.list(guest, { limit: 0 }), code('INVALID_LIMIT'));
});

test('the overview counts what is there', () => {
  const { portal, carrier, customer } = seeded();
  portal.customers.hold(planner, customer.id, 1);
  portal.carriers.remove(lead, carrier.id, 1);
  const overview = portal.overview(guest);
  assert.deepEqual(overview.carriers, { live: 0, deleted: 1 });
  assert.deepEqual(overview.customers, { live: 1, deleted: 0, byStatus: { active: 0, onHold: 1, closed: 0 } });
  assert.deepEqual(overview.depots, { live: 1, deleted: 0 });
});

test('the reminder list shows what runs out', () => {
  const { portal, carrier, customer } = seeded();
  const contract = portal.contracts.create(planner, { number: 'C2026010', customerId: customer.id, carrierId: carrier.id, validFrom: '2026-01-01', validTo: '2026-03-20' });
  portal.contracts.create(planner, { number: 'C2026011', customerId: customer.id, carrierId: carrier.id, validFrom: '2026-01-01' });
  const insurance = portal.certificates.create(planner, { carrierId: carrier.id, type: 'insurance', issuer: 'Hanseatic Mutual', validFrom: '2025-03-11', validTo: '2026-03-10' });
  portal.certificates.create(planner, { carrierId: carrier.id, type: 'customs', issuer: 'Customs Service', validFrom: '2025-01-01', validTo: '2026-04-30' });
  assert.deepEqual(portal.expiring(guest, { from: '2026-03-02', days: 30 }), [
    { kind: 'certificate', id: insurance.id, validTo: '2026-03-10' },
    { kind: 'contract', id: contract.id, validTo: '2026-03-20' },
  ]);
  assert.deepEqual(portal.expiring(guest, { from: '2026-03-11', days: 9 }), []);
  assert.throws(() => portal.expiring(guest, { from: 'today' }), code('INVALID_FROM'));
});

test('tags in use', () => {
  const { portal, carrier, customer } = seeded();
  portal.carriers.update(planner, carrier.id, 1, { tags: ['reefer', 'adr'] });
  portal.customers.update(planner, customer.id, 1, { tags: ['Reefer'] });
  const van = portal.vehicles.create(planner, { plate: '77BA-0001', carrierId: carrier.id, type: 'van', tags: ['reefer'] });
  portal.vehicles.remove(lead, van.id, 1);
  assert.deepEqual(portal.tags(guest), [
    { tag: 'adr', total: 1, uses: { carriers: 1 } },
    { tag: 'reefer', total: 2, uses: { carriers: 1, customers: 1 } },
  ]);
});

test('a portal can be moved', () => {
  const { portal, carrier, depot } = seeded();
  portal.vehicles.create(planner, { plate: '56DA-1122', carrierId: carrier.id, depotId: depot.id, type: 'tractor' });
  assert.throws(() => portal.snapshot.export(lead), code('FORBIDDEN'));
  const snapshot = portal.snapshot.export(admin);
  const copy = createPortal({ clock: fixedClock('2026-04-01T00:00:00.000Z') });
  copy.snapshot.import(admin, snapshot);
  assert.deepEqual(copy.vehicles.get(guest, 'veh-000001'), portal.vehicles.get(guest, 'veh-000001'));
  assert.equal(copy.carriers.create(planner, { name: 'Second Wind', scac: 'SEWI' }).id, 'car-000002');
  assert.throws(() => copy.snapshot.import(admin, snapshot), code('NOT_EMPTY'));
});
