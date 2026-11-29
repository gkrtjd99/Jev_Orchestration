// file: links.
//
// Documents are referenced from shipments by link. For a file on the job host that is
// file:///archive/2024/a.tif; for a file on a share it is file://nas01/scans/2024/a.tif, which is
// what a workstation can open.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ValidationError } from '../util/errors.mjs';
import { flavour, requireQualified } from './style.mjs';

/**
 * The file link of a fully qualified path.
 *
 *   fileLink('/archive/2024/way bill.tif', 'posix')        -> 'file:///archive/2024/way%20bill.tif'
 *   fileLink('\\\\nas01\\scans\\2024\\a.tif', 'windows')    -> 'file://nas01/scans/2024/a.tif'
 *   fileLink('S:\\scans\\a#1.tif', 'windows')              -> 'file:///S:/scans/a%231.tif'
 *
 * Throws ValidationError BAD_BASE for a path that is not fully qualified.
 */
export function fileLink(path, style) {
  flavour(style);
  requireQualified(path, style);
  return pathToFileURL(path, { windows: style === 'windows' }).href;
}

/**
 * The path a file link points to, in the given style.
 *
 *   linkPath('file://nas01/scans/2024/a.tif', 'windows')  -> '\\\\nas01\\scans\\2024\\a.tif'
 *   linkPath('file:///archive/2024/way%20bill.tif', 'posix')  -> '/archive/2024/way bill.tif'
 *
 * Whatever the platform has against the link is thrown as it is (not a link, not a file link, a
 * host in a POSIX link, an escaped separator, a Windows link without a drive).
 */
export function linkPath(link, style) {
  flavour(style);
  return fileURLToPath(link, { windows: style === 'windows' });
}

/** The file name a file link ends in ('' for a link to a root). */
export function linkName(link, style) {
  const paths = flavour(style);
  return paths.basename(fileURLToPath(link, { windows: style === 'windows' }));
}

/**
 * Whether a file link points to something inside a fully qualified folder. A link that linkPath
 * rejects is inside nothing. Throws ValidationError BAD_BASE when the folder is not fully qualified.
 */
export function isLinkInside(link, folder, style) {
  const paths = flavour(style);
  requireQualified(folder, style);
  let path;
  try {
    path = fileURLToPath(link, { windows: style === 'windows' });
  } catch {
    return false;
  }
  if (!paths.isAbsolute(path)) return false;
  const way = paths.relative(folder, path);
  return way !== '' && way !== '..' && !way.startsWith(`..${paths.sep}`) && !paths.isAbsolute(way);
}

/**
 * A link rewritten from one style to the other by way of nothing but its path: the link of a
 * POSIX path read as a Windows link is refused unless it names a drive.
 * Throws ValidationError NOT_A_FILE_LINK when the platform rejects the link.
 */
export function relink(link, style) {
  flavour(style);
  let path;
  try {
    path = fileURLToPath(link, { windows: style === 'windows' });
  } catch (error) {
    throw new ValidationError('NOT_A_FILE_LINK', `${String(link)}: ${error.message}`);
  }
  requireQualified(path, style, 'NOT_A_FILE_LINK');
  return pathToFileURL(path, { windows: style === 'windows' }).href;
}
