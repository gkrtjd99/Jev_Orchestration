// The named comparison rules. A rule is a function that returns when the rule holds and throws
// the platform's difference error when it does not. It is called with what the caller passed:
// the two values and, optionally, a note.
import assert from 'node:assert';

// Deep comparison that does not look at prototypes: a record rebuilt from JSON has the shape of
// the instance it was made from.
const shapes = new assert.Assert({ skipPrototype: true });

export const RULES = Object.freeze({
  strict: (...args) => assert.deepStrictEqual(...args),
  loose: (...args) => assert.deepEqual(...args),
  shape: (...args) => shapes.deepStrictEqual(...args),
  contains: (...args) => assert.partialDeepStrictEqual(...args),
  identical: (...args) => assert.strictEqual(...args),
  equal: (...args) => assert.equal(...args),
  different: (...args) => assert.notDeepStrictEqual(...args),
  looselyDifferent: (...args) => assert.notDeepEqual(...args),
  differentShape: (...args) => shapes.notDeepStrictEqual(...args),
  notIdentical: (...args) => assert.notStrictEqual(...args),
  notEqual: (...args) => assert.notEqual(...args),
});

/** The names of the rules, in the order of the table in README.md. */
export const RULE_NAMES = Object.freeze(Object.keys(RULES));
