import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNetwork, earliestArrival, planRoute, describePlan, totalWaiting, totalOnTheRoad } from '../src/routes/index.mjs';
import { parseClock, formatClock } from '../src/routes/clock.mjs';

const van = { weightKg: 3200, heightCm: 260 };
const town = buildNetwork([
  { id: 'R1', from: 'DEPOT', to: 'MILL', minutes: 10 },
  { id: 'R2', from: 'MILL', to: 'QUAY', minutes: 15 },
  { id: 'R3', from: 'DEPOT', to: 'QUAY', minutes: 30 },
  { id: 'R4', from: 'QUAY', to: 'YARD', minutes: 5, oneWay: true },
  { id: 'R5', from: 'YARD', to: 'DEPOT', minutes: 40 },
]);
const code = (expected) => (error) => error.code === expected;

test('clock text is parsed and formatted', () => {
  assert.equal(parseClock('08:30'), 510);
  assert.equal(parseClock('00:00'), 0);
  assert.equal(formatClock(510), '08:30');
  assert.equal(formatClock(1470), '00:30+1');
  assert.throws(() => parseClock('24:00'), code('INVALID_TIME'));
  assert.throws(() => parseClock('8:30'), code('INVALID_TIME'));
});

test('a network lists its junctions and the roads leaving them', () => {
  assert.deepEqual(town.nodes, ['DEPOT', 'MILL', 'QUAY', 'YARD']);
  assert.deepEqual(town.exitsFrom('QUAY').map((exit) => [exit.road.id, exit.to]), [['R2', 'MILL'], ['R3', 'DEPOT'], ['R4', 'YARD']]);
  assert.deepEqual(town.exitsFrom('YARD').map((exit) => exit.road.id), ['R5']);
  assert.equal(town.road('R4').oneWay, true);
  assert.equal(town.road('R9'), null);
  assert.equal(town.has('MILL'), true);
  assert.equal(town.has('PIER'), false);
});

test('roads that break the rules are rejected', () => {
  assert.throws(() => buildNetwork('R1'), code('INVALID_NETWORK'));
  assert.throws(() => buildNetwork([{ id: 'R1', from: 'A', to: 'A', minutes: 5 }]), code('INVALID_ROAD'));
  assert.throws(() => buildNetwork([{ id: 'R1', from: 'A', to: 'B', minutes: 2.5 }]), code('INVALID_ROAD'));
  assert.throws(() => buildNetwork([{ id: 'R1', from: 'A', to: 'B', minutes: 5, maxWeightKg: -1 }]), code('INVALID_ROAD'));
  assert.throws(() => buildNetwork([{ id: 'R1', from: 'A', to: 'B', minutes: 5, closures: [{ from: '09:00', to: '09:00' }] }]), code('INVALID_ROAD'));
  assert.throws(() => buildNetwork([{ id: 'R1', from: 'A', to: 'B', minutes: 5, closures: [{ from: '00:00', to: '12:00' }, { from: '12:00', to: '00:00' }] }]), code('INVALID_ROAD'));
  assert.throws(() => buildNetwork([{ id: 'R1', from: 'A', to: 'B', minutes: 5 }, { id: 'R1', from: 'B', to: 'C', minutes: 5 }]), code('DUPLICATE_ROAD'));
});

test('the fastest way between two junctions', () => {
  assert.deepEqual(earliestArrival(town, 'DEPOT', 'QUAY', 480, van), { arriveAt: 505, roads: ['R1', 'R2'] });
  assert.deepEqual(earliestArrival(town, 'DEPOT', 'YARD', 480, van), { arriveAt: 510, roads: ['R1', 'R2', 'R4'] });
  assert.deepEqual(earliestArrival(town, 'MILL', 'MILL', 480, van), { arriveAt: 480, roads: [] });
});

test('one-way roads are only driven forwards', () => {
  assert.deepEqual(earliestArrival(town, 'YARD', 'QUAY', 600, van), { arriveAt: 665, roads: ['R5', 'R1', 'R2'] });
  const island = buildNetwork([{ id: 'ferry', from: 'SHORE', to: 'ISLE', minutes: 20, oneWay: true }]);
  assert.equal(earliestArrival(island, 'ISLE', 'SHORE', 600, van), null);
});

test('a closed road is waited for, unless the way round is quicker', () => {
  const roads = [
    { id: 'school-street', from: 'A', to: 'B', minutes: 6, closures: [{ from: '08:00', to: '08:45' }] },
    { id: 'around', from: 'A', to: 'C', minutes: 20 },
    { id: 'back', from: 'C', to: 'B', minutes: 20 },
  ];
  const network = buildNetwork(roads);
  assert.deepEqual(earliestArrival(network, 'A', 'B', parseClock('07:50'), van), { arriveAt: parseClock('07:56'), roads: ['school-street'] });
  assert.deepEqual(earliestArrival(network, 'A', 'B', parseClock('08:20'), van), { arriveAt: parseClock('08:51'), roads: ['school-street'] });
  assert.deepEqual(earliestArrival(network, 'A', 'B', parseClock('08:01'), van), { arriveAt: parseClock('08:41'), roads: ['around', 'back'] });
  assert.deepEqual(earliestArrival(network, 'A', 'B', parseClock('08:45'), van), { arriveAt: parseClock('08:51'), roads: ['school-street'] });
});

