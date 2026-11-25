// The sheet the shift leader signs when the drawer is counted at the end of a desk day.
import { parseDay } from './days.mjs';
import { formatAmount } from './units.mjs';

/**
 * Commands the shift leader has to countersign: the ones by which money leaves the desk (fees let off,
 * cash out of the drawer) and the ones that take back what was done.
 */
const COUNTERSIGNED = Object.freeze(['bank', 'undo', 'waive']);

/** Whether a command has to be countersigned. */
export function needsCountersign(command) {
  return COUNTERSIGNED.includes(command);
}

/**
 * The sheet of one desk day.
 *
 *   day          the day
 *   cashIn       cash that went into the drawer, as text
 *   cashOut      cash that came out of the drawer, as text
 *   countersign  the commands to countersign in the order they were given, each as
 *                { seq, command, operator, voucher } where seq is the first journal entry of the command
 *
 * @param {object} desk
 * @param {string} day "YYYY-MM-DD", a day of the desk
 */
export function shiftSheet(desk, day) {
  const wanted = parseDay(day);
  let cashIn = 0;
  let cashOut = 0;
  const countersign = [];
  for (const entry of desk.journal) {
    if (entry.day !== wanted) continue;
    if (entry.cash > 0) cashIn += entry.cash;
    else cashOut -= entry.cash;
    if (entry.seq === entry.group && needsCountersign(entry.command)) {
      countersign.push({ seq: entry.seq, command: entry.command, operator: entry.operator, voucher: entry.voucher });
    }
  }
  return { day: wanted, cashIn: formatAmount(cashIn), cashOut: formatAmount(cashOut), countersign };
}
