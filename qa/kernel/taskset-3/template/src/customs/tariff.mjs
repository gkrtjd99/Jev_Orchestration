// The tariff of a schedule: which measure applies to a commodity code on a date.
//
// schedule.tariff is a list of entries
//   { prefix, validFrom, validTo?, measure, preferential? }
//     prefix        commodity code prefix the entry covers
//     validFrom     first date (at the office) on which the entry applies
//     validTo       last date on which it applies; left out or null when it has no end
//     measure       the duty for goods without preference (see duty.mjs for the kinds of measure)
//     preferential  { [agreement]: measure } for the trade agreements that give a preference on these goods
// The rules are in docs/duty-and-taxes.md, "Finding the tariff entry".
import { NotFoundError, ValidationError } from '../util/errors.mjs';
import { isDecimal } from './exact.mjs';
import { mostSpecific, normalizeHs } from './hs.mjs';
import { isUnit } from './units.mjs';

const KINDS = new Set(['free', 'advalorem', 'specific', 'compound', 'alternative']);

/** True when the entry applies on `date`. */
export function isValidOn(entry, date) {
  if (entry.validFrom > date) return false;
  return entry.validTo === undefined || entry.validTo === null || date < entry.validTo;
}

/**
 * The tariff entry for a commodity code on a date at the office.
 * @param {object} schedule
 * @param {string} hsCode
 * @param {string} date
 * @throws {NotFoundError} NO_TARIFF when no entry that applies on the date covers the code
 */
export function findTariff(schedule, hsCode, date) {
  const code = normalizeHs(hsCode);
  const entry = mostSpecific(schedule.tariff.filter((candidate) => isValidOn(candidate, date)), code);
  if (entry === null) throw new NotFoundError('NO_TARIFF', `no tariff entry for ${code} on ${date}`);
  return entry;
}

/** The measure an entry gives under a trade agreement, or null when it gives none. */
export function preferentialMeasure(entry, agreement) {
  const measures = entry.preferential ?? {};
  return Object.hasOwn(measures, agreement) ? measures[agreement] : null;
}

/**
 * Checks the shape of a measure.
 * @throws {ValidationError} INVALID_MEASURE
 */
export function assertMeasure(measure) {
  const fail = (why) => { throw new ValidationError('INVALID_MEASURE', why); };
  if (measure === null || typeof measure !== 'object' || !KINDS.has(measure.type)) fail('unknown kind of measure');
  const byValue = measure.type !== 'free' && measure.type !== 'specific';
  const byQuantity = measure.type !== 'free' && measure.type !== 'advalorem';
  if (byValue && !isDecimal(measure.ratePercent)) fail('ratePercent must be a decimal text');
  if (byQuantity) {
    if (!isDecimal(measure.amount)) fail('amount must be a decimal text');
    if (!isUnit(measure.unit)) fail('unit must be a known unit');
    if (measure.per !== undefined && (!isDecimal(measure.per) || Number(measure.per) === 0)) fail('per must be a decimal text above zero');
  }
  if (measure.type === 'alternative' && measure.choose !== undefined && !['higher', 'lower'].includes(measure.choose)) {
    fail('choose must be "higher" or "lower"');
  }
  return measure;
}
