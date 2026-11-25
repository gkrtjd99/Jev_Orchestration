// Hangul syllables and their lead consonants (초성).
// A precomposed syllable is numbered lead * 588 + vowel * 28 + tail from U+AC00 on, with the 19 leads in
// the order below. The letters people type on their own (ㄱ, ㄴ, ...) are the compatibility jamo, which
// are numbered differently, so the lead is looked up by its index and never computed from the code point.
import { normalizeText } from './normalize.mjs';

const FIRST_SYLLABLE = 0xAC00;
const LAST_SYLLABLE = 0xD7A3;
const SYLLABLES_PER_LEAD = 588;

/** The 19 lead consonants as compatibility jamo, in the order in which the syllable block numbers them. */
export const LEADS = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

/** True for one precomposed Hangul syllable such as "한". */
export function isSyllable(ch) {
  if (typeof ch !== 'string' || ch.length !== 1) return false;
  const code = ch.charCodeAt(0);
  return code >= FIRST_SYLLABLE && code <= LAST_SYLLABLE;
}

/** The lead consonant of a syllable ("한" gives "ㅎ"), or null for anything that is not a syllable. */
export function leadOf(ch) {
  if (!isSyllable(ch)) return null;
  return LEADS[Math.floor((ch.charCodeAt(0) - FIRST_SYLLABLE) / SYLLABLES_PER_LEAD)];
}

// The directory files a doubled consonant under the plain one, the way a Korean index does.
const FILED_UNDER = { 'ㄲ': 'ㄱ', 'ㄸ': 'ㄷ', 'ㅃ': 'ㅂ', 'ㅆ': 'ㅅ', 'ㅉ': 'ㅈ' };

/**
 * The heading under which a name is filed in the consignee directory: the plain lead consonant for a name
 * that starts with Hangul, the capital letter for a name that starts with a Latin letter, "#" otherwise.
 */
export function indexLetter(name) {
  const first = normalizeText(name).charAt(0);
  const lead = leadOf(first);
  if (lead !== null) return FILED_UNDER[lead] ?? lead;
  return /^[a-z]$/.test(first) ? first.toUpperCase() : '#';
}
