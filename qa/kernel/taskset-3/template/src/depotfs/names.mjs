// The parts of a path: folder, file name, extension, and paths built from changed parts.
import { flavour } from './style.mjs';

/** The folder a path lies in ('.' when the path names nothing but a file). */
export function folderOf(path, style) {
  return flavour(style).dirname(path);
}

/**
 * The last segment of a path. With `suffix`, that ending is left off the result.
 *
 *   fileNameOf('/archive/2024/HL-000123.tif', 'posix')           -> 'HL-000123.tif'
 *   fileNameOf('/archive/2024/HL-000123.tif', 'posix', '.tif')   -> 'HL-000123'
 */
export function fileNameOf(path, style, suffix) {
  return flavour(style).basename(path, suffix);
}

/** The extension of the last segment, with its dot ('' when it has none). */
export function extensionOf(path, style) {
  return flavour(style).extname(path);
}

/** The last segment without its extension. */
export function stemOf(path, style) {
  const paths = flavour(style);
  return paths.basename(path, paths.extname(path));
}

/**
 * A path taken apart: { root, dir, base, ext, name }.
 *
 *   splitPath('S:\\scans\\2024\\waybill.pdf', 'windows')
 *     -> { root: 'S:\\', dir: 'S:\\scans\\2024', base: 'waybill.pdf', ext: '.pdf', name: 'waybill' }
 */
export function splitPath(path, style) {
  return { ...flavour(style).parse(path) };
}

/**
 * The reverse of splitPath. `dir` goes before `root`, `base` before `name` and `ext`; parts that
 * are missing are left out.
 */
export function buildPath(parts, style) {
  return flavour(style).format(parts);
}

/**
 * The path with another extension (with or without its dot; '' takes the extension off).
 *
 *   withExtension('/archive/2024/HL-000123.tif', 'pdf', 'posix')  -> '/archive/2024/HL-000123.pdf'
 */
export function withExtension(path, extension, style) {
  const paths = flavour(style);
  const { root, dir, name } = paths.parse(path);
  return paths.format({ root, dir, name, ext: extension });
}

/**
 * The path with text added to the file name, in front of the extension.
 *
 *   withNameSuffix('/exports/dhl/manifest.csv', '-signed', 'posix')  -> '/exports/dhl/manifest-signed.csv'
 */
export function withNameSuffix(path, suffix, style) {
  const paths = flavour(style);
  const { root, dir, name, ext } = paths.parse(path);
  return paths.format({ root, dir, name: `${name}${suffix}`, ext });
}

/** A file of the given name in the folder of `path`. */
export function siblingOf(path, name, style) {
  const paths = flavour(style);
  return paths.join(paths.dirname(path), name);
}

/**
 * The folders above a path, nearest first, up to the one that is its own folder (a root, or '.').
 *
 *   ancestorsOf('/exports/dhl/2024', 'posix')  -> ['/exports/dhl', '/exports', '/']
 */
export function ancestorsOf(path, style) {
  const paths = flavour(style);
  const folders = [];
  let current = path;
  for (;;) {
    const folder = paths.dirname(current);
    if (folder === current) return folders;
    folders.push(folder);
    current = folder;
  }
}