test('postings keep vehicles off a road', () => {
  const network = buildNetwork([
    { id: 'old-bridge', from: 'A', to: 'B', minutes: 5, maxWeightKg: 7500 },
    { id: 'underpass', from: 'B', to: 'C', minutes: 5, maxHeightCm: 320 },
    { id: 'reservoir', from: 'A', to: 'C', minutes: 8, noHazmat: true },
    { id: 'ring', from: 'A', to: 'C', minutes: 45 },
  ]);
  const arrive = (to, vehicle) => earliestArrival(network, 'A', to, 0, vehicle);
  assert.deepEqual(arrive('C', van), { arriveAt: 8, roads: ['reservoir'] });
  assert.deepEqual(arrive('C', { ...van, hazmat: true }), { arriveAt: 10, roads: ['old-bridge', 'underpass'] });
  assert.deepEqual(arrive('C', { weightKg: 3200, heightCm: 350, hazmat: true }), { arriveAt: 45, roads: ['ring'] });
  assert.deepEqual(arrive('B', { weightKg: 18000, heightCm: 300 }), { arriveAt: 13, roads: ['reservoir', 'underpass'] });
  assert.equal(arrive('B', { weightKg: 18000, heightCm: 350 }), null);
});

test('junctions, times and vehicles are checked', () => {
  assert.throws(() => earliestArrival(town, 'DEPOT', 'PIER', 0, van), code('UNKNOWN_NODE'));
  assert.throws(() => earliestArrival(town, 'DEPOT', 'MILL', -5, van), code('INVALID_TIME'));
  assert.throws(() => earliestArrival(town, 'DEPOT', 'MILL', 0, { weightKg: 3200 }), code('INVALID_VEHICLE'));
});

test('a plan visits the stops in the order that is back first', () => {
  const plan = planRoute(town, {
    depot: 'DEPOT',
    departAt: '08:00',
    vehicle: van,
    stops: [{ id: 'yard', node: 'YARD', serviceMinutes: 10 }, { id: 'mill', node: 'MILL', serviceMinutes: 5 }],
  });
  assert.deepEqual(plan.order, ['mill', 'yard']);
  assert.deepEqual(plan.visits, [
    { stop: 'mill', node: 'MILL', arriveAt: 490, startAt: 490, departAt: 495 },
    { stop: 'yard', node: 'YARD', arriveAt: 515, startAt: 515, departAt: 525 },
  ]);
  assert.deepEqual(plan.legs, [
    { from: 'DEPOT', to: 'MILL', departAt: 480, arriveAt: 490, roads: ['R1'] },
    { from: 'MILL', to: 'YARD', departAt: 495, arriveAt: 515, roads: ['R2', 'R4'] },
    { from: 'YARD', to: 'DEPOT', departAt: 525, arriveAt: 565, roads: ['R5'] },
  ]);
  assert.equal(plan.finishAt, 565);
});

test('a vehicle that is early waits for the window to open', () => {
  const plan = planRoute(town, {
    depot: 'DEPOT',
    departAt: '08:00',
    vehicle: van,
    stops: [{ id: 'quay', node: 'QUAY', serviceMinutes: 15, window: { from: '09:00', to: '11:00' } }],
  });
  assert.deepEqual(plan.visits, [{ stop: 'quay', node: 'QUAY', arriveAt: 505, startAt: 540, departAt: 555 }]);
  assert.equal(plan.finishAt, 580);
  assert.equal(totalWaiting(plan), 35);
  assert.equal(totalOnTheRoad(plan), 50);
});

test('a delivery comes after its pickup', () => {
  const plan = planRoute(town, {
    depot: 'DEPOT',
    departAt: '13:00',
    vehicle: van,
    stops: [{ id: 'deliver', node: 'MILL', after: ['pickup'] }, { id: 'pickup', node: 'YARD' }],
  });
  assert.deepEqual(plan.order, ['pickup', 'deliver']);
  assert.equal(plan.finishAt, parseClock('13:00') + 30 + 40 + 10 + 10);
});

test('a window that cannot be kept means there is no route', () => {
  const request = { depot: 'DEPOT', departAt: '10:00', vehicle: van, stops: [{ id: 'quay', node: 'QUAY', window: { from: '08:00', to: '10:15' } }] };
  assert.throws(() => planRoute(town, request), (error) => error.name === 'ConflictError' && error.code === 'NO_FEASIBLE_ROUTE');
});

test('requests are checked', () => {
  const base = { depot: 'DEPOT', departAt: '08:00', vehicle: van, stops: [] };
  assert.throws(() => planRoute(town, null), code('INVALID_REQUEST'));
  assert.throws(() => planRoute(town, { ...base, depot: 'PIER' }), code('UNKNOWN_NODE'));
  assert.throws(() => planRoute(town, { ...base, departAt: 'noon' }), code('INVALID_TIME'));
  assert.throws(() => planRoute(town, { ...base, stops: [{ id: 'a', node: 'PIER' }] }), code('UNKNOWN_NODE'));
  assert.throws(() => planRoute(town, { ...base, stops: [{ id: 'a', node: 'MILL', serviceMinutes: -1 }] }), code('INVALID_STOP'));
  assert.throws(() => planRoute(town, { ...base, stops: [{ id: 'a', node: 'MILL', after: ['b'] }] }), code('INVALID_STOP'));
  assert.throws(() => planRoute(town, { ...base, stops: [{ id: 'a', node: 'MILL' }, { id: 'a', node: 'QUAY' }] }), code('DUPLICATE_STOP'));
});

test('the itinerary reads like the driver sees it', () => {
  const plan = planRoute(town, {
    depot: 'DEPOT',
    departAt: '08:00',
    vehicle: van,
    stops: [{ id: 'quay', node: 'QUAY', serviceMinutes: 15, window: { from: '09:00', to: '11:00' } }],
  });
  assert.deepEqual(describePlan(plan), [
    '08:00 leave DEPOT via R1, R2',
    '08:25 arrive QUAY for quay (wait 35 min)',
    '09:15 leave QUAY via R2, R1',
    '09:40 back at DEPOT',
  ]);
});
