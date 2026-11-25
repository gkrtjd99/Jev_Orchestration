// Full-width forms. See FORMAT.md, section 5.

const FULL_WIDTH = /[！-～]/g;
const IDEOGRAPHIC_SPACE = /　/g;
// U+FF01..U+FF5E mirror U+0021..U+007E at a fixed distance.
const DISTANCE = 0xFEE0;

/** The text with full-width forms and the ideographic space replaced by their ASCII counterparts. */
export function foldWidth(text) {
  return text
    .replace(FULL_WIDTH, (ch) => String.fromCharCode(ch.charCodeAt(0) - DISTANCE))
    .replace(IDEOGRAPHIC_SPACE, ' ');
}
