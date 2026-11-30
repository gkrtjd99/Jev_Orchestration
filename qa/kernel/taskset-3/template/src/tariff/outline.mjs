// The outline the sheet editor shows next to the text: the sheet's title and one entry per statement.
// It works on tokens alone, so it also has something to show while a sheet is half written.
import { tokenize } from './lexer.mjs';

const OPENING = new Set(['(', '[', '{']);
const CLOSING = new Set([')', ']', '}']);
const NAMED = new Set(['input', 'let', 'charge']);

/**
 * Splits the tokens of a sheet into its statements: a statement ends at a newline that is not inside
 * parentheses, brackets or braces (docs/SPEC.md section 3). Empty lines give no statement.
 * @param {object[]} tokens  the result of tokenize
 * @returns {object[][]} the tokens of each statement, without newline and end tokens
 */
export function statementsOf(tokens) {
  const statements = [];
  let current = [];
  let depth = 0;
  for (const token of tokens) {
    if (token.kind === 'end' || (token.kind === 'newline' && depth === 0)) {
      if (current.length > 0) statements.push(current);
      current = [];
      continue;
    }
    if (token.kind === 'newline') continue;
    if (token.kind === 'op' && OPENING.has(token.text)) depth += 1;
    if (token.kind === 'op' && CLOSING.has(token.text) && depth > 0) depth -= 1;
    current.push(token);
  }
  return statements;
}

/**
 * @param {string} source
 * @returns {{ title: string | null, entries: { kind: string, name: string | null, line: number }[] }}
 *   one entry per input, let, charge and require statement, in source order; a require has no name
 * @throws {TariffError} the lexical errors of tokenize
 */
export function outline(source) {
  let title = null;
  const entries = [];
  for (const [first, second] of statementsOf(tokenize(source))) {
    if (first.kind !== 'keyword') continue;
    if (first.text === 'sheet' && title === null && second?.kind === 'text') title = second.value;
    else if (NAMED.has(first.text)) entries.push({ kind: first.text, name: second?.kind === 'name' ? second.text : null, line: first.line });
    else if (first.text === 'require') entries.push({ kind: 'require', name: null, line: first.line });
  }
  return { title, entries };
}
