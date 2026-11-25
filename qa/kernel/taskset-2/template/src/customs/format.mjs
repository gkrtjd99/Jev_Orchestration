// Text output for the counter staff: amounts with thousands separators and a plain-text notice of assessment.
import { digitsOf, isMoney } from './money.mjs';
import { ValidationError } from '../util/errors.mjs';

/** "1234567.5" → "1,234,567.5": groups of three in the whole part, the decimals untouched. */
export function groupThousands(text) {
  const [whole, decimals] = text.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',');
  return decimals === undefined ? grouped : `${grouped}.${decimals}`;
}

/**
 * An amount for display: currency code, a space, the amount with thousands separators and the decimals of
 * the currency, e.g. "KRW 1,234,567" or "USD 1,250.00".
 * @throws {ValidationError} INVALID_AMOUNT
 */
export function formatAmount(amount, currency) {
  if (!isMoney(amount, currency)) throw new ValidationError('INVALID_AMOUNT', `not an amount of ${currency}: ${String(amount)}`);
  const digits = digitsOf(currency);
  const [whole, decimals = ''] = amount.split('.');
  const padded = digits === 0 ? whole : `${whole}.${decimals.padEnd(digits, '0')}`;
  return `${currency} ${groupThousands(padded)}`;
}

const HS_GROUPS = [4, 2, 4];

/** A commodity code in digits as it is printed: "8471300000" → "8471.30.0000". */
export function printHs(digits) {
  const groups = [];
  let rest = digits;
  for (const size of HS_GROUPS) {
    if (rest === '') break;
    groups.push(rest.slice(0, size));
    rest = rest.slice(size);
  }
  return groups.join('.');
}

const BASIS_LABELS = Object.freeze({
  mfn: 'general rate',
  preferential: 'preferential rate',
  quota: 'tariff quota',
  deminimis: 'low-value relief',
});

/**
 * The notice of assessment as lines of text.
 * @param {object} assessment  the result of assessDeclaration
 * @param {{number?: string}} [heading]
 * @returns {string[]}
 */
export function renderAssessment(assessment, heading = {}) {
  const money = (amount) => formatAmount(amount, assessment.currency);
  const rows = [];
  rows.push(heading.number ? `Notice of assessment ${heading.number}` : 'Notice of assessment');
  rows.push(`Accepted ${assessment.date}, payable by ${assessment.dueDate}`);
  for (const line of assessment.lines) {
    rows.push(`${String(line.lineNo).padStart(3, ' ')}  ${printHs(line.hsCode)}  ${BASIS_LABELS[line.basis]}`);
    rows.push(`     customs value ${money(line.customsValue)}`);
    rows.push(`     duty ${money(line.duty)}, excise ${money(line.excise)}, VAT ${money(line.vat)}`);
    if (line.preference.status === 'denied') rows.push(`     preference refused: ${line.preference.reason}`);
  }
  rows.push(`Customs value ${money(assessment.totals.customsValue)}`);
  rows.push(`Duty ${money(assessment.totals.duty)}`);
  rows.push(`Excise ${money(assessment.totals.excise)}`);
  rows.push(`VAT ${money(assessment.totals.vat)}`);
  rows.push(`Processing fee ${money(assessment.totals.fee)}`);
  rows.push(`Total ${money(assessment.totals.total)}`);
  for (const finding of assessment.findings) rows.push(`Line ${finding.lineNo} cannot be released: ${finding.code}`);
  return rows;
}

/**
 * The monthly statement as lines of text.
 * @param {object} statement  the result of summarize
 * @param {string} currency   the home currency
 * @returns {string[]}
 */
export function renderStatement(statement, currency) {
  const money = (amount) => formatAmount(amount, currency);
  const rows = [`Statement ${statement.month}: ${statement.count} declaration(s)`];
  rows.push(`Customs value ${money(statement.totals.customsValue)}`);
  rows.push(`Duty ${money(statement.totals.duty)}, excise ${money(statement.totals.excise)}, VAT ${money(statement.totals.vat)}`);
  rows.push(`Fees ${money(statement.totals.fee)}, total ${money(statement.totals.total)}`);
  if (statement.byChapter.length > 0) rows.push('By chapter');
  for (const row of statement.byChapter) rows.push(`  ${row.chapter}  ${money(row.customsValue)}  duty ${money(row.duty)}`);
  if (statement.byOrigin.length > 0) rows.push('By origin');
  for (const row of statement.byOrigin) rows.push(`  ${row.origin}  ${money(row.customsValue)}  duty ${money(row.duty)}`);
  return rows;
}
