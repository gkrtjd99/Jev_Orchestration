// The built-in functions of the tariff sheet language as data: what the editor offers for completion and
// what a call is checked against. What each function computes is described in docs/BUILTINS.md.
//
// A parameter type is one of
//   'number', 'text', 'bool'   exactly that type
//   'scalar'                   a number, a text or a bool
//   'list'                     a list of anything
//   'list of number'           a list of numbers
// (an empty list literal fits every list parameter; docs/SPEC.md section 4).
// `optional` says how many of the listed parameters may be left out, from the end. `rest` is the type of any
// further arguments after the listed ones; a function without `rest` takes no more than the listed ones.

const fn = (params, returns, extra = {}) => Object.freeze({ params: Object.freeze(params.map(([name, type]) => Object.freeze({ name, type }))), optional: 0, rest: null, returns, ...extra });

export const BUILTINS = Object.freeze({
  abs: fn([['value', 'number']], 'number'),
  ceil: fn([['value', 'number'], ['digits', 'number']], 'number', { optional: 1 }),
  contains: fn([['text', 'text'], ['part', 'text']], 'bool'),
  count: fn([['items', 'list']], 'number'),
  floor: fn([['value', 'number'], ['digits', 'number']], 'number', { optional: 1 }),
  fmt: fn([['value', 'number'], ['digits', 'number']], 'text'),
  len: fn([['text', 'text']], 'number'),
  lower: fn([['text', 'text']], 'text'),
  max: fn([['first', 'number'], ['second', 'number']], 'number', { rest: 'number' }),
  min: fn([['first', 'number'], ['second', 'number']], 'number', { rest: 'number' }),
  num: fn([['text', 'text']], 'number'),
  round: fn([['value', 'number'], ['digits', 'number']], 'number', { optional: 1 }),
  starts: fn([['text', 'text'], ['prefix', 'text']], 'bool'),
  step: fn([['value', 'number'], ['size', 'number']], 'number'),
  str: fn([['value', 'scalar']], 'text'),
  substr: fn([['text', 'text'], ['start', 'number'], ['length', 'number']], 'text', { optional: 1 }),
  sum: fn([['items', 'list of number']], 'number'),
  trim: fn([['text', 'text']], 'text'),
  upper: fn([['text', 'text']], 'text'),
});

/** The entry of a built-in function, or null when there is none of that name. */
export const builtin = (name) => (Object.hasOwn(BUILTINS, name) ? BUILTINS[name] : null);

/** How a signature is shown: `round(value: number, digits?: number): number`, `max(first: number, second: number, ...: number): number`. */
export function signatureOf(name) {
  const entry = builtin(name);
  if (entry === null) return null;
  const firstOptional = entry.params.length - entry.optional;
  const params = entry.params.map((param, index) => `${param.name}${index >= firstOptional ? '?' : ''}: ${param.type}`);
  if (entry.rest !== null) params.push(`...: ${entry.rest}`);
  return `${name}(${params.join(', ')}): ${entry.returns}`;
}

/** Every built-in function for the editor's completion list, by name. */
export const describeBuiltins = () => Object.keys(BUILTINS).sort().map((name) => ({ name, signature: signatureOf(name) }));
