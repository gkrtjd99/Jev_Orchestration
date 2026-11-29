// Where a path leads from a known place, and whether it stays inside a folder.
//
// Nothing here looks at the current directory of the process. Every function starts from a fully
// qualified path that the caller hands in, because the same call has to give the same answer on
// the job host, on a developer's laptop and in the nightly batch.
import { ValidationError } from '../util/errors.mjs';
import { flavour, requireList, requireQualified } from './style.mjs';

/**
 * On Windows a part like `D:folder` means "folder in whatever the current directory of drive D is".
 * That is only known for the drive the base is on, where it is the base itself.
 */
function refuseForeignDrives(base, parts, style) {
  if (style !== 'windows') return;
  const paths = flavour(style);
  const home = paths.parse(base).root.slice(0, 2).toLowerCase();
  for (const part of parts) {
    if (typeof part !== 'string') continue;
    const root = paths.parse(part).root;
    if (root.length === 2 && root[1] === ':' && root.toLowerCase() !== home) {
      throw new ValidationError('FOREIGN_DRIVE', `A path relative to another drive cannot be followed: ${part}`);
    }
  }
}

/**
 * The fully qualified path that `parts` lead to, starting from `base`. A rooted part starts over.
 *
 *   locate('/exports/dhl', ['../ups', 'manifest.csv'], 'posix')   -> '/exports/ups/manifest.csv'
 *   locate('S:\\scans', ['2024', '\\inbox'], 'windows')           -> 'S:\\inbox'
 *
 * Throws ValidationError: BAD_BASE (base not fully qualified), BAD_PARTS (not a list),
 * FOREIGN_DRIVE (a part relative to a drive the base is not on).
 */
export function locate(base, parts, style) {
  const paths = flavour(style);
  requireQualified(base, style);
  requireList(parts, 'BAD_PARTS');
  refuseForeignDrives(base, parts, style);
  return paths.resolve(base, ...parts);
}

/**
 * How to get from one fully qualified path to another ('' when they are the same place). When
 * there is no way (another drive, another server), the result is the target itself.
 *
 *   relativePath('/exports/dhl/2024', '/exports/ups/in.csv', 'posix')  -> '../../ups/in.csv'
 *
 * Throws ValidationError BAD_BASE when either path is not fully qualified.
 */
export function relativePath(from, to, style) {
  const paths = flavour(style);
  requireQualified(from, style);
  requireQualified(to, style);
  return paths.relative(from, to);
}

function below(paths, folder, path) {
  const way = paths.relative(folder, path);
  return way !== '' && way !== '..' && !way.startsWith(`..${paths.sep}`) && !paths.isAbsolute(way);
}

/**
 * Whether `path` lies somewhere below `folder` (the folder itself does not).
 * Throws ValidationError BAD_BASE when either is not fully qualified.
 */
export function isInside(folder, path, style) {
  const paths = flavour(style);
  requireQualified(folder, style);
  requireQualified(path, style);
  return below(paths, folder, path);
}

/**
 * How many folders `path` lies below `folder`: 0 for the folder itself, 1 for something directly
 * in it, -1 when it is not inside.
 */
export function depthBelow(folder, path, style) {
  const paths = flavour(style);
  requireQualified(folder, style);
  requireQualified(path, style);
  const way = paths.relative(folder, path);
  if (way === '') return 0;
  return below(paths, folder, path) ? way.split(paths.sep).length : -1;
}

/**
 * Follows a path that came from outside (an upload name, a column of a carrier file) from `root`
 * and gives the place it leads to, provided that place is the root or inside it.
 *
 *   confine('/exports/dhl', 'in/../out/a.csv', 'posix')   -> '/exports/dhl/out/a.csv'
 *   confine('/exports/dhl', '../ups/a.csv', 'posix')      -> ValidationError OUTSIDE_ROOT
 *
 * Throws ValidationError: BAD_BASE, FOREIGN_DRIVE as locate does, OUTSIDE_ROOT.
 */
export function confine(root, untrusted, style) {
  const paths = flavour(style);
  requireQualified(root, style);
  refuseForeignDrives(root, [untrusted], style);
  const target = paths.resolve(root, untrusted);
  if (paths.relative(root, target) !== '' && !below(paths, root, target)) {
    throw new ValidationError('OUTSIDE_ROOT', `The path leaves ${root}: ${untrusted}`);
  }
  return target;
}

/**
 * The deepest folder that all the given fully qualified paths are in or are, or null when they
 * share none (different drives or servers). Throws ValidationError BAD_LIST for anything but a
 * list with at least one path, BAD_BASE for a path that is not fully qualified.
 */
export function commonFolder(list, style) {
  const paths = flavour(style);
  if (!Array.isArray(list) || list.length === 0) throw new ValidationError('BAD_LIST', 'A list of paths is required');
  for (const path of list) requireQualified(path, style);
  let common = paths.resolve(list[0]);
  for (const path of list.slice(1)) {
    while (paths.relative(common, path) !== '' && !below(paths, common, path)) {
      const up = paths.dirname(common);
      if (up === common) return null;
      common = up;
    }
  }
  return common;
}
