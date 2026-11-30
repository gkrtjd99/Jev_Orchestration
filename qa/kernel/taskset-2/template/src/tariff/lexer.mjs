// Tokeniser of the tariff sheet language (docs/SPEC.md section 2).
//
// tokenize(source) returns every token of a sheet, in order:
//   { kind: 'keyword', text, line, column }          a reserved word; text is the word
//   { kind: 'name',    text, line, column }          any other word
//   { kind: 'number',  text, value, line, column }   value is a Decimal (decimal.mjs); a percent literal is already divided by 100
//   { kind: 'text',    text, value, line, column }   value is the text itself, escapes resolved; text is the literal as written
//   { kind: 'op',      text, line, column }          punctuation and operators; text is the symbol
//   { kind: 'newline', text: '\n', line, column }    one per line break, at the place of the break
//   { kind: 'end',     text: '', line, column }      always last, at the place just after the last character
// line and column start at 1; a column is counted in characters (code points), a tab is one character.
// Spaces, tabs and comments (# to the end of the line) produce no token. The tokeniser does not look at the
// order of tokens: whether a newline ends a statement is the parser's business.
import { TariffError } from './errors.mjs';
import { Decimal } from './decimal.mjs';
import { MAX_FRACTION_DIGITS, MAX_INTEGER_DIGITS, MAX_NAME_LENGTH, MAX_SOURCE_LENGTH, MAX_TEXT_LENGTH } from './limits.mjs';

export const KEYWORDS = Object.freeze([
  'sheet', 'precision', 'input', 'let', 'charge', 'require', 'when', 'if', 'then', 'else',
  'and', 'or', 'not', 'in', 'div', 'mod', 'true', 'false', 'band', 'upto', 'above',
  'list', 'of', 'number', 'text', 'bool',
]);
const KEYWORD_SET = new Set(KEYWORDS);

/** Longest first, so that "==" is not read as two "=". */
export const SYMBOLS = Object.freeze(['==', '!=', '<=', '>=', '(', ')', '[', ']', '{', '}', ',', ':', '=', '<', '>', '+', '-', '*', '/', '^', '&']);

