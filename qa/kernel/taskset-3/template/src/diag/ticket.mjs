// The body of a support ticket for a failure.
import { format, inspect } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { failureHeadline } from './failures.mjs';
import { profile } from './profiles.mjs';

const indent = (text, by) => text.split('\n').map((line) => (line === '' ? line : `${by}${line}`)).join('\n');

/**
 * The text of a ticket:
 *
 *   Summary: <headline of the failure>
 *
 *   Failure:
 *     <the failure in full, 'ticket' profile, indented by two>
 *
 *   Context:
 *     <key>: <value, 'ticket' profile>        one entry per key of `context`, in the given order
 *
 * The context part is left out when `context` has no keys. A value that takes several lines
 * continues under its key, indented by four.
 *
 * Throws ValidationError BAD_CONTEXT when `context` is not a plain record.
 */
export function ticketBody(failure, context = {}) {
  if (context === null || typeof context !== 'object' || Array.isArray(context)) {
    throw new ValidationError('BAD_CONTEXT', 'The context of a ticket is a record');
  }
  const options = profile('ticket');
  const lines = [`Summary: ${failureHeadline(failure)}`, '', 'Failure:', indent(inspect(failure, options), '  ')];
  const keys = Object.keys(context);
  if (keys.length > 0) {
    lines.push('', 'Context:');
    for (const key of keys) {
      const [first, ...rest] = inspect(context[key], options).split('\n');
      lines.push(`  ${key}: ${first}`, ...rest.map((line) => `    ${line}`));
    }
  }
  return `${lines.join('\n')}\n`;
}

/**
 * The subject line of a ticket: '[<area>] <text>', where the text is a message built from the
 * remaining arguments (message.mjs), cut to 100 characters.
 *
 * Throws ValidationError BAD_AREA when `area` is not a non-empty text.
 */
export function ticketSubject(area, ...parts) {
  if (typeof area !== 'string' || area === '') throw new ValidationError('BAD_AREA', 'The area of a ticket is text');
  const text = format(...parts).replaceAll('\n', ' ');
  return `[${area}] ${text.length > 100 ? `${text.slice(0, 97)}...` : text}`;
}
