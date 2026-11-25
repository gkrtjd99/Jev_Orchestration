// Limits of the tariff sheet language. docs/SPEC.md refers to them by name and says what happens when one
// is exceeded. Code takes them from here and never repeats the numbers.

/** Length of a sheet's source in UTF-16 code units. */
export const MAX_SOURCE_LENGTH = 8000;
/** Characters of a name. */
export const MAX_NAME_LENGTH = 32;
/** Code points of a text value: a literal, an input or the result of an operation. */
export const MAX_TEXT_LENGTH = 120;
/** Digits before the decimal point of a number. A number is always smaller in magnitude than 10 to this power. */
export const MAX_INTEGER_DIGITS = 15;
/** Digits after the decimal point of a number. */
export const MAX_FRACTION_DIGITS = 10;
/** Levels of nesting inside one statement. */
export const MAX_NESTING = 16;
/** Statements of a sheet, not counting the header. */
export const MAX_STATEMENTS = 150;
/** Tokens of one statement. */
export const MAX_STATEMENT_TOKENS = 400;
/** Items of a list: a literal or an input. */
export const MAX_LIST_ITEMS = 40;
/** Magnitude of the exponent of the power operator. */
export const MAX_EXPONENT = 32;
/** Decimals of the amounts of a sheet (the header's precision). */
export const MAX_PRECISION = 4;
/** Decimals of the amounts of a sheet whose header does not say. */
export const DEFAULT_PRECISION = 2;
