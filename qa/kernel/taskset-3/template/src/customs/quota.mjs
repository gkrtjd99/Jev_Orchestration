// Tariff quotas: a limited quantity per calendar year that enters at a lower rate.
//
// A quota is defined by
//   { id, prefix, year, amount, unit, inQuotaPercent, outOfQuotaPercent }
//     prefix             commodity code prefix the quota covers
//     year               the calendar year (at the office) the quota is for
//     amount, unit       the size of the quota, e.g. "500" "T"
//     inQuotaPercent     ad valorem rate for the quantity inside the quota
//     outOfQuotaPercent  ad valorem rate for the rest
// A ledger keeps count of what has been drawn. It counts in the base unit of the quota's unit (KG, EA, L, M)
// and reports quantities in that unit as shortest exact decimal texts.
// The rules are in docs/duty-and-taxes.md, "Tariff quotas".
import { ConflictError, NotFoundError, ValidationError } from '../util/errors.mjs';
import { yearOf } from './dates.mjs';
import { exact, minus, order, over, percentOf, plus, smaller, times, toPlain, ZERO } from './exact.mjs';
import { mostSpecific, normalizeHs } from './hs.mjs';
import { toMoney } from './money.mjs';
import { baseUnitOf, toBase } from './units.mjs';

// Quantities drawn so far, by quota id.
const usage = new Map();

/**
 * A ledger for the given quotas. Nothing has been drawn from a new ledger.
 * @param {Array<object>} definitions
 */
export function createQuotaLedger(definitions) {
  const quotas = new Map();
  for (const definition of definitions) {
    if (quotas.has(definition.id)) throw new ValidationError('DUPLICATE_QUOTA', `quota ${definition.id} is defined twice`);
    const limit = toBase({ value: definition.amount, unit: definition.unit });
    if (!usage.has(definition.id)) usage.set(definition.id, ZERO);
    quotas.set(definition.id, {
      definition: { ...definition },
      unit: limit.unit,
      limit: exact(limit.value),
      get used() { return usage.get(definition.id); },
      set used(value) { usage.set(definition.id, value); },
    });
  }

  const need = (id) => {
    const quota = quotas.get(id);
    if (!quota) throw new NotFoundError('UNKNOWN_QUOTA', `unknown quota: ${String(id)}`);
    return quota;
  };

  const inBaseUnit = (quota, quantity) => {
    const converted = toBase(quantity);
    if (converted.unit !== quota.unit) {
      throw new ValidationError('UNIT_MISMATCH', `quota ${quota.definition.id} is counted in ${quota.unit}`);
    }
    return exact(converted.value);
  };

  return {
    /**
     * The quota for a commodity code on a date at the office: the one of that calendar year with the longest
     * prefix that covers the code. Returns a copy of its definition, or null.
     */
    find(hsCode, date) {
      const code = normalizeHs(hsCode);
      const year = yearOf(date);
      const candidates = [...quotas.values()].map((quota) => quota.definition).filter((definition) => definition.year === year);
      const found = mostSpecific(candidates, code);
      return found === null ? null : { ...found };
    },

    /** What is left of a quota, in its base unit. @throws {NotFoundError} UNKNOWN_QUOTA */
    remaining(id) {
      const quota = need(id);
      return toPlain(minus(quota.limit, quota.used));
    },

    /**
     * Takes a quantity from a quota as far as the quota reaches.
     * @param {string} id
     * @param {{value: string, unit: string}} quantity  in any unit of the quota's dimension
     * @returns {{drawn: string, excess: string}} what was taken and what did not fit, in the base unit
     */
    draw(id, quantity) {
      const quota = need(id);
      const asked = inBaseUnit(quota, quantity);
      const drawn = smaller(asked, minus(quota.limit, quota.used));
      quota.used = plus(quota.used, drawn);
      return { drawn: toPlain(drawn), excess: toPlain(minus(asked, drawn)) };
    },

    /**
     * Gives a quantity back to a quota.
     * @throws {ConflictError} QUOTA_RELEASE_EXCEEDS_USE when more is given back than was drawn
     */
    release(id, quantity) {
      const quota = need(id);
      const returned = inBaseUnit(quota, quantity);
      if (order(returned, quota.used) > 0) throw new ConflictError('QUOTA_RELEASE_EXCEEDS_USE', `quota ${id}: more released than drawn`);
      quota.used = minus(quota.used, returned);
      return toPlain(minus(quota.limit, quota.used));
    },
  };
}

/**
 * Duty of a line that falls under a quota.
 * @param {string} customsValue  of the line, in the home currency
 * @param {string} quantity      quantity of the line in the base unit of the quota
 * @param {string} inQuota       the part of that quantity that is inside the quota (0 up to `quantity`)
 * @param {object} definition    the quota
 * @param {string} currency      the home currency
 * @returns {string} an amount of the home currency
 */
export function quotaDuty(customsValue, quantity, inQuota, definition, currency) {
  const value = exact(customsValue);
  const inside = exact(toMoney(over(times(value, exact(inQuota)), exact(quantity)), currency));
  const outside = minus(value, inside);
  const dutyInside = exact(toMoney(percentOf(inside, exact(definition.inQuotaPercent)), currency, 'down'));
  const dutyOutside = exact(toMoney(percentOf(outside, exact(definition.outOfQuotaPercent)), currency, 'down'));
  return toMoney(plus(dutyInside, dutyOutside), currency);
}

/** The base unit a quota is counted in. */
export const quotaUnit = (definition) => baseUnitOf(definition.unit);
