// Internal: the options callers pass to the packing and unpacking functions, checked and turned
// into what the compression library expects.
//
//   packing    { level, strategy, window, dictionary }
//     level       -1 (the library's default) or 0 to 9; 0 stores the data without compressing it
//     strategy    one of STRATEGIES
//     window      9 to 15: the compressor looks back at most 2^window bytes
//     dictionary  a preset dictionary (bytes) both sides have agreed on
//   unpacking  { dictionary, limit }
//     limit       the largest unpacked size the caller accepts, in bytes
import { constants } from 'node:zlib';
import { ValidationError } from '../util/errors.mjs';

const STRATEGY_VALUES = Object.freeze({
  default: constants.Z_DEFAULT_STRATEGY,
  filtered: constants.Z_FILTERED,
  huffman: constants.Z_HUFFMAN_ONLY,
  rle: constants.Z_RLE,
  fixed: constants.Z_FIXED,
});

/**
 * The strategies a caller may ask for:
 *   default   string matching and Huffman coding
 *   filtered  the same, tuned for data with small random variations
 *   huffman   Huffman coding only, no string matching at all
 *   rle       only runs of one repeated byte are matched
 *   fixed     no custom Huffman tables, for partners with very simple decoders
 */
export const STRATEGIES = Object.freeze(Object.keys(STRATEGY_VALUES));

const plain = (options, code) => {
  if (options === undefined) return {};
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new ValidationError(code, 'options must be an object');
  return options;
};

/** Checks packing options. Throws ValidationError BAD_OPTIONS, BAD_LEVEL, BAD_STRATEGY, BAD_WINDOW, BAD_DICTIONARY. */
export function packOptions(options) {
  const { level, strategy, window, dictionary } = plain(options, 'BAD_OPTIONS');
  const out = {};
  if (level !== undefined) {
    if (!Number.isInteger(level) || level < -1 || level > 9) throw new ValidationError('BAD_LEVEL', 'level must be -1 or 0 to 9');
    out.level = level;
  }
  if (strategy !== undefined) {
    if (typeof strategy !== 'string' || !Object.hasOwn(STRATEGY_VALUES, strategy)) throw new ValidationError('BAD_STRATEGY', `strategy must be one of ${STRATEGIES.join(', ')}`);
    out.strategy = STRATEGY_VALUES[strategy];
  }
  if (window !== undefined) {
    if (!Number.isInteger(window) || window < 9 || window > 15) throw new ValidationError('BAD_WINDOW', 'window must be 9 to 15');
    out.windowBits = window;
  }
  if (dictionary !== undefined) {
    if (!(dictionary instanceof Uint8Array)) throw new ValidationError('BAD_DICTIONARY', 'a dictionary must be a Buffer or Uint8Array');
    out.dictionary = dictionary;
  }
  return out;
}

/** The value the gzip header carries in its "extra flags" byte for these packing options. */
export function gzipExtraFlags(packing) {
  const level = packing.level === undefined || packing.level === -1 ? 6 : packing.level;
  if (level === 9) return 2;
  return level < 2 || (packing.strategy ?? 0) >= constants.Z_HUFFMAN_ONLY ? 4 : 0;
}

/** Checks unpacking options. Throws ValidationError BAD_OPTIONS, BAD_DICTIONARY, BAD_LIMIT. */
export function unpackOptions(options) {
  const { dictionary, limit } = plain(options, 'BAD_OPTIONS');
  const out = {};
  if (dictionary !== undefined) {
    if (!(dictionary instanceof Uint8Array)) throw new ValidationError('BAD_DICTIONARY', 'a dictionary must be a Buffer or Uint8Array');
    out.dictionary = dictionary;
  }
  if (limit !== undefined) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new ValidationError('BAD_LIMIT', 'limit must be a whole number of bytes, 1 or more');
    out.maxOutputLength = limit;
  }
  return out;
}
