// Errors of the tariff sheet language. Everything a sheet author or a caller can get wrong is reported as
// a TariffError; docs/ERRORS.md is the catalogue of the codes and of the place in the source each one names.
import { ValidationError } from '../util/errors.mjs';

export class TariffError extends ValidationError {
  /**
   * @param {string} code     one of the codes of docs/ERRORS.md
   * @param {string} message  for people; nothing may depend on its wording
   * @param {{ line: number, column: number } | null} [at]  a token, or anything else that has a line and a
   *   column; null for a failure that has no place in the source
   * @param {{ input?: string, reason?: string }} [detail]  what docs/ERRORS.md says the code carries
   */
  constructor(code, message, at = null, detail = {}) {
    super(code, message);
    this.line = at ? at.line : null;
    this.column = at ? at.column : null;
    if (detail.input !== undefined) this.input = detail.input;
    if (detail.reason !== undefined) this.reason = detail.reason;
  }
}

/** The codes by the stage that reports them, in the order of docs/ERRORS.md. */
export const CODES = Object.freeze({
  lexical: Object.freeze(['E_SOURCE_SIZE', 'E_CHAR', 'E_NUMBER', 'E_TEXT', 'E_NAME']),
  syntax: Object.freeze(['E_SYNTAX', 'E_CHAIN', 'E_LIMIT', 'E_DEPTH']),
  static: Object.freeze(['E_PRECISION', 'E_ORDER', 'E_DUPLICATE', 'E_UNDEFINED', 'E_UNKNOWN_FUNCTION', 'E_ARITY', 'E_TYPE', 'E_BAND_ORDER']),
  input: Object.freeze(['E_INPUT_TYPE', 'E_INPUT_MISSING', 'E_INPUT_UNKNOWN']),
  runtime: Object.freeze(['E_DIV_ZERO', 'E_OVERFLOW', 'E_DOMAIN', 'E_CONVERT', 'E_TEXT_LIMIT', 'E_NO_BAND', 'E_REQUIRE']),
});

const STAGE_OF = new Map(Object.entries(CODES).flatMap(([stage, codes]) => codes.map((code) => [code, stage])));

/** The stage that reports a code ('lexical', 'syntax', 'static', 'input' or 'runtime'), or null for a code that is not ours. */
export const stageOf = (code) => STAGE_OF.get(code) ?? null;

/** "line:column" of an error or a token, or "-" when it has no place in the source. */
export const placeOf = (at) => (at && at.line != null ? `${at.line}:${at.column}` : '-');
