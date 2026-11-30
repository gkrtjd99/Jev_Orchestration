// What the desk tells the recipients of parcels. The messaging service polls noticesSince() and sends a
// text for every notice it has not sent yet.

/**
 * Commands a recipient is told about: the arrival of the parcel, everything that changes what the parcel
 * owes or what was paid on it, how long it may stay and whether it is on hold, and where it has gone.
 * What the desk does for its own housekeeping (shelf moves, corrections of the label, tags) is not the
 * recipient's business.
 */
const NOTIFIED = Object.freeze(['charge', 'dispose', 'extend', 'forward', 'handover', 'hold', 'pay', 'receive', 'release', 'waive']);

/** Whether recipients are told about a command. */
export function isNotified(command) {
  return NOTIFIED.includes(command);
}

/**
 * The notices that are due for journal entries after the given one, oldest first: one notice per parcel
 * a command changed, as { seq, ref, command, day }. When a command the recipient was told about is taken
 * back, the recipient is told about that as well.
 *
 * @param {object} desk
 * @param {number} [seq] the sequence number of the last entry the caller has dealt with; 0 for all
 */
export function noticesSince(desk, seq = 0) {
  const notices = [];
  for (const entry of desk.journal) {
    if (entry.seq <= seq || entry.ref === null) continue;
    const subject = entry.command === 'undo' ? desk.journal[entry.detail.undoes - 1].command : entry.command;
    if (isNotified(subject)) notices.push({ seq: entry.seq, ref: entry.ref, command: entry.command, day: entry.day });
  }
  return notices;
}
