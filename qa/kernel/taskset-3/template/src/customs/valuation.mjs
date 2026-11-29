// Customs value of the lines of a declaration. The rules are in docs/valuation.md.
import { ValidationError } from '../util/errors.mjs';
import { apportion } from './apportion.mjs';
import { convert } from './currency.mjs';
import { localDate } from './dates.mjs';
import { exact, percentOf } from './exact.mjs';
import { additionsFor } from './incoterms.mjs';
import { sumMoney, toMoney, zeroMoney } from './money.mjs';
import { toKilograms } from './units.mjs';

/**
 * Insurance for a consignment whose insurance has to be added but was not declared.
 * @param {string} invoiceTotal  invoice values of all lines, in the home currency
 * @param {string} freightTotal  freight added to the consignment, in the home currency ("0" when none is added)
 * @param {object} schedule
 * @returns {string} an amount of the home currency
 */
export function deemedInsurance(invoiceTotal, freightTotal, schedule) {
  const insured = exact(invoiceTotal);
  return toMoney(percentOf(insured, exact(schedule.valuation.deemedInsurancePercent)), schedule.currency);
}

/**
 * Values a declaration.
 * @param {object} declaration
 * @param {{schedule: object, rates: Array<object>}} context
 * @returns {{
 *   currency: string, date: string,
 *   lines: Array<{lineNo: number, invoiceValue: string, freight: string, insurance: string, customsValue: string}>,
 *   totals: {invoiceValue: string, freight: string, insurance: string, customsValue: string}
 * }} amounts of the home currency; `date` is the date of acceptance at the office; lines by ascending lineNo
 * @throws {ValidationError} MISSING_FREIGHT when freight has to be added and none is declared
 */
export function valueDeclaration(declaration, context) {
  const { schedule, rates } = context;
  const home = schedule.currency;
  const date = localDate(declaration.acceptedAt, schedule.utcOffsetMinutes);
  const toHome = (amount, currency) => convert(amount, currency, date, rates, home);
  const lines = [...declaration.lines].sort((a, b) => a.lineNo - b.lineNo);
  const additions = additionsFor(declaration.incoterm);

  const invoiceValues = lines.map((line) => toHome(line.invoiceValue, declaration.currency));
  const invoiceTotal = sumMoney(invoiceValues, home);

  let freightTotal = zeroMoney(home);
  if (additions.freight) {
    if (!declaration.freight) throw new ValidationError('MISSING_FREIGHT', `freight must be declared under ${declaration.incoterm}`);
    freightTotal = toHome(declaration.freight.amount, declaration.freight.currency);
  }
  const freight = apportion(freightTotal, lines.map((line) => toKilograms(line.netWeight)), home);

  let insuranceTotal = zeroMoney(home);
  if (additions.insurance) {
    insuranceTotal = declaration.insurance
      ? toHome(declaration.insurance.amount, declaration.insurance.currency)
      : deemedInsurance(invoiceTotal, freightTotal, schedule);
  }
  const insurance = apportion(insuranceTotal, invoiceValues, home);

  const valued = lines.map((line, index) => ({
    lineNo: line.lineNo,
    invoiceValue: invoiceValues[index],
    freight: freight[index],
    insurance: insurance[index],
    customsValue: sumMoney([invoiceValues[index], freight[index], insurance[index]], home),
  }));
  return {
    currency: home,
    date,
    lines: valued,
    totals: {
      invoiceValue: invoiceTotal,
      freight: freightTotal,
      insurance: insuranceTotal,
      customsValue: sumMoney(valued.map((line) => line.customsValue), home),
    },
  };
}
