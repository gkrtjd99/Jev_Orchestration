// The text that goes back to the partner after an import.

const pad = (number, width) => String(number).padStart(width, '0');

/** Grams as kilograms with three decimals and thousands separators: 1234567 -> "1,234.567". */
export function formatKilograms(grams) {
  const whole = String(Math.floor(grams / 1000)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${whole}.${pad(grams % 1000, 3)}`;
}

/** Cents as an amount with two decimals: 125050 -> "1,250.50". */
export function formatAmount(cents) {
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${whole}.${pad(cents % 100, 2)}`;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * @param {{ errors: object[], summary: object }} result what importManifest returned
 * @param {{ name?: string }} [options] the file name to mention
 * @returns {string} one line per fact, joined with "\n"
 */
export function formatReport(result, options = {}) {
  const { summary, errors } = result;
  const lines = [
    `${options.name ?? 'manifest'}: ${plural(summary.records, 'record')}, ${summary.imported} imported, ${summary.rejected} rejected`,
    `total ${formatKilograms(summary.totalWeightGrams)} kg in ${plural(summary.totalPieces, 'piece')}, declared ${formatAmount(summary.totalValueCents)}`,
  ];
  for (const error of errors) {
    lines.push(error.field === null ? `line ${error.line}: ${error.code}` : `line ${error.line}: ${error.field} ${error.code}`);
  }
  return lines.join('\n');
}
