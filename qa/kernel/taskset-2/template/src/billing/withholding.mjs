// Tax withheld at source from what a supplier or agent is paid.
import { currencyDigits } from './currencies.mjs';
import { parsePercent } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';

/**
 * Splits a payout into the part withheld for the tax office and the part paid out.
 *
 * The withheld part is amount x rate / 100 rounded with mode `floor`, that is toward negative infinity:
 * for a payout a fraction of a minor unit stays with the payee, and when a payout is reversed (a negative
 * amount) the reversal of the withheld part is rounded the same way, not mirrored.
 *
 * @param {string} amount    the payout; negative for a reversal
 * @param {string} rate      percentage from 0 to 100
 * @param {string} currency
 * @returns {{ withheld: string, payable: string }}  payable is amount - withheld
 */
export function withhold(amount, rate, currency) {
  const digits = currencyDigits(currency);
  const value = toNumber(amount, currency);
  const withheld = roundTo((value * parsePercent(rate, 'withholding rate')) / 100, digits, 'floor');
  return { withheld: toText(withheld, currency), payable: toText(value - withheld, currency) };
}
