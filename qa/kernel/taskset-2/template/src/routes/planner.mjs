// Multi-stop route planning.
//
// planRoute(network, request) works out in which order one vehicle visits its stops and when.
//
//   request  { depot, departAt, vehicle, stops }
//     depot     the junction the vehicle starts from and returns to
//     departAt  'HH:mm', the time it leaves the depot
//     vehicle   { weightKg, heightCm, hazmat? } (vehicle.mjs)
//     stops     up to 8 of { id, node, serviceMinutes?, window?, after? }
//       id              unique name of the stop
//       node            the junction where it is
//       serviceMinutes  time spent at the stop, a whole number from 0 (default 0)
//       window          { from: 'HH:mm', to: 'HH:mm' }, from not later than to: when service may START
//       after           ids of stops that have to be visited before this one (a pickup before its
//                       delivery)
//
// The rules:
//
//   * The vehicle leaves the depot at departAt, visits every stop exactly once and drives back to
//     the depot. Every leg is driven the fastest way that is open to the vehicle at the time the
//     leg starts (travel.mjs), so the same two junctions can be further apart at one time of day
//     than at another.
//   * Service at a stop starts on arrival. With a window it starts no earlier than `from` (a vehicle
//     that is early waits at the stop) and no later than `to`: a driver who pulls up at exactly `to`
//     is still served, one minute later is too late. Windows are times of the departure day; they
//     do not come round again after midnight.
//   * The vehicle leaves a stop serviceMinutes after service started.
//   * A stop is only visited once every stop in its `after` list has been visited.
//   * Of all orders that keep these rules, the plan is the one that is back at the depot earliest.
//     If several orders are back at the same minute, the one whose list of stop ids comes first
//     wins: the lists are compared id by id from the front, and ids are compared as plain strings
//     the way the < operator compares them. The plan therefore never depends on the order in
//     which dispatch listed the stops, and never on anything that was planned before.
//   * If no order keeps the rules, planRoute throws ConflictError NO_FEASIBLE_ROUTE.
//
// The plan (all times are planner times, see clock.mjs):
//
//   { order:    [stop id, ...]                                  the stops in visiting order
//     visits:   [{ stop, node, arriveAt, startAt, departAt }]   one per stop, in visiting order
//     legs:     [{ from, to, departAt, arriveAt, roads }]       stops + 1 legs; the last ends at the depot
//     finishAt: time back at the depot }
//
// Throws ValidationError: INVALID_REQUEST (no request, stops is not a list or has more than 8
// entries), UNKNOWN_NODE (depot or a stop's node), INVALID_TIME (departAt), INVALID_VEHICLE,
// INVALID_STOP (a stop that breaks the rules above, or an `after` entry that names no stop),
// DUPLICATE_STOP (two stops with the same id).
import { ConflictError, ValidationError } from '../util/errors.mjs';
import { parseClock } from './clock.mjs';
import { earliestArrival } from './travel.mjs';
import { normalizeVehicle } from './vehicle.mjs';

/** The most stops one request may carry. */
export const MAX_STOPS = 8;

const isName = (value) => typeof value === 'string' && value.length > 0;

function normalizeWindow(raw, stopId) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') throw new ValidationError('INVALID_STOP', `Stop ${stopId}: bad window`);
  const from = parseClock(raw.from, 'INVALID_STOP');
  const to = parseClock(raw.to, 'INVALID_STOP');
  if (from > to) throw new ValidationError('INVALID_STOP', `Stop ${stopId}: the window ends before it starts`);
  return { from, to };
}

function normalizeStop(raw, network) {
  if (raw === null || typeof raw !== 'object') throw new ValidationError('INVALID_STOP', 'A stop must be an object');
  if (!isName(raw.id)) throw new ValidationError('INVALID_STOP', 'A stop needs an id');
  if (!network.has(raw.node)) throw new ValidationError('UNKNOWN_NODE', `Stop ${raw.id}: unknown junction ${String(raw.node)}`);
  const serviceMinutes = raw.serviceMinutes ?? 0;
  if (!Number.isInteger(serviceMinutes) || serviceMinutes < 0) throw new ValidationError('INVALID_STOP', `Stop ${raw.id}: serviceMinutes must be a whole number from 0`);
  const after = raw.after ?? [];
  if (!Array.isArray(after) || !after.every(isName)) throw new ValidationError('INVALID_STOP', `Stop ${raw.id}: after must be a list of stop ids`);
  return { id: raw.id, node: raw.node, serviceMinutes, window: normalizeWindow(raw.window, raw.id), after: [...after] };
}

