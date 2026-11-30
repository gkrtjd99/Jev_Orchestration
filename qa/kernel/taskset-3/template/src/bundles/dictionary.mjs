// Preset dictionaries. Declarations and status messages are short and look alike, so the customs
// gateway and the larger carriers agree on a dictionary of frequent phrases per message type; a
// record then only says which dictionary it needs (the Adler-32 of the dictionary).
import { inflateSync } from 'node:zlib';
import { NotFoundError, ValidationError } from '../util/errors.mjs';
import { hex32, view } from './bytes.mjs';
import { adler32Of } from './checksums.mjs';
import { recordHeader, unpackRecord } from './records.mjs';

/**
 * Builds a dictionary from sample messages: their lines, each once, the more frequent the later
 * (the compressor reaches the end of a dictionary most cheaply), cut to the last `size` bytes.
 * Throws ValidationError BAD_SAMPLES.
 */
export function buildDictionary(samples, size = 4096) {
  if (!Array.isArray(samples) || samples.some((sample) => typeof sample !== 'string')) throw new ValidationError('BAD_SAMPLES', 'samples must be an array of texts');
  if (!Number.isInteger(size) || size < 1 || size > 32768) throw new ValidationError('BAD_SAMPLES', 'size must be 1 to 32768');
  const counts = new Map();
  for (const sample of samples) {
    for (const line of sample.split('\n')) {
      if (line !== '') counts.set(line, (counts.get(line) ?? 0) + 1);
    }
  }
  const lines = [...counts.entries()].map(([line, count], index) => ({ line, count, index }));
  lines.sort((a, b) => a.count - b.count || b.index - a.index);
  const all = Buffer.from(lines.map(({ line }) => `${line}\n`).join(''), 'utf8');
  return all.subarray(Math.max(0, all.length - size));
}

/** The id under which a dictionary is announced in a record header, eight hexadecimal digits. Throws ValidationError BAD_DICTIONARY. */
export function dictionaryId(dictionary) {
  return hex32(adler32Of(view(dictionary, 'BAD_DICTIONARY')));
}

/** Whether a record cannot be unpacked without a preset dictionary. Any other failure of the record is thrown. */
export function needsDictionary(bytes) {
  try {
    inflateSync(bytes);
    return false;
  } catch (error) {
    if (error?.code === 'Z_NEED_DICT') return true;
    throw error;
  }
}

/**
 * Which of the given dictionaries a record asks for: its index, -1 when none of them has the id
 * in the record header, null when the record needs no dictionary.
 * Throws ValidationError BAD_RECORD, BAD_DICTIONARY.
 */
export function pickDictionary(bytes, dictionaries) {
  if (!Array.isArray(dictionaries)) throw new ValidationError('BAD_DICTIONARY', 'dictionaries must be an array');
  const { dictionary } = recordHeader(bytes);
  if (dictionary === null) return null;
  return dictionaries.findIndex((candidate) => dictionaryId(candidate) === dictionary);
}

/** Unpacks a record with whichever of the given dictionaries it asks for. Throws NotFoundError NO_DICTIONARY when it is none of them. */
export function unpackWithAny(bytes, dictionaries, options = {}) {
  const index = pickDictionary(bytes, dictionaries);
  if (index === -1) throw new NotFoundError('NO_DICTIONARY', 'the record asks for a dictionary that is not installed');
  return unpackRecord(bytes, index === null ? options : { ...options, dictionary: dictionaries[index] });
}
