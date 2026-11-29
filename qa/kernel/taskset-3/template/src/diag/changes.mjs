// What changed between two versions of a record, as text.
import { inspect } from 'node:util';
import { fixedOptions } from './options.mjs';

/**
 * The two values, one entry per line, as a line-by-line comparison: lines both have in common at
 * the start and at the end are prefixed with two spaces, the lines only the old value has with
 * '- ' and the lines only the new value has with '+ '.
 *
 *   renderChange({ dock: 7, state: 'open' }, { dock: 7, state: 'closed' })
 *   -> "  {\n    dock: 7,\n-   state: 'open'\n+   state: 'closed'\n  }"
 *
 * `options` as in options.mjs (compact is always false). Throws ValidationError BAD_OPTION.
 */
export function renderChange(before, after, options = {}) {
  const checked = fixedOptions(options, { compact: false });
  const old = inspect(before, checked).split('\n');
  const now = inspect(after, checked).split('\n');
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) head += 1;
  let tail = 0;
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1;
  return [
    ...old.slice(0, head).map((line) => `  ${line}`),
    ...old.slice(head, old.length - tail).map((line) => `- ${line}`),
    ...now.slice(head, now.length - tail).map((line) => `+ ${line}`),
    ...old.slice(old.length - tail).map((line) => `  ${line}`),
  ].join('\n');
}

/** Whether two values have the same text form under the given options. Throws ValidationError BAD_OPTION. */
export function sameText(first, second, options = {}) {
  const checked = fixedOptions(options, {});
  return inspect(first, checked) === inspect(second, checked);
}
