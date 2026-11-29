// Failures (errors and whatever else got thrown) as text.
import { format, inspect } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { profile } from './profiles.mjs';

const MAX_CAUSES = 8;

/**
 * A failure in full, as it goes into a ticket: name, message, stack and every extra field.
 * `options` are overrides on the 'ticket' profile. Throws ValidationError BAD_OPTION.
 */
export function renderFailure(failure, options = {}) {
  return inspect(failure, profile('ticket', options));
}

/**
 * The one-line headline of a failure: the first line of its text form, cut to `width` characters
 * (default 72) with '...' in place of what was cut.
 *
 * Throws ValidationError BAD_WIDTH when `width` is not a whole number of at least 10.
 */
export function failureHeadline(failure, width = 72) {
  if (!Number.isInteger(width) || width < 10) throw new ValidationError('BAD_WIDTH', 'The width is a whole number of at least 10');
  const [first] = format('%s', failure).split('\n', 1);
  return first.length > width ? `${first.slice(0, width - 3)}...` : first;
}

/**
 * The headlines of a failure and of the failures that caused it, outermost first: `cause` is
 * followed while it is an object, for at most eight steps.
 */
export function failureChain(failure) {
  const headlines = [];
  let current = failure;
  for (let step = 0; step <= MAX_CAUSES; step += 1) {
    headlines.push(failureHeadline(current));
    if (current === null || typeof current !== 'object' || current.cause === null || typeof current.cause !== 'object') break;
    current = current.cause;
  }
  return headlines;
}
