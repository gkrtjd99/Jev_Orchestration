// Driving from one junction to another.
//
// earliestArrival(network, from, to, departAt, vehicle) answers: leaving `from` at the planner time
// `departAt` (minutes after midnight of the departure day, see clock.mjs), when is the vehicle at
// `to` at the earliest, and over which roads?
//
//   * Only roads the vehicle may use count (vehicle.mjs), in the direction they may be driven.
//   * A closed road may be waited for at the junction (closures.mjs); waiting counts as travel time,
//     and a detour that gets there sooner is preferred to waiting.
//   * The answer is { arriveAt, roads }: the planner time of arrival and the ids of the roads driven,
//     in order. Driving those roads one after the other, entering each as soon as it may be entered,
//     arrives at exactly `arriveAt`, and no other way arrives sooner.
//   * When the vehicle cannot get to `to` at all the answer is null.
//   * from equal to to is { arriveAt: departAt, roads: [] }.
//
// Throws ValidationError: UNKNOWN_NODE (a junction that is not in the network), INVALID_TIME
// (departAt is not a whole number of minutes from 0), INVALID_VEHICLE.
import { ValidationError } from '../util/errors.mjs';
import { entryTime } from './closures.mjs';
import { MinHeap } from './heap.mjs';
import { normalizeVehicle, permits } from './vehicle.mjs';

// Earlier arrival first; among equal arrivals the label that was found first.
const leavesFirst = (a, b) => a.at < b.at || (a.at === b.at && a.order < b.order);

export function earliestArrival(network, from, to, departAt, vehicle) {
  if (!network.has(from)) throw new ValidationError('UNKNOWN_NODE', `Unknown junction: ${String(from)}`);
  if (!network.has(to)) throw new ValidationError('UNKNOWN_NODE', `Unknown junction: ${String(to)}`);
  if (!Number.isInteger(departAt) || departAt < 0) throw new ValidationError('INVALID_TIME', 'departAt must be a whole number of minutes');
  const driver = normalizeVehicle(vehicle);
  if (from === to) return { arriveAt: departAt, roads: [] };

  // reached: the best known way to each junction so far. settled: junctions whose entry is final.
  const reached = new Map([[from, { at: departAt, road: null, from: null }]]);
  const settled = new Set();
  const queue = new MinHeap(leavesFirst);
  let order = 0;
  queue.push({ node: from, at: departAt, order });
  while (queue.size > 0) {
    const { node, at } = queue.pop();
    if (settled.has(node)) continue;
    settled.add(node);
    if (node === to) break;
    for (const exit of network.exitsFrom(node)) {
      if (settled.has(exit.to) || !permits(exit.road, driver)) continue;
      const arrive = entryTime(exit.road.closures, at) + exit.road.minutes;
      const known = reached.get(exit.to);
      if (known && known.at <= arrive) continue;
      reached.set(exit.to, { at: arrive, road: exit.road.id, from: node });
      order += 1;
      queue.push({ node: exit.to, at: arrive, order });
    }
  }
  if (!settled.has(to)) return null;

  const roads = [];
  for (let step = reached.get(to); step.road !== null; step = reached.get(step.from)) roads.push(step.road);
  roads.reverse();
  return { arriveAt: reached.get(to).at, roads };
}
