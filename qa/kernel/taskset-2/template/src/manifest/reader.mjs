// Splits the text of a manifest into records and fields. See FORMAT.md, sections 1 and 2.
// The reader knows nothing about columns: it hands every field over as text, together with whether it was
// quoted, and the line of its record.
import { ValidationError } from '../util/errors.mjs';

const QUOTE = '"';
const isBlank = (ch) => ch === ' ' || ch === '\t';
const trimBlanks = (text) => text.replace(/^[ \t]+|[ \t]+$/g, '');

// Where the reader is inside the current field.
const START = 0;   // nothing but spaces and tabs so far
const PLAIN = 1;   // in a field that is not quoted
const QUOTED = 2;  // between the quotes of a quoted field
const CLOSED = 3;  // behind the closing quote

function unreadable(code, message, line) {
  const error = new ValidationError(code, `${message} (record on line ${line})`);
  error.line = line;
  return error;
}

/**
 * @param {string} text the manifest, see text.mjs
 * @param {string} delimiter one character
 * @returns {{ line: number, fields: { text: string, quoted: boolean }[] }[]} the records, blank lines left out
 */
export function readRecords(text, delimiter) {
  const records = [];
  let fields = [];
  let value = '';
  let state = START;
  let line = 1;

  const endField = () => {
    fields.push(state === CLOSED ? { text: value, quoted: true } : { text: trimBlanks(value), quoted: false });
    value = '';
    state = START;
  };
  const endRecord = () => {
    // A line of spaces and tabs comes out as one empty field that was not quoted: not a record.
    const blank = fields.length === 1 && !fields[0].quoted && fields[0].text === '';
    if (!blank) records.push({ line, fields });
    fields = [];
    line += 1;
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (state === QUOTED) {
      if (ch !== QUOTE) {
        value += ch;
      } else if (text[i + 1] === QUOTE) {
        value += QUOTE;
        i += 1;
      } else {
        state = CLOSED;
      }
      continue;
    }
    if (ch === '\r' && text[i + 1] === '\n') continue;
    if (ch === '\n') {
      endField();
      endRecord();
      continue;
    }
    if (ch === delimiter) {
      endField();
      continue;
    }
    if (state === CLOSED) {
      if (isBlank(ch)) continue;
      throw unreadable('BAD_QUOTING', 'Text after the closing quote of a field', line);
    }
    if (state === START && isBlank(ch)) continue;
    if (ch === QUOTE) {
      state = QUOTED;
      continue;
    }
    state = PLAIN;
    value += ch;
  }
  if (state === QUOTED) throw unreadable('UNTERMINATED_QUOTE', 'A quoted field is never closed', line);
  endField();
  endRecord();
  return records;
}
