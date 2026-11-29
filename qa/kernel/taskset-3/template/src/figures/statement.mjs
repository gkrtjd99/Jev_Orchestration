// Lines of a printed statement: a label, leader dots, the amount at the right edge.
import { ValidationError } from '../util/errors.mjs';
import { figure, figures, text } from './guard.mjs';
import { formatAmount } from './money.mjs';

/** One statement line of `width` characters (48 when left out); a line that does not fit is not cut. */
export function statementLine(label, amount, currency, width = 48) {
  text(label);
  figure(amount);
  figure(width);
  if (!Number.isInteger(width) || width < 8 || width > 200) throw new ValidationError('BAD_WIDTH', 'A statement line is 8 to 200 characters wide');
  const printed = formatAmount(amount, currency, 'accounting');
  const room = width - label.length - printed.length;
  return room < 2 ? `${label} ${printed}` : `${label} ${'.'.repeat(room - 2)} ${printed}`;
}

/** The closing line of a statement: the amounts added up in order. */
export function statementTotal(amounts, currency, width = 48) {
  figures(amounts);
  return statementLine('TOTAL', amounts.reduce((sum, amount) => sum + amount, 0), currency, width);
}
