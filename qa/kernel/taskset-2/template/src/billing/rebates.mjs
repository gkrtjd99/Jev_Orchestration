// Volume rebates paid back to customers at the end of a period.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { parsePercent } from './decimal.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireFilledList, requireList, requireRecord } from './validate.mjs';

/**
 * @typedef {object} RebateTier
 * @property {string} threshold  purchases of at least this amount earn the tier's rebate
 * @property {string} percent    rebate on all purchases of the period, as given in the agreement
 */

/**
 * The rebate a customer has earned on the purchases of a period.
 *
 * The purchases are added up. The tier that applies is the highest one whose threshold the sum has
 * reached (purchases of exactly the threshold have reached it). The rebate is that tier's percentage of
 * all purchases, not just of the part above the threshold, rounded down to the minor unit. Below the
 * first threshold there is no rebate and the percentage is '0'.
 *
 * Throws ValidationError BAD_PLAN when the thresholds do not ascend.
 *
 * @param {string[]} purchases   amounts, none negative
 * @param {RebateTier[]} tiers
 * @param {string} currency
 * @returns {{ purchased: string, percent: string, rebate: string }}  percent is the text of the tier that applied
 */
export function volumeRebate(purchases, tiers, currency) {
  const digits = currencyDigits(currency);
  let purchased = 0;
  for (const purchase of requireList(purchases, 'purchases')) purchased += toPositiveNumber(purchase, currency, 'purchase');
  const parsed = requireFilledList(tiers, 'tiers').map((tier) => {
    requireRecord(tier, 'tier');
    return { threshold: toPositiveNumber(tier.threshold, currency, 'threshold'), percent: parsePercent(tier.percent, 'rebate'), text: tier.percent };
  });
  if (parsed.some((tier, index) => index > 0 && tier.threshold <= parsed[index - 1].threshold)) {
    throw new ValidationError('BAD_PLAN', 'Rebate thresholds must ascend');
  }
  let reached = null;
  for (const tier of parsed) {
    if (purchased >= tier.threshold) reached = tier;
  }
  const rebate = reached === null ? 0 : roundTo((purchased * reached.percent) / 100, digits, 'down');
  return { purchased: toText(purchased, currency), percent: reached === null ? '0' : reached.text, rebate: toText(rebate, currency) };
}
