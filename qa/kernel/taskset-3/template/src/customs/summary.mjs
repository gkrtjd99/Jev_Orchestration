// Monthly statement of what the office assessed. See docs/lifecycle.md, "Monthly statement".
import { monthOf } from './dates.mjs';
import { sumMoney, zeroMoney } from './money.mjs';

const COUNTED = new Set(['assessed', 'paid', 'released']);
const TOTALS = ['customsValue', 'duty', 'excise', 'vat', 'fee', 'total'];

/** Adds `amounts` (field → amount) to the row of `key`, creating the row when it is the first of its key. */
function addTo(rows, key, amounts, home) {
  const row = rows.get(key) ?? Object.fromEntries(Object.keys(amounts).map((field) => [field, zeroMoney(home)]));
  for (const [field, amount] of Object.entries(amounts)) row[field] = sumMoney([row[field], amount], home);
  rows.set(key, row);
}

/**
 * The statement of a month.
 * @param {Array<object>} snapshots  declarations as the register returns them (registry.list())
 * @param {string} month             "YYYY-MM"
 * @param {object} schedule
 * @returns {{
 *   month: string, count: number,
 *   totals: {customsValue: string, duty: string, excise: string, vat: string, fee: string, total: string},
 *   byChapter: Array<{chapter: string, customsValue: string, duty: string}>,
 *   byOrigin: Array<{origin: string, customsValue: string, duty: string}>
 * }}
 */
export function summarize(snapshots, month, schedule) {
  const home = schedule.currency;
  const counted = snapshots.filter((snapshot) => COUNTED.has(snapshot.status) && snapshot.assessment !== undefined
    && monthOf(new Date(snapshot.declaration.acceptedAt).toISOString()) === month);

  const totals = Object.fromEntries(TOTALS.map((field) => [field, zeroMoney(home)]));
  const chapters = new Map();
  const origins = new Map();
  for (const { declaration, assessment } of counted) {
    for (const field of TOTALS) totals[field] = sumMoney([totals[field], assessment.totals[field]], home);
    const originOf = new Map(declaration.lines.map((line) => [line.lineNo, line.origin]));
    for (const line of assessment.lines) {
      const amounts = { customsValue: line.customsValue, duty: line.duty };
      addTo(chapters, line.hsCode.slice(0, 2), amounts, home);
      addTo(origins, originOf.get(line.lineNo), amounts, home);
    }
  }

  const byChapter = [...chapters].map(([chapter, row]) => ({ chapter, ...row }))
    .sort((a, b) => (a.chapter < b.chapter ? -1 : a.chapter > b.chapter ? 1 : 0));
  const byOrigin = [...origins].map(([origin, row]) => ({ origin, ...row }))
    .sort((a, b) => (a.duty < b.duty ? 1 : a.duty > b.duty ? -1 : a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0));
  return { month, count: counted.length, totals, byChapter, byOrigin };
}
