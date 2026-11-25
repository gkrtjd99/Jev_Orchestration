// Customs duty of one line under one measure.
//
// Kinds of measure:
//   { type: 'free' }
//   { type: 'advalorem', ratePercent }                         a percentage of the customs value
//   { type: 'specific', amount, per?, unit }                   `amount` for every `per` (default "1") `unit`
//   { type: 'compound', ratePercent, amount, per?, unit }      both parts together
//   { type: 'alternative', ratePercent, amount, per?, unit, choose? }
//                                                              one of the two parts: the higher (default) or the lower
// What a line is charged on:
//   { customsValue, quantity: { value, unit }, netWeight: { value, unit } }
// The rules are in docs/duty-and-taxes.md, "Measures".
import { ValidationError } from '../util/errors.mjs';
import { exact, over, percentOf, plus, times, toText, ZERO } from './exact.mjs';
import { toMoney } from './money.mjs';
import { assertMeasure } from './tariff.mjs';
import { dimensionOf, quantityIn } from './units.mjs';

/** The part charged on the value. */
function byValue(measure, basis) {
  return percentOf(exact(basis.customsValue), exact(measure.ratePercent));
}

/**
 * The part charged on the quantity. A measure by weight is charged on the net weight of the line, any other
 * measure on its declared quantity, which must then be a quantity of the same kind as the unit of the measure.
 */
function byQuantity(measure, basis) {
  const charged = dimensionOf(measure.unit) === 'mass' ? basis.netWeight : basis.quantity;
  return over(times(exact(measure.amount), quantityIn(charged, measure.unit)), exact(measure.per ?? '1'));
}

/**
 * The duty of a line before it is rounded.
 * @returns {{n: bigint, d: bigint}} an exact value
 * @throws {ValidationError} INVALID_MEASURE, UNIT_MISMATCH
 */
export function dutyBeforeRounding(measure, basis) {
  assertMeasure(measure);
  switch (measure.type) {
    case 'free':
      return ZERO;
    case 'advalorem':
      return byValue(measure, basis);
    case 'specific':
      return byQuantity(measure, basis);
    case 'compound':
      return plus(byValue(measure, basis), byQuantity(measure, basis));
    case 'alternative': {
      const onValue = byValue(measure, basis);
      const onQuantity = byQuantity(measure, basis);
      const valueIsHigher = toText(onValue, 4) >= toText(onQuantity, 4);
      return (measure.choose === 'lower') === valueIsHigher ? onQuantity : onValue;
    }
    default:
      throw new ValidationError('INVALID_MEASURE', 'unknown kind of measure');
  }
}

/**
 * The duty of a line under a measure, as an amount of `currency`.
 * @param {object} measure
 * @param {{customsValue: string, quantity: object, netWeight: object}} basis
 * @param {string} currency  the currency of the schedule
 * @returns {string}
 */
export function computeDuty(measure, basis, currency) {
  return toMoney(dutyBeforeRounding(measure, basis), currency);
}
