// Who may give which command, and how much money one command may move.
import { ROLES } from './desk.mjs';

/** The lowest role that may give each command. */
const MINIMUM_ROLE = Object.freeze({
  annotate: 'clerk',
  bank: 'senior',
  charge: 'clerk',
  dispose: 'supervisor',
  extend: 'clerk',
  float: 'senior',
  forward: 'clerk',
  handover: 'clerk',
  hold: 'clerk',
  pay: 'clerk',
  receive: 'clerk',
  relabel: 'clerk',
  release: 'senior',
  relocate: 'clerk',
  reweigh: 'clerk',
  undo: 'senior',
  waive: 'senior',
});

const rank = (role) => ROLES.indexOf(role);

/**
 * The lowest role that may give a command. A command nobody has ruled on is for supervisors only.
 *
 * @param {string} command
 * @returns {'clerk' | 'senior' | 'supervisor'}
 */
export function minimumRole(command) {
  return MINIMUM_ROLE[command] ?? 'supervisor';
}

/** Whether the operator's role is high enough for the command. */
export function permitted(operator, command) {
  return rank(operator.role) >= rank(minimumRole(command));
}

/**
 * Whether an amount is more than the operator may move with one command.
 *
 * The limit of a role holds whichever way the money moves and whoever it belongs to: fees put on a
 * parcel, fees let off, money taken at the counter, cash carried to or from the drawer. A command that
 * moves money for several parcels is measured by what it moves in total. Exactly the limit is allowed.
 *
 * @param {object} desk
 * @param {{ role: string }} operator
 * @param {number} minor what the command moves, in minor units, as a positive number
 */
export function overLimit(desk, operator, minor) {
  const limit = desk.limits[operator.role];
  return limit !== null && minor > limit;
}