function normalizeRequest(network, request) {
  if (request === null || typeof request !== 'object') throw new ValidationError('INVALID_REQUEST', 'A request is required');
  if (!network.has(request.depot)) throw new ValidationError('UNKNOWN_NODE', `Unknown depot: ${String(request.depot)}`);
  const departAt = parseClock(request.departAt);
  const vehicle = normalizeVehicle(request.vehicle);
  if (!Array.isArray(request.stops) || request.stops.length > MAX_STOPS) {
    throw new ValidationError('INVALID_REQUEST', `stops must be a list of at most ${MAX_STOPS} stops`);
  }
  const stops = request.stops.map((raw) => normalizeStop(raw, network));
  const ids = new Set();
  for (const stop of stops) {
    if (ids.has(stop.id)) throw new ValidationError('DUPLICATE_STOP', `Two stops are called ${stop.id}`);
    ids.add(stop.id);
  }
  for (const stop of stops) {
    const stranger = stop.after.find((id) => !ids.has(id));
    if (stranger !== undefined) throw new ValidationError('INVALID_STOP', `Stop ${stop.id} comes after ${stranger}, which is not a stop of this request`);
  }
  return { depot: request.depot, departAt, vehicle, stops };
}

// Legs between the same two junctions are asked for again and again while the orders are tried
// out, so the way between two junctions is kept once it has been worked out.
const knownLegs = new Map();

function legBetween(network, from, to, departAt, vehicle) {
  const key = `${from}\u0000${to}`;
  if (!knownLegs.has(key)) {
    const found = earliestArrival(network, from, to, departAt, vehicle);
    knownLegs.set(key, found === null ? null : { minutes: found.arriveAt - departAt, roads: found.roads });
  }
  const known = knownLegs.get(key);
  return known === null ? null : { arriveAt: departAt + known.minutes, roads: known.roads };
}

// Tries the orders depth first and keeps the best plan found.
function search(network, job) {
  const { depot, stops } = job;
  const legTo = (from, to, departAt) => legBetween(network, from, to, departAt, job.vehicle);
  let best = null;
  const order = [];
  const visits = [];
  const legs = [];
  const visited = new Set();

  const extend = (at, time) => {
    // Nothing that is only getting later can beat a plan that is already back.
    if (best !== null && time >= best.finishAt) return;
    if (order.length === stops.length) {
      const home = legTo(at, depot, time);
      if (home === null) return;
      if (best === null || home.arriveAt < best.finishAt) {
        best = {
          order: [...order],
          visits: visits.map((visit) => ({ ...visit })),
          legs: [...legs, { from: at, to: depot, departAt: time, arriveAt: home.arriveAt, roads: [...home.roads] }],
          finishAt: home.arriveAt,
        };
      }
      return;
    }
    for (const stop of stops) {
      if (visited.has(stop.id)) continue;
      if (stop.after.length > 0 && !stop.after.some((id) => visited.has(id))) continue;
      const leg = legTo(at, stop.node, time);
      if (leg === null) continue;
      const startAt = stop.window === null ? leg.arriveAt : Math.max(leg.arriveAt, stop.window.from);
      if (stop.window !== null && startAt >= stop.window.to) continue;
      const departAt = startAt + stop.serviceMinutes;
      visited.add(stop.id);
      order.push(stop.id);
      visits.push({ stop: stop.id, node: stop.node, arriveAt: leg.arriveAt, startAt, departAt });
      legs.push({ from: at, to: stop.node, departAt: time, arriveAt: leg.arriveAt, roads: [...leg.roads] });
      extend(stop.node, departAt);
      legs.pop();
      visits.pop();
      order.pop();
      visited.delete(stop.id);
    }
  };

  extend(depot, job.departAt);
  return best;
}

export function planRoute(network, request) {
  const job = normalizeRequest(network, request);
  const plan = search(network, job);
  if (plan === null) throw new ConflictError('NO_FEASIBLE_ROUTE', 'No order of the stops keeps every window and restriction');
  return plan;
}
