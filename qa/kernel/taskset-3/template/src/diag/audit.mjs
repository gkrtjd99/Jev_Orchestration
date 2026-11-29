// Audit lines: who did what to which record, one entry per change.
import { formatWithOptions, inspect } from 'node:util';
import { ValidationError } from '../util/errors.mjs';
import { profile } from './profiles.mjs';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * One audit line.
 *
 *   auditLine({ seq: 41, actor: 'mkim', action: 'move', subject: { pallet: 'P-9', to: 'D7' } })
 *   -> "#41 mkim move { pallet: 'P-9', to: 'D7' }"
 *
 * `seq` is a whole number, `actor` and `action` are text, `subject` is any value. When the entry
 * has `details`, they follow after ' -- ', rendered like the subject. Values are rendered with the
 * 'audit' profile, so the line stays a single line unless a value insists on line breaks (a
 * failure with a stack does).
 *
 * Throws ValidationError BAD_ENTRY.
 */
export function auditLine(entry) {
  if (!isRecord(entry) || !Number.isInteger(entry.seq) || typeof entry.actor !== 'string' || typeof entry.action !== 'string') {
    throw new ValidationError('BAD_ENTRY', 'An audit entry has seq, actor and action');
  }
  const options = profile('audit');
  const line = formatWithOptions(options, '#%d %s %s %O', entry.seq, entry.actor, entry.action, entry.subject);
  if (!Object.hasOwn(entry, 'details')) return line;
  return `${line} -- ${inspect(entry.details, options)}`;
}

/**
 * The audit lines of several entries, in order, as one text with a line break after each line.
 * Throws ValidationError BAD_ENTRY_LIST when `entries` is not a list, BAD_ENTRY.
 */
export function auditTrail(entries) {
  if (!Array.isArray(entries)) throw new ValidationError('BAD_ENTRY_LIST', 'A list of audit entries is required');
  return entries.map((entry) => `${auditLine(entry)}\n`).join('');
}
