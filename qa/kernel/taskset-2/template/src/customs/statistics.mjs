// Records for the trade statistics the office reports every month.
// The rules are in docs/lifecycle.md, "Trade statistics".
import { localDate, monthOf } from './dates.mjs';
import { exact, plus, toText } from './exact.mjs';
import { sumMoney } from './money.mjs';
import { toKilograms } from './units.mjs';

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A commodity code in digits brought to the ten digits of the statistical nomenclature. */
export const statisticalCode = (digits) => digits.padEnd(10, '0');

/** Net mass for the statistics: whole kilograms as a text. */
export function statisticalMass(netWeight) {
  return toText(exact(toKilograms(netWeight)), 0);
}

/**
 * The statistical records of an assessed declaration, one per line, by ascending line number.
 * @param {object} snapshot  a declaration as the register returns it, with its assessment
 * @param {object} schedule
 * @returns {Array<{month: string, hsCode: string, origin: string, netMassKg: string, value: string}>}
 */
export function statisticalRecords(snapshot, schedule) {
  const { declaration, assessment } = snapshot;
  if (assessment === undefined) return [];
  const month = monthOf(localDate(declaration.acceptedAt, schedule.utcOffsetMinutes));
  const declared = new Map(declaration.lines.map((line) => [line.lineNo, line]));
  return assessment.lines.map((line) => ({
    month,
    hsCode: statisticalCode(line.hsCode),
    origin: declared.get(line.lineNo).origin,
    netMassKg: statisticalMass(declared.get(line.lineNo).netWeight),
    value: line.customsValue,
  }));
}

/**
 * Adds up records of the same month, commodity code and origin.
 * @param {Array<object>} records
 * @param {string} currency  the home currency
 * @returns {Array<object>} one record per month, code and origin, in ascending order of these three
 */
export function mergeStatistics(records, currency) {
  const merged = new Map();
  for (const record of records) {
    const key = `${record.month}|${record.hsCode}|${record.origin}`;
    const sum = merged.get(key);
    if (sum === undefined) {
      merged.set(key, { ...record });
      continue;
    }
    sum.netMassKg = toText(plus(exact(sum.netMassKg), exact(record.netMassKg)), 0);
    sum.value = sumMoney([sum.value, record.value], currency);
  }
  return [...merged.values()].sort((a, b) => byText(a.month, b.month) || byText(a.hsCode, b.hsCode) || byText(a.origin, b.origin));
}
