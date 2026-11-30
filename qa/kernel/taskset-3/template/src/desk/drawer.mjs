// The cash drawer of the desk.
import { formatAmount } from './units.mjs';

/** How a customer can pay at the counter. Only cash goes through the drawer. */
export const PAYMENT_METHODS = Object.freeze(['cash', 'card']);

/** The part of an amount that is cash when it is paid by the given method. */
export function cashPart(method, minor) {
  return method === 'cash' ? minor : 0;
}

/**
 * What is wrong with moving cash, or null. The drawer cannot give out more than is in it and must not
 * hold more than the desk is insured for; a command that would do either is refused with the code this
 * returns and moves nothing.
 *
 * @param {object} desk
 * @param {number} delta minor units into the drawer (positive) or out of it (negative); 0 is never a problem
 * @returns {'DRAWER_SHORT' | 'DRAWER_FULL' | null}
 */
export function drawerProblem(desk, delta) {
  const after = desk.drawerMinor + delta;
  if (delta < 0 && after < 0) return 'DRAWER_SHORT';
  if (delta > 0 && after > desk.drawerMaxMinor) return 'DRAWER_FULL';
  return null;
}

/** Moves cash into (positive) or out of (negative) the drawer. Ask drawerProblem first. */
export function moveCash(desk, delta) {
  desk.drawerMinor += delta;
}

/** What is in the drawer, as text. */
export function drawerBalance(desk) {
  return formatAmount(desk.drawerMinor);
}
