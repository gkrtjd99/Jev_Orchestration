// Assessment of a declaration: customs value, duty, excise, VAT and the processing fee.
// The steps and the shape of the result are described in docs/duty-and-taxes.md, "Assessment".
import { ValidationError } from '../util/errors.mjs';
import { paymentDueDate } from './deadlines.mjs';
import { qualifiesForDeMinimis } from './deminimis.mjs';
import { computeDuty } from './duty.mjs';
import { computeExcise } from './excise.mjs';
import { processingFee } from './fees.mjs';
import { normalizeHs } from './hs.mjs';
import { sumMoney, zeroMoney } from './money.mjs';
import { evaluatePreference } from './origin.mjs';
import { quotaDuty, quotaUnit } from './quota.mjs';
import { checkRestrictions } from './restrictions.mjs';
import { findTariff, preferentialMeasure } from './tariff.mjs';
import { dimensionOf, toBase } from './units.mjs';
import { assertValidDeclaration } from './validate.mjs';
import { valueDeclaration } from './valuation.mjs';
import { computeVat } from './vat.mjs';

/** The quantity of a line in the unit a quota is counted in. */
function quantityForQuota(line, definition) {
  const counted = dimensionOf(definition.unit) === 'mass' ? line.netWeight : line.quantity;
  const quantity = toBase(counted);
  if (quantity.unit !== quotaUnit(definition)) {
    throw new ValidationError('UNIT_MISMATCH', `line ${line.lineNo}: quota ${definition.id} is counted in ${quotaUnit(definition)}`);
  }
  return quantity;
}

/** Duty of a line under a quota, and how much of the quota the line would take. */
function dutyUnderQuota(line, customsValue, definition, state) {
  const quantity = quantityForQuota(line, definition);
  const inQuota = state.quotas.draw(definition.id, quantity).drawn;
  return {
    duty: quotaDuty(customsValue, quantity.value, inQuota, definition, state.home),
    quota: { id: definition.id, quantity: inQuota, unit: quantity.unit },
  };
}

function assessLine(line, valued, declaration, state) {
  const { schedule, date, home } = state;
  const hsCode = normalizeHs(line.hsCode);
  const customsValue = valued.customsValue;
  const preference = line.preference
    ? evaluatePreference(line.preference, { origin: line.origin, date, transhipment: declaration.transhipment ?? [] }, schedule)
    : { status: 'none' };
  const entry = findTariff(schedule, hsCode, date);
  const definition = state.quotas ? state.quotas.find(hsCode, date) : null;
  const result = { lineNo: line.lineNo, hsCode, customsValue, preference };

  if (state.deMinimis) {
    result.basis = 'deminimis';
    result.duty = zeroMoney(home);
  } else if (definition !== null) {
    const under = dutyUnderQuota(line, customsValue, definition, state);
    result.basis = 'quota';
    result.duty = under.duty;
    result.quota = under.quota;
  } else {
    const basis = { customsValue, quantity: line.quantity, netWeight: line.netWeight };
    result.basis = 'mfn';
    result.duty = computeDuty(entry.measure, basis, home);
    const preferential = preference.status === 'granted' ? preferentialMeasure(entry, line.preference.agreement) : null;
    if (preferential !== null) {
      result.basis = 'preferential';
      result.duty = computeDuty(preferential, basis, home);
    }
  }

  result.excise = computeExcise({ hsCode, customsValue, duty: result.duty }, schedule);
  result.vat = state.deMinimis
    ? zeroMoney(home)
    : computeVat({ hsCode, customsValue, duty: result.duty, excise: result.excise }, schedule);
  result.total = sumMoney([result.duty, result.excise, result.vat], home);
  return result;
}

/**
 * Assesses a declaration.
 * @param {object} declaration
 * @param {{schedule: object, rates: Array<object>, holidays?: string[], quotas?: object}} context
 *   schedule  the schedule in force
 *   rates     the exchange rate table
 *   holidays  public holidays at the office
 *   quotas    a quota ledger (see quota.mjs); without one no quota applies
 * @returns {object} the assessment, see docs/duty-and-taxes.md
 * @throws {ValidationError} INVALID_DECLARATION and the errors of the steps
 */
export function assessDeclaration(declaration, context) {
  assertValidDeclaration(declaration);
  const { schedule } = context;
  const home = schedule.currency;
  const valuation = valueDeclaration(declaration, context);
  const lines = declaration.lines.sort((a, b) => a.lineNo - b.lineNo);
  const deMinimis = qualifiesForDeMinimis(valuation.totals.customsValue, lines.map((line) => line.hsCode), schedule);
  const state = { schedule, home, date: valuation.date, deMinimis, quotas: context.quotas ?? null };

  const assessed = lines.map((line, index) => assessLine(line, valuation.lines[index], declaration, state));
  const findings = lines.flatMap((line) => checkRestrictions(line, schedule, valuation.date));
  const fee = deMinimis ? zeroMoney(home) : processingFee(valuation.totals.customsValue, lines.length, schedule);
  const totalOf = (field) => sumMoney(assessed.map((line) => line[field]), home);
  const totals = { customsValue: valuation.totals.customsValue, duty: totalOf('duty'), excise: totalOf('excise'), vat: totalOf('vat'), fee };
  totals.total = sumMoney([totals.duty, totals.excise, totals.vat, totals.fee], home);

  return {
    currency: home,
    date: valuation.date,
    dueDate: paymentDueDate(declaration.acceptedAt, schedule, context.holidays ?? []),
    deMinimis,
    lines: assessed,
    totals,
    findings,
  };
}
