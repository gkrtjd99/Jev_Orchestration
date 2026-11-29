// Argument checks shared by the figures subsystem. A wrong kind of argument is a programming error
// and is reported with a plain TypeError, before anything else is looked at.

/** A figure has to be a number (any number: NaN and the infinities are figures too). */
export function figure(value) {
  if (typeof value !== 'number') throw new TypeError('A figure must be a number');
  return value;
}

/** A count of digits or a radix: a number, or left out. */
export function optionalCount(value) {
  if (value !== undefined && typeof value !== 'number') throw new TypeError('A count must be a number when it is given');
  return value;
}

/** Text to read a figure from. */
export function text(value) {
  if (typeof value !== 'string') throw new TypeError('Text is required');
  return value;
}

/** A list of figures. */
export function figures(values) {
  if (!Array.isArray(values)) throw new TypeError('A list of figures is required');
  for (const value of values) figure(value);
  return values;
}

/** A tally: a BigInt, or a whole number that a double holds exactly. */
export function tally(value) {
  if (typeof value !== 'bigint') figure(value);
  return value;
}
