// Tallies (piece counts, container counts, document serials) and the codes derived from them.
import { ValidationError } from '../util/errors.mjs';
import { figure, tally as tallyArgument, text } from './guard.mjs';

/** A tally with its thousands grouped: 1234567n -> '1,234,567'. */
export function formatTally(tally) {
  tallyArgument(tally);
  if (typeof tally === 'number' && !Number.isSafeInteger(tally)) throw new ValidationError('NOT_A_TALLY', 'Not a whole number');
  const negative = tally < 0;
  const digits = (negative ? -tally : tally).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return negative ? `-${grouped}` : grouped;
}

/**
 * The check character of a document reference (letters and digits): every character counts with
 * its value in base 36, characters at even positions three times, and the sum modulo 36 is written
 * as one upper-case base-36 digit.
 */
export function checkCharacter(reference) {
  const upper = text(reference).toUpperCase();
  if (!/^[0-9A-Z]+$/.test(upper)) throw new ValidationError('BAD_REFERENCE', 'A reference is made of letters and digits');
  let sum = 0;
  for (let index = 0; index < upper.length; index += 1) {
    sum += parseInt(upper[index], 36) * (index % 2 === 0 ? 3 : 1);
  }
  return (sum % 36).toString(36).toUpperCase();
}

/** The code of a storage bay: row and tier in base 36, two characters each, 'R' + row + 'T' + tier. */
export function bayCode(row, tier) {
  figure(row);
  figure(tier);
  for (const part of [row, tier]) {
    if (!Number.isInteger(part) || part < 0 || part > 1295) throw new ValidationError('BAD_BAY', 'Rows and tiers run from 0 to 1295');
  }
  return `R${row.toString(36).padStart(2, '0')}T${tier.toString(36).padStart(2, '0')}`.toUpperCase();
}

/** Row and tier of a bay code. */
export function readBayCode(code) {
  const match = /^R([0-9A-Z]{2})T([0-9A-Z]{2})$/.exec(text(code));
  if (!match) throw new ValidationError('BAD_BAY', 'Not a bay code');
  return { row: parseInt(match[1], 36), tier: parseInt(match[2], 36) };
}
