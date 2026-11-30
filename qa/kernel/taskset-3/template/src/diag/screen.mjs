// Values on the operator screens: fixed widths, short previews.
import { inspect } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { profile } from './profiles.mjs';

const isWidth = (value) => Number.isInteger(value) && value >= 20 && value <= 200;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * A value for a screen panel that is `width` characters wide ('screen' profile, lines broken for
 * that width). Throws ValidationError BAD_WIDTH unless the width is a whole number from 20 to 200.
 */
export function screenValue(value, width = 60) {
  if (!isWidth(width)) throw new ValidationError('BAD_WIDTH', 'The width of a panel is 20 to 200 characters');
  return inspect(value, profile('screen', { breakLength: width }));
}

/**
 * The rows of a detail panel: one row per key of the record, the key padded to the longest key,
 * then ' : ' and the value on one line, at most one level deep, lists cut after five entries and
 * texts after `width` characters.
 *
 *   fieldRows({ id: 'P-9', weight: 412.5, tags: ['cold', 'fragile'] })
 *   -> ["id     : 'P-9'", 'weight : 412.5', "tags   : [ 'cold', 'fragile' ]"]
 *
 * Throws ValidationError BAD_RECORD, BAD_WIDTH.
 */
export function fieldRows(record, width = 60) {
  if (!isRecord(record)) throw new ValidationError('BAD_RECORD', 'A record is required');
  if (!isWidth(width)) throw new ValidationError('BAD_WIDTH', 'The width of a panel is 20 to 200 characters');
  const options = profile('screen', { depth: 1, compact: true, breakLength: Infinity, maxArrayLength: 5, maxStringLength: width });
  const keys = Object.keys(record);
  const longest = keys.reduce((length, key) => Math.max(length, key.length), 0);
  return keys.map((key) => `${key.padEnd(longest)} : ${inspect(record[key], options)}`);
}
