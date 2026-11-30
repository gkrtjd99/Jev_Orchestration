// Words of the legacy terminals: whole numbers in a radix, upper case, padded with zeros to a fixed
// width ('0000F3A0'). The terminals know nothing else, so a word is checked strictly both ways.
import { ValidationError } from '../util/errors.mjs';
import { figure, figures, optionalCount, text } from './guard.mjs';

/** A tally (a BigInt, or a whole number that is exact as a double) as a terminal word. */
export function terminalWord(tally, radix = 16, width = 8) {
  if (typeof tally !== 'bigint') figure(tally);
  optionalCount(radix);
  figure(width);
  if (!Number.isInteger(width) || width < 1 || width > 64) throw new ValidationError('BAD_WIDTH', 'A word is 1 to 64 characters wide');
  if (typeof tally === 'number' && !Number.isSafeInteger(tally)) throw new ValidationError('NOT_A_TALLY', 'Not a whole number');
  if (tally < 0) throw new ValidationError('NOT_A_TALLY', 'A tally is not negative');
  const digits = tally.toString(radix).toUpperCase();
  if (digits.length > width) throw new ValidationError('WORD_OVERFLOW', 'The tally does not fit the word');
  return digits.padStart(width, '0');
}

/** The tally a terminal word stands for. Anything but digits of the radix makes the word unreadable. */
export function readTerminalWord(word, radix = 16) {
  text(word);
  optionalCount(radix);
  const value = parseInt(word, radix);
  if (Number.isNaN(value) || !Number.isSafeInteger(value) || Object.is(value, -0)) throw new ValidationError('UNREADABLE_WORD', 'Not a terminal word');
  if (value.toString(radix) !== word.replace(/^0+(?=.)/, '').toLowerCase()) throw new ValidationError('UNREADABLE_WORD', 'Not a terminal word');
  return value;
}

/** A row of readings as the diagnostic screen shows it: each figure in the radix, separated by spaces. */
export function terminalDump(readings, radix = 16) {
  figures(readings);
  optionalCount(radix);
  return readings.map((reading) => reading.toString(radix)).join(' ');
}