const isDigit = (char) => char >= '0' && char <= '9';
const isNameStart = (char) => (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || char === '_';
const isNameChar = (char) => isNameStart(char) || isDigit(char);
const isHighSurrogate = (unit) => unit >= 0xD800 && unit <= 0xDBFF;
const isLowSurrogate = (unit) => unit >= 0xDC00 && unit <= 0xDFFF;
const ESCAPES = { '"': '"', '\\': '\\', n: '\n', t: '\t' };

/**
 * @param {string} source
 * @returns {object[]} the tokens, ending with the 'end' token
 * @throws {TariffError} E_SOURCE_SIZE, E_CHAR, E_NUMBER, E_TEXT, E_NAME (docs/ERRORS.md, lexical errors)
 */
export function tokenize(source) {
  if (typeof source !== 'string') throw new TypeError('the source of a sheet must be a string');
  if (source.length > MAX_SOURCE_LENGTH) {
    throw new TariffError('E_SOURCE_SIZE', `A sheet may be at most ${MAX_SOURCE_LENGTH} characters long`, { line: 1, column: 1 });
  }
  const tokens = [];
  let index = 0;
  let line = 1;
  let column = 1;
  const here = () => ({ line, column });
  const push = (kind, text, at, value) => tokens.push(value === undefined ? { kind, text, ...at } : { kind, text, value, ...at });
  /** Steps over one character (a surrogate pair is one character) and returns it. */
  const take = () => {
    const unit = source.charCodeAt(index);
    const width = isHighSurrogate(unit) && isLowSurrogate(source.charCodeAt(index + 1)) ? 2 : 1;
    const char = source.slice(index, index + width);
    index += width;
    column += 1;
    return char;
  };

  const readNumber = () => {
    const at = here();
    const start = index;
    const bad = (why) => new TariffError('E_NUMBER', `${why}: ${source.slice(start, index + 1)}`, at);
    const digits = () => {
      let run = '';
      while (isDigit(source[index])) {
        run += take();
        if (source[index] === '_' && isDigit(source[index + 1])) take();
      }
      return run;
    };
    const whole = digits();
    let fraction = '';
    if (source[index] === '.') {
      take();
      fraction = digits();
      if (fraction === '') throw bad('Digits are missing after the decimal point');
    }
    const percent = source[index] === '%';
    if (percent) take();
    const next = source[index];
    if (next !== undefined && (isNameChar(next) || next === '.' || next === '%')) throw bad('A number cannot be followed directly by this');
    if (whole.length > MAX_INTEGER_DIGITS) throw bad(`A number has at most ${MAX_INTEGER_DIGITS} digits before the point`);
    // A percent literal is two decimals longer once it is divided by 100.
    if (fraction.length + (percent ? 2 : 0) > MAX_FRACTION_DIGITS) throw bad(`A number has at most ${MAX_FRACTION_DIGITS} digits after the point`);
    const value = new Decimal(BigInt(whole + fraction), fraction.length + (percent ? 2 : 0));
    push('number', source.slice(start, index), at, value);
  };

  const readText = () => {
    const at = here();
    const start = index;
    take(); // the opening quote
    let value = '';
    let length = 0;
    for (;;) {
      const char = source[index];
      if (char === undefined || char === '\n' || char === '\r') throw new TariffError('E_TEXT', 'A text is not closed on its line', at);
      if (char === '"') { take(); break; }
      if (char === '\\') {
        const escapeAt = here();
        take();
        const code = source[index];
        if (code === 'u') {
          const match = /^u\{([0-9a-fA-F]{1,6})\}/.exec(source.slice(index, index + 9));
          const point = match ? Number.parseInt(match[1], 16) : -1;
          if (point < 0 || point > 0x10FFFF || (point >= 0xD800 && point <= 0xDFFF)) throw new TariffError('E_TEXT', 'Not a character: \\u{...} takes the hexadecimal number of one', escapeAt);
          for (let i = 0; i < match[0].length; i += 1) take();
          value += String.fromCodePoint(point);
        } else if (code !== undefined && Object.hasOwn(ESCAPES, code)) {
          take();
          value += ESCAPES[code];
        } else {
          throw new TariffError('E_TEXT', 'Unknown escape in a text', escapeAt);
        }
      } else {
        const charAt = here();
        const taken = take();
        if (taken.length === 1 && (isHighSurrogate(taken.charCodeAt(0)) || isLowSurrogate(taken.charCodeAt(0)))) {
          throw new TariffError('E_TEXT', 'Half of a character pair in a text', charAt);
        }
        value += taken;
      }
      length += 1;
    }
    if (length > MAX_TEXT_LENGTH) throw new TariffError('E_TEXT', `A text may be at most ${MAX_TEXT_LENGTH} characters long`, at);
    push('text', source.slice(start, index), at, value);
  };

  while (index < source.length) {
    const char = source[index];
    if (char === ' ' || char === '\t') { take(); continue; }
    if (char === '#') {
      while (index < source.length && source[index] !== '\n' && source[index] !== '\r') take();
      continue;
    }
    if (char === '\n' || (char === '\r' && source[index + 1] === '\n')) {
      push('newline', '\n', here());
      index += char === '\r' ? 2 : 1;
      line += 1;
      column = 1;
      continue;
    }
    if (isDigit(char)) { readNumber(); continue; }
    if (char === '"') { readText(); continue; }
    if (isNameStart(char)) {
      const at = here();
      const start = index;
      while (index < source.length && isNameChar(source[index])) take();
      const word = source.slice(start, index);
      if (word.length > MAX_NAME_LENGTH) throw new TariffError('E_NAME', `A name may be at most ${MAX_NAME_LENGTH} characters long`, at);
      push(KEYWORD_SET.has(word) ? 'keyword' : 'name', word, at);
      continue;
    }
    const symbol = SYMBOLS.find((candidate) => source.startsWith(candidate, index));
    if (symbol === undefined) throw new TariffError('E_CHAR', `Unexpected character ${JSON.stringify(take())}`, { line, column: column - 1 });
    const at = here();
    for (let i = 0; i < symbol.length; i += 1) take();
    push('op', symbol, at);
  }
  push('end', '', here());
  return tokens;
}
