// Paths as text: one spelling per path, joining, and the long form Windows wants for deep trees.
import { flavour, requireList, requireQualified } from './style.mjs';

/**
 * The normal spelling of a path: no "." segments, ".." resolved where there is something to
 * resolve, one separator between segments. A separator at the end is kept.
 *
 *   tidyPath('/exports//dhl/./2024/../2025/', 'posix')   -> '/exports/dhl/2025/'
 *   tidyPath('S:/scans\\2024\\..\\2025', 'windows')      -> 'S:\\scans\\2025'
 */
export function tidyPath(path, style) {
  return flavour(style).normalize(path);
}

/**
 * Parts put together into one path, in its normal spelling. Empty parts do not count.
 * Throws ValidationError BAD_PARTS when `parts` is not a list.
 *
 *   joinPath(['/spool', 'zebra-1', '../zebra-2', 'job.zpl'], 'posix')  -> '/spool/zebra-2/job.zpl'
 */
export function joinPath(parts, style) {
  const paths = flavour(style);
  return paths.join(...requireList(parts, 'BAD_PARTS'));
}

/** Whether a path starts at a root (on Windows: with or without a drive in front). */
export function isRooted(path, style) {
  return flavour(style).isAbsolute(path);
}

/**
 * The form of a fully qualified path that Windows accepts beyond its usual length limit
 * (`\\?\C:\...`, `\\?\UNC\server\share\...`). POSIX paths come back as they are.
 * Throws ValidationError BAD_BASE for a path that is not fully qualified.
 */
export function longPath(path, style) {
  const paths = flavour(style);
  return paths.toNamespacedPath(requireQualified(path, style));
}
