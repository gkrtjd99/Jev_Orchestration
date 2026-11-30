// The driver's itinerary: a plan from planner.mjs as lines of text for the cab printout.
//
//   08:30 leave DEPOT via R1, R4
//   08:52 arrive MILL for S2 (wait 8 min)
//   09:10 leave MILL via R4
//   ...
//   11:47 back at DEPOT
//
// Times on a later day than the departure are printed with a suffix: 00:20+1.
import { formatClock } from './clock.mjs';

const via = (roads) => (roads.length > 0 ? ` via ${roads.join(', ')}` : '');

/** The itinerary lines of a plan, in the order the driver reads them. */
export function describePlan(plan) {
  const lines = [];
  plan.legs.forEach((leg, index) => {
    lines.push(`${formatClock(leg.departAt)} leave ${leg.from}${via(leg.roads)}`);
    const visit = plan.visits[index];
    if (visit === undefined) {
      lines.push(`${formatClock(leg.arriveAt)} back at ${leg.to}`);
      return;
    }
    const waited = visit.startAt - visit.arriveAt;
    lines.push(`${formatClock(visit.arriveAt)} arrive ${visit.node} for ${visit.stop}${waited > 0 ? ` (wait ${waited} min)` : ''}`);
  });
  return lines;
}

/** Minutes the vehicle spends waiting for windows to open, over the whole plan. */
export const totalWaiting = (plan) => plan.visits.reduce((sum, visit) => sum + (visit.startAt - visit.arriveAt), 0);

/** Minutes spent on the road (driving and waiting at closed roads), over the whole plan. */
export const totalOnTheRoad = (plan) => plan.legs.reduce((sum, leg) => sum + (leg.arriveAt - leg.departAt), 0);
