// Shell-style patterns over paths: which files a pick-up job takes, which queue a file goes to.
//
//   *      any run of characters within one segment (not a leading dot)
//   ?      one character within a segment
//   **     any number of whole segments
//   [a-c]  one of a set of characters, [!a-c] one that is not in the set
//   {a,b}  either of the alternatives, {1..3} each of a run of numbers
//
// This is the pattern language of the platform's own matcher, and the answers are the platform's.
import { ValidationError } from '../util/errors.mjs';
import { flavour, requireList } from './style.mjs';

// Whether a path matches a pattern.
//
//   matchesPattern('/exports/dhl/2024/03/07/manifest.csv', '/exports/*/2024/**/*.csv', 'posix')  -> true
//   matchesPattern('S:\\scans\\2024\\a.tif', 's:/scans/*/*.tif', 'windows')                      -> true
export function matchesPattern(path, pattern, style) {
  return flavour(style).matchesGlob(path, pattern);
}

/**
 * The paths that match at least one of the `include` patterns and none of the `exclude` patterns,
 * in the order given. Throws ValidationError BAD_LIST when one of the three is not a list.
 */
export function selectPaths(list, include, exclude, style) {
  const paths = flavour(style);
  requireList(list, 'BAD_LIST');
  requireList(include, 'BAD_LIST');
  requireList(exclude, 'BAD_LIST');
  const matches = (path) => (pattern) => paths.matchesGlob(path, pattern);
  return list.filter((path) => include.some(matches(path)) && !exclude.some(matches(path)));
}

/**
 * The queue a file goes to: that of the first rule ({ pattern, queue }) whose pattern the path
 * matches, or null. Throws ValidationError BAD_RULES when `rules` is not a list of such rules.
 */
export function routeFile(path, rules, style) {
  const paths = flavour(style);
  requireList(rules, 'BAD_RULES');
  for (const rule of rules) {
    if (rule === null || typeof rule !== 'object' || typeof rule.queue !== 'string') throw new ValidationError('BAD_RULES', 'A rule is { pattern, queue }');
  }
  for (const rule of rules) if (paths.matchesGlob(path, rule.pattern)) return rule.queue;
  return null;
}
