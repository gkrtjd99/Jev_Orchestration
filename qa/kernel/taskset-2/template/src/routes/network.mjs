// The road network the planner works on.
//
// Dispatch describes the district as a list of roads between junctions:
//
//   { id, from, to, minutes, oneWay?, maxWeightKg?, maxHeightCm?, noHazmat?, closures? }
//
//   id         unique name of the road ('R12', 'kettle-bridge')
//   from, to   the junctions it joins (any non-empty text; a junction exists once a road names it)
//   minutes    driving time, a whole number of minutes from 1 up; the same in both directions
//   oneWay     true: the road may only be driven from `from` to `to`. Otherwise both ways.
//   the postings are described in vehicle.mjs, the closures in closures.mjs
//
// buildNetwork checks the list and returns a read-only network:
//
//   network.nodes            the junction names, sorted
//   network.has(node)        whether the junction exists
//   network.road(id)         the road, or null
//   network.exitsFrom(node)  the roads that can be driven away from the junction, as
//                            [{ road, to }] sorted by road id (the order never depends on the
//                            order in which dispatch listed the roads)
import { ValidationError } from '../util/errors.mjs';
import { normalizeClosures } from './closures.mjs';
import { postedLimit } from './vehicle.mjs';

const isName = (value) => typeof value === 'string' && value.length > 0;
const byRoadId = (a, b) => (a.road.id < b.road.id ? -1 : a.road.id > b.road.id ? 1 : 0);

function normalizeRoad(raw) {
  if (raw === null || typeof raw !== 'object') throw new ValidationError('INVALID_ROAD', 'A road must be an object');
  const { id, from, to, minutes } = raw;
  if (!isName(id)) throw new ValidationError('INVALID_ROAD', 'A road needs an id');
  if (!isName(from) || !isName(to)) throw new ValidationError('INVALID_ROAD', `Road ${id}: from and to are required`);
  if (from === to) throw new ValidationError('INVALID_ROAD', `Road ${id} leads back to where it starts`);
  if (!Number.isInteger(minutes) || minutes < 1) throw new ValidationError('INVALID_ROAD', `Road ${id}: minutes must be a whole number from 1`);
  if (raw.oneWay !== undefined && typeof raw.oneWay !== 'boolean') throw new ValidationError('INVALID_ROAD', `Road ${id}: oneWay must be true or false`);
  if (raw.noHazmat !== undefined && typeof raw.noHazmat !== 'boolean') throw new ValidationError('INVALID_ROAD', `Road ${id}: noHazmat must be true or false`);
  return Object.freeze({
    id,
    from,
    to,
    minutes,
    oneWay: raw.oneWay === true,
    maxWeightKg: postedLimit(raw.maxWeightKg, id, 'maxWeightKg'),
    maxHeightCm: postedLimit(raw.maxHeightCm, id, 'maxHeightCm'),
    noHazmat: raw.noHazmat === true,
    closures: normalizeClosures(raw.closures, id),
  });
}

/**
 * Builds the network from the list of roads.
 * Throws ValidationError: INVALID_NETWORK (not a list), INVALID_ROAD (a road that breaks the rules
 * above), DUPLICATE_ROAD (two roads with the same id).
 */
export function buildNetwork(roads) {
  if (!Array.isArray(roads)) throw new ValidationError('INVALID_NETWORK', 'The roads must be a list');
  const byId = new Map();
  const exits = new Map();
  const exitsOf = (node) => {
    if (!exits.has(node)) exits.set(node, []);
    return exits.get(node);
  };
  for (const raw of roads) {
    const road = normalizeRoad(raw);
    if (byId.has(road.id)) throw new ValidationError('DUPLICATE_ROAD', `Two roads are called ${road.id}`);
    byId.set(road.id, road);
    exitsOf(road.from).push(Object.freeze({ road, to: road.to }));
    const back = exitsOf(road.to);
    if (!road.oneWay) back.push(Object.freeze({ road, to: road.from }));
  }
  for (const list of exits.values()) Object.freeze(list.sort(byRoadId));
  const none = Object.freeze([]);
  return Object.freeze({
    nodes: Object.freeze([...exits.keys()].sort()),
    has: (node) => exits.has(node),
    road: (id) => byId.get(id) ?? null,
    exitsFrom: (node) => exits.get(node) ?? none,
  });
}
