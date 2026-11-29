// What runs out soon: the weekly reminder list of the back office.
import { cleanDate, cleanInteger } from './fields.mjs';
import { view } from './records.mjs';

const WITH_PERIOD = [
  { kind: 'contract', plural: 'contracts' },
  { kind: 'rate', plural: 'rates' },
  { kind: 'closure', plural: 'closures' },
  { kind: 'certificate', plural: 'certificates' },
];

function addDays(day, count) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + count)).toISOString().slice(0, 10);
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function createExpiry(ctx) {
  /**
   * The live records whose period ends within `days` days counted from the day `from` (that day is the first):
   * [{ kind, id, validTo }], the earliest end first. Records without an end never run out.
   */
  return function expiring(actor, { from, days = 30 } = {}) {
    ctx.access.require(actor, 'portal:read');
    const first = cleanDate(from, 'INVALID_FROM');
    const last = addDays(first, cleanInteger(days, 'INVALID_DAYS', { min: 1, max: 366 }) - 1);
    const found = [];
    for (const { kind, plural } of WITH_PERIOD) {
      for (const row of ctx.store[plural].values()) {
        if (row.deletedAt === null && row.validTo !== null && first <= row.validTo && row.validTo <= last) {
          found.push({ kind, id: row.id, validTo: row.validTo });
        }
      }
    }
    return view(found.sort((a, b) => compare(a.validTo, b.validTo) || compare(a.id, b.id)));
  };
}
