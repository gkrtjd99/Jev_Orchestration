// Marks the places where a typed text occurs in a stored text, for bold print in result lists.

/**
 * Cuts a text into the parts that match the term and the parts between them. The parts add up to the text
 * exactly as stored, so only case is ignored here: no folding that would change the length of the text.
 * @param {string} text the text as stored
 * @param {string} term what the user typed
 * @returns {{ text: string, hit: boolean }[]} in reading order; no empty parts
 */
export function highlight(text, term) {
  const parts = [];
  const push = (part, hit) => { if (part !== '') parts.push({ text: part, hit }); };
  const haystack = text.toLowerCase();
  const needle = term.trim().toLowerCase();
  // Lower-casing a few letters changes their length; positions would no longer line up.
  if (needle === '' || haystack.length !== text.length) {
    push(text, false);
    return parts;
  }
  let from = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, from)) {
    push(text.slice(from, at), false);
    push(text.slice(at, at + needle.length), true);
    from = at + needle.length;
  }
  push(text.slice(from), false);
  return parts;
}
