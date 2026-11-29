// The processing fee of a declaration.
//
// schedule.fees = { ratePercent, minimum, maximum, includedLines, perExtraLine }
//   ratePercent    percentage of the total customs value
//   minimum        least amount of the percentage fee
//   maximum        greatest amount of the percentage fee
//   includedLines  number of lines the percentage fee covers
//   perExtraLine   charge for every line beyond those
// The rules are in docs/duty-and-taxes.md, "Processing fee".
import { exact, fromInteger, larger, percentOf, plus, smaller, times, toText } from './exact.mjs';
import { toMoney } from './money.mjs';

/**
 * The processing fee.
 * @param {string} totalCustomsValue  customs value of all lines together, in the home currency
 * @param {number} lineCount          number of lines of the declaration
 * @param {object} schedule
 * @returns {string} an amount of the home currency
 */
export function processingFee(totalCustomsValue, lineCount, schedule) {
  const { ratePercent, minimum, maximum, includedLines, perExtraLine } = schedule.fees;
  const home = schedule.currency;
  const byValue = exact(toText(percentOf(exact(totalCustomsValue), exact(ratePercent)), 0));
  const extraLines = Math.max(0, lineCount - includedLines);
  const withLines = plus(byValue, times(exact(perExtraLine), fromInteger(extraLines)));
  return toMoney(smaller(larger(withLines, exact(minimum)), exact(maximum)), home);
}
