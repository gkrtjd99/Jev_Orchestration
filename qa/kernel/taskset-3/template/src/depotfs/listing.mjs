// Lists of paths: grouped, counted, ordered, without repeats.
import { flavour, requireList } from './style.mjs';

/**
 * The paths grouped by the folder they are in, folders in the order they first appear:
 * [{ folder, names: [...] }, ...].
 */
export function groupByFolder(list, style) {
  const paths = flavour(style);
  const groups = new Map();
  for (const path of requireList(list, 'BAD_LIST')) {
    const folder = paths.dirname(path);
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(paths.basename(path));
  }
  return [...groups].map(([folder, names]) => ({ folder, names }));
}

/**
 * How many of the paths have which extension: [[extension, count], ...], extensions in lower case
 * and in alphabetical order; '' stands for paths without one.
 */
export function countByExtension(list, style) {
  const paths = flavour(style);
  const counts = new Map();
  for (const path of requireList(list, 'BAD_LIST')) {
    const extension = paths.extname(path).toLowerCase();
    counts.set(extension, (counts.get(extension) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function segmentsOf(paths, path) {
  const tidy = paths.normalize(path);
  const { root } = paths.parse(tidy);
  return [root, ...tidy.slice(root.length).split(paths.sep).filter((segment) => segment !== '')];
}

/**
 * The root and the segments of a path in its normal spelling.
 *
 *   segmentsOf('S:/scans//2024/', 'windows')  -> ['S:\\', 'scans', '2024']
 */
export function pathSegments(path, style) {
  return segmentsOf(flavour(style), path);
}

/**
 * The paths in tree order: by root, then segment by segment, a folder before what is in it.
 * Paths are compared in their normal spelling but returned as given.
 */
export function sortPaths(list, style) {
  const paths = flavour(style);
  const keyed = requireList(list, 'BAD_LIST').map((path) => ({ path, key: segmentsOf(paths, path) }));
  keyed.sort((a, b) => {
    for (let index = 0; index < a.key.length && index < b.key.length; index += 1) {
      if (a.key[index] !== b.key[index]) return a.key[index] < b.key[index] ? -1 : 1;
    }
    return a.key.length - b.key.length;
  });
  return keyed.map((entry) => entry.path);
}

/**
 * The list without paths that are another spelling of an earlier one. On Windows letter case
 * does not tell paths apart.
 */
export function uniquePaths(list, style) {
  const paths = flavour(style);
  const seen = new Set();
  return requireList(list, 'BAD_LIST').filter((path) => {
    const tidy = paths.normalize(path);
    const key = style === 'windows' ? tidy.toLowerCase() : tidy;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
