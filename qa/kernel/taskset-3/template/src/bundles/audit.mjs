// The intake report: one line per received file, written before anything is processed.
import { hex32 } from './bytes.mjs';
import { crc32Of } from './checksums.mjs';
import { readContainer } from './container.mjs';
import { bundleKind, openBundle } from './sniff.mjs';

/**
 * Looks at a received file and says what it is and whether it can be unpacked:
 *   { kind, ok, error, size, crc32 }
 * `size` and `crc32` describe the unpacked content (for a container: its documents, joined) and
 * are null when `ok` is false; `error` is then the code of what went wrong, 'UNKNOWN_KIND' for a
 * file that is neither a gzip file, a record nor a container.
 * Throws ValidationError BAD_BUNDLE when the input is not bytes.
 */
export function inspectBundle(bytes, options) {
  const kind = bundleKind(bytes);
  if (kind === 'unknown') return { kind, ok: false, error: 'UNKNOWN_KIND', size: null, crc32: null };
  try {
    const data = kind === 'container'
      ? Buffer.concat(readContainer(bytes).map((entry) => entry.data))
      : openBundle(bytes, options);
    return { kind, ok: true, error: null, size: data.length, crc32: hex32(crc32Of(data)) };
  } catch (error) {
    return { kind, ok: false, error: String(error?.code), size: null, crc32: null };
  }
}
