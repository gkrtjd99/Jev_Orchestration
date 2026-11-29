// Credit notes: giving back part of what was invoiced.
import { currencyDigits } from './currencies.mjs';
import { parsePercent } from './decimal.mjs';
import { toNumber, toText } from './money.mjs';
import { requireFilledList, requireRecord, requireText } from './validate.mjs';

/**
 * @typedef {object} CreditedLine
 * @property {string} id      the id of the invoice line
 * @property {string} amount  what the line is credited with: the opposite sign of the invoiced amount
 */

/**
 * Credits a percentage of every line of an invoice.
 *
 * The credit of a line is minus the percentage of its amount, rounded to the nearest minor unit. A tie is
 * rounded toward positive infinity, which for the usual (positive) invoice line is the smaller credit.
 *
 * @param {{ id: string, amount: string }[]} lines   the invoiced lines
 * @param {string} percent   0 to 100
 * @param {string} currency
 * @returns {{ lines: CreditedLine[], total: string }}  total is the sum of the credited amounts
 */
export function creditNote(lines, percent, currency) {
  const digits = currencyDigits(currency);
  const share = parsePercent(percent, 'credited percentage');
  const factor = 10 ** digits;
  let total = 0;
  const credited = requireFilledList(lines, 'lines').map((line) => {
    requireRecord(line, 'line');
    const id = requireText(line.id, 'line id');
    const invoiced = toNumber(line.amount, currency);
    const credit = Math.round(Number((((-invoiced * share) / 100) * factor).toPrecision(15))) / factor;
    total += credit;
    return { id, amount: toText(credit, currency) };
  });
  return { lines: credited, total: toText(total, currency) };
}
