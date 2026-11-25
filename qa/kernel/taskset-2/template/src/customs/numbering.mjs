// Declaration numbers. The layout and the check digit are described in docs/lifecycle.md, "Declaration numbers".
import { ConflictError, ValidationError } from '../util/errors.mjs';
import { isDate } from './dates.mjs';

const OFFICE = /^\d{3}$/;
const NUMBER = /^\d{12}$/;
const WEIGHTS = [2, 3, 4, 5, 6, 7];
const LAST_SEQUENCE = 999999;

/**
 * The check digit for the first eleven digits of a declaration number.
 * @param {string} body  eleven digits: office, year, sequence
 * @returns {string} one digit
 */
export function checkDigit(body) {
  if (!/^\d{11}$/.test(body)) throw new ValidationError('INVALID_NUMBER', `not the body of a declaration number: ${String(body)}`);
  const digits = [...body];
  const sum = digits.reduce((total, digit, index) => total + Number(digit) * WEIGHTS[index % WEIGHTS.length], 0);
  return String((11 - (sum % 11)) % 10);
}

/** True when `text` is twelve digits and the last one is the check digit of the others. */
export function isValidNumber(text) {
  return typeof text === 'string' && NUMBER.test(text) && checkDigit(text.slice(0, 11)) === text.slice(11);
}

/**
 * A source of declaration numbers for one office.
 * @param {string} officeCode  three digits
 * @returns {{next: (date: string) => string}} `next` takes the date at the office on which the number is given out
 */
export function createNumbering(officeCode) {
  if (typeof officeCode !== 'string' || !OFFICE.test(officeCode)) {
    throw new ValidationError('INVALID_OFFICE', `an office code is three digits: ${String(officeCode)}`);
  }
  let last = 0;
  return {
    next(date) {
      if (!isDate(date)) throw new ValidationError('INVALID_DATE', `not a calendar date: ${String(date)}`);
      const year = date.slice(2, 4);
      const sequence = last + 1;
      if (sequence > LAST_SEQUENCE) throw new ConflictError('SEQUENCE_EXHAUSTED', `office ${officeCode} has no numbers left for ${date.slice(0, 4)}`);
      last = sequence;
      const body = `${officeCode}${year}${String(sequence).padStart(6, '0')}`;
      return body + checkDigit(body);
    },
  };
}
