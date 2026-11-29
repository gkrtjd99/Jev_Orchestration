// The service desk of the depot: parcels that wait for their recipients, what they owe, and the cash
// drawer. This module is all that callers outside the subsystem use.
import { ValidationError } from '../util/errors.mjs';
import { COMMANDS } from './commands/index.mjs';
import { findParcel, isOpen, view } from './desk.mjs';
import { minimumRole } from './limits.mjs';
import { parseRef } from './refs.mjs';
import { sectionOf } from './report.mjs';
import { readShelf } from './shelves.mjs';

export { shiftSheet } from './closing.mjs';
export { createDesk } from './desk.mjs';
export { drawerBalance } from './drawer.mjs';
export { readJournal } from './journal.mjs';
export { noticesSince } from './notices.mjs';
export { dailyReport } from './report.mjs';

/**
 * Runs a command.
 *
 * @param {object} desk a desk made by createDesk
 * @param {string} name the name of the command
 * @param {object} args its arguments, see the head of the command's file in commands/
 * @returns {object} what the command gives back, see outcome.mjs
 * @throws {ValidationError} UNKNOWN_COMMAND when there is no such command, or whatever the command
 *   has against its arguments
 */
export function execute(desk, name, args) {
  if (typeof name !== 'string' || !Object.hasOwn(COMMANDS, name)) throw new ValidationError('UNKNOWN_COMMAND', `no such command: ${String(name)}`);
  return COMMANDS[name](desk, args);
}

/**
 * The commands the desk knows, in alphabetical order, each with the lowest role that may give it and
 * the section of the day report it is counted in.
 *
 * @returns {{ name: string, role: string, section: string | null }[]}
 */
export function listCommands() {
  return Object.keys(COMMANDS).sort().map((name) => ({ name, role: minimumRole(name), section: sectionOf(name) }));
}

/**
 * A parcel as the desk has it now.
 *
 * @param {object} desk
 * @param {string} ref the reference as typed or scanned
 * @throws {NotFoundError} UNKNOWN_PARCEL
 */
export function viewParcel(desk, ref) {
  return view(findParcel(desk, parseRef(ref)));
}

/**
 * The references of the parcels on a shelf, in ascending order.
 *
 * @param {object} desk
 * @param {string} shelf the shelf code as typed or scanned
 */
export function shelfContents(desk, shelf) {
  const code = readShelf(desk, shelf);
  return [...desk.parcels.values()].filter((parcel) => isOpen(parcel) && parcel.shelf === code).map((parcel) => parcel.ref).sort();
}
