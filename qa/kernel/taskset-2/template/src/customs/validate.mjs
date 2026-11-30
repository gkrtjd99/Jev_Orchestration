// Checks a declaration before anything is calculated from it.
// The fields and what is required of each are listed in docs/data-formats.md, "Declarations".
import { ValidationError } from '../util/errors.mjs';
import { isDate, isInstant } from './dates.mjs';
import { compareDecimal, exact, isDecimal, isZero } from './exact.mjs';
import { normalizeHs } from './hs.mjs';
import { isIncoterm } from './incoterms.mjs';
import { isCurrency, isMoney } from './money.mjs';
import { isMassUnit, isUnit } from './units.mjs';

const COUNTRY = /^[A-Z]{2}$/;

export const isCountry = (code) => typeof code === 'string' && COUNTRY.test(code);

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPositive = (text) => isDecimal(text) && !isZero(exact(text));

function isHsCode(code) {
  try {
    normalizeHs(code);
    return true;
  } catch {
    return false;
  }
}

const isQuantity = (quantity) => isRecord(quantity) && isDecimal(quantity.value) && isUnit(quantity.unit);
const isWeight = (weight) => isRecord(weight) && isPositive(weight.value) && isMassUnit(weight.unit);

function isPreference(claim) {
  if (!isRecord(claim) || !isText(claim.agreement)) return false;
  if (claim.certificate === undefined) return true;
  return isRecord(claim.certificate) && isText(claim.certificate.number) && isDate(claim.certificate.issuedOn);
}

const isLicence = (licence) => isRecord(licence) && isText(licence.type) && isText(licence.number) && isDate(licence.validUntil);

function chargeProblems(charge, path, problems) {
  if (charge === undefined) return;
  if (!isRecord(charge) || !isCurrency(charge.currency)) {
    problems.push({ path: `${path}.currency`, code: 'UNKNOWN_CURRENCY' });
    return;
  }
  if (!isMoney(charge.amount, charge.currency)) problems.push({ path: `${path}.amount`, code: 'INVALID_AMOUNT' });
}

function lineProblems(line, index, declaration, seen, problems) {
  const at = (field) => `lines[${index}].${field}`;
  if (!isRecord(line)) {
    problems.push({ path: `lines[${index}]`, code: 'INVALID_LINE' });
    return;
  }
  if (!Number.isInteger(line.lineNo) || line.lineNo < 1) problems.push({ path: at('lineNo'), code: 'INVALID_LINE_NO' });
  else if (seen.has(line.lineNo)) problems.push({ path: at('lineNo'), code: 'DUPLICATE_LINE_NO' });
  else seen.add(line.lineNo);
  if (!isHsCode(line.hsCode)) problems.push({ path: at('hsCode'), code: 'INVALID_HS_CODE' });
  if (!isCountry(line.origin)) problems.push({ path: at('origin'), code: 'INVALID_COUNTRY' });
  if (!isQuantity(line.quantity)) problems.push({ path: at('quantity'), code: 'INVALID_QUANTITY' });
  const netOk = isWeight(line.netWeight);
  const grossOk = isWeight(line.grossWeight);
  if (!netOk) problems.push({ path: at('netWeight'), code: 'INVALID_WEIGHT' });
  if (!grossOk) problems.push({ path: at('grossWeight'), code: 'INVALID_WEIGHT' });
  else if (netOk && compareDecimal(line.grossWeight.value, line.netWeight.value) < 0) {
    problems.push({ path: at('grossWeight'), code: 'GROSS_BELOW_NET' });
  }
  if (isCurrency(declaration.currency) && !isMoney(line.invoiceValue, declaration.currency)) {
    problems.push({ path: at('invoiceValue'), code: 'INVALID_AMOUNT' });
  }
  if (line.preference !== undefined && !isPreference(line.preference)) problems.push({ path: at('preference'), code: 'INVALID_PREFERENCE' });
  if (line.licences !== undefined && !(Array.isArray(line.licences) && line.licences.every(isLicence))) {
    problems.push({ path: at('licences'), code: 'INVALID_LICENCE' });
  }
}

/**
 * Everything that is wrong with a declaration.
 * @param {object} declaration
 * @returns {Array<{path: string, code: string}>} empty when the declaration is acceptable; otherwise every
 *   problem, in the order of the table in docs/data-formats.md, the lines in the order they are listed
 */
export function validateDeclaration(declaration) {
  const problems = [];
  if (!isRecord(declaration)) return [{ path: '', code: 'INVALID_DECLARATION' }];
  if (!isText(declaration.importerId)) problems.push({ path: 'importerId', code: 'MISSING_IMPORTER' });
  if (!isInstant(declaration.acceptedAt)) problems.push({ path: 'acceptedAt', code: 'INVALID_INSTANT' });
  if (!isDate(declaration.arrivalDate)) problems.push({ path: 'arrivalDate', code: 'INVALID_DATE' });
  if (!isIncoterm(declaration.incoterm)) problems.push({ path: 'incoterm', code: 'UNKNOWN_INCOTERM' });
  if (!isCurrency(declaration.currency)) problems.push({ path: 'currency', code: 'UNKNOWN_CURRENCY' });
  chargeProblems(declaration.freight, 'freight', problems);
  chargeProblems(declaration.insurance, 'insurance', problems);
  if (declaration.transhipment !== undefined && !(Array.isArray(declaration.transhipment) && declaration.transhipment.every(isCountry))) {
    problems.push({ path: 'transhipment', code: 'INVALID_COUNTRY' });
  }
  if (!Array.isArray(declaration.lines) || declaration.lines.length === 0) {
    problems.push({ path: 'lines', code: 'NO_LINES' });
    return problems;
  }
  const seen = new Set();
  declaration.lines.forEach((line, index) => lineProblems(line, index, declaration, seen, problems));
  return problems;
}

/**
 * Passes an acceptable declaration and refuses any other.
 * @throws {ValidationError} INVALID_DECLARATION; the error carries the problems as `problems`
 */
export function assertValidDeclaration(declaration) {
  const problems = validateDeclaration(declaration);
  if (problems.length > 0) {
    const error = new ValidationError('INVALID_DECLARATION', `the declaration has ${problems.length} problem(s), the first at ${problems[0].path}`);
    error.problems = problems;
    throw error;
  }
  return declaration;
}
