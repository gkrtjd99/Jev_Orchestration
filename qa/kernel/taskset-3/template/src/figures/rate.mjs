// Rates: freight rates per unit, percentages, exchange rates.
import { ValidationError } from '../util/errors.mjs';
import { figure, optionalCount, text } from './guard.mjs';

/** A fraction as a percentage with `places` decimals (one when left out): 0.125 -> '12.5%'. */
export function formatPercent(fraction, places = 1) {
  figure(fraction);
  return `${(fraction * 100).toFixed(optionalCount(places))}%`;
}

/** A freight rate with five significant digits: '1.2500 USD/kg'. */
export function formatRate(rate, currency, per = 'kg') {
  figure(rate);
  text(currency);
  text(per);
  return `${rate.toPrecision(5)} ${currency}/${per}`;
}

/** An exchange rate with six significant digits: '1 EUR = 1.08350 USD'. The rate has to be positive and finite. */
export function formatExchange(rate, from, to) {
  figure(rate);
  text(from);
  text(to);
  if (!(rate > 0) || rate === Infinity) throw new ValidationError('BAD_RATE', 'An exchange rate is positive and finite');
  return `1 ${from} = ${rate.toPrecision(6)} ${to}`;
}
