// The day report that the shift leader signs: how many commands of which kind, and where the money went.
import { parseDay } from './days.mjs';
import { formatAmount } from './units.mjs';

/**
 * The section of the report each command is counted in. Every command belongs to exactly one section,
 * so the sections add up to the number of commands that were run that day.
 *
 *   stock        parcels coming in, moving and going out
 *   storage      how long parcels stay and whether they are on hold
 *   accounts     what is owed and paid on parcels
 *   till         cash carried to and from the drawer
 *   corrections  commands taken back
 */
const SECTION = Object.freeze({
  annotate: 'stock',
  bank: 'till',
  charge: 'accounts',
  dispose: 'stock',
  extend: 'storage',
  float: 'till',
  forward: 'stock',
  handover: 'stock',
  hold: 'storage',
  pay: 'accounts',
  receive: 'stock',
  relabel: 'stock',
  release: 'storage',
  relocate: 'stock',
  reweigh: 'stock',
  undo: 'corrections',
  waive: 'accounts',
});

const SECTIONS = ['stock', 'storage', 'accounts', 'till', 'corrections'];
const MONEY_FIELDS = { charged: 'chargedMinor', waived: 'waivedMinor', paid: 'paidMinor' };

/** The section a command is counted in, or null. */
export function sectionOf(command) {
  return SECTION[command] ?? null;
}

/**
 * The report of one desk day.
 *
 *   day       the day
 *   commands  how often each command was run, by name; a command over several parcels counts once
 *   sections  the same counted by section
 *   charged, waived, paid   the net change of what was charged, waived and paid on parcels, as text
 *   cash      the net change of the drawer, as text
 *   vouchers  how many vouchers were issued
 *
 * @param {object} desk
 * @param {string} day "YYYY-MM-DD", a day of the desk
 */
export function dailyReport(desk, day) {
  const wanted = parseDay(day);
  const commands = {};
  const sections = Object.fromEntries(SECTIONS.map((section) => [section, 0]));
  const money = { charged: 0, waived: 0, paid: 0 };
  const vouchers = new Set();
  let cash = 0;
  for (const entry of desk.journal) {
    if (entry.day !== wanted) continue;
    if (entry.seq === entry.group) {
      commands[entry.command] = (commands[entry.command] ?? 0) + 1;
      const section = sectionOf(entry.command);
      if (section !== null) sections[section] += 1;
    }
    for (const [name, field] of Object.entries(MONEY_FIELDS)) {
      const change = entry.changes[field];
      if (change) money[name] += change.to - (change.from ?? 0);
    }
    cash += entry.cash;
    if (entry.voucher !== null) vouchers.add(entry.voucher);
  }
  return {
    day: wanted,
    commands,
    sections,
    charged: formatAmount(money.charged),
    waived: formatAmount(money.waived),
    paid: formatAmount(money.paid),
    cash: formatAmount(cash),
    vouchers: vouchers.size,
  };
}
