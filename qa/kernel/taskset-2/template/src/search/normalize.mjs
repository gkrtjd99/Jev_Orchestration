// Text the way the search compares it.
// Records arrive from several front ends: the dock tablets type full-width letters and digits, names copied
// out of macOS file names come as decomposed Hangul, and nobody agrees on capitals or spacing. Everything
// that compares text does so on the normalised form, never on the text as stored.

/**
 * The form in which texts are compared: compatibility forms folded to their plain characters (full-width
 * letters and digits, ligatures, circled forms), Hangul composed into syllables, lower case, every run of
 * white space as one space and nothing at the ends.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  return String(text).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The words of a text in normalised form. A text without words gives an empty list. */
export function wordsOf(text) {
  const normalised = normalizeText(text);
  return normalised === '' ? [] : normalised.split(' ');
}

/** True when both texts read the same. */
export function sameText(a, b) {
  return normalizeText(a) === normalizeText(b);
}
