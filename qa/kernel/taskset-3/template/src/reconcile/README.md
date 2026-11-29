# reconcile

Reconciliation between the depot's systems: the stock counts of the warehouse floor against the
counts of the stock ledger, the manifest a carrier sends against the manifest the dock recorded,
yesterday's ledger snapshot against today's. Every question asked here is one of two: "are these
two records the same?" and "does this record contain what was expected?", and, when the answer is
no, "what do we report?".

Records are whatever the feeding systems hand over: plain objects and arrays, but also maps and
sets, dates, patterns, byte buffers, error objects and instances of the feeders' own classes. The
comparison rules are the platform's deep-equality rules; this subsystem does not invent its own.

## Verdicts and findings

Functions that check something return a verdict and never throw for a mere difference:

    { ok: true }
    { ok: false, finding: { name, code, generatedMessage, operator, actual, expected } }

A finding is taken from the error the platform raised for the difference. `actual` and `expected`
are the very values that were compared (not copies). The error's message text and the rendered
difference are deliberately NOT part of a finding: they are for people, they are long, and no
caller may depend on them.

Anything that is not a difference (an argument of the wrong type, an unknown rule, an error thrown
by a caller's own function) is thrown, not returned.

## Public API

Callers import from `src/reconcile/index.mjs` and from nowhere else.

| file           | what it is for                                                                    |
|----------------|-----------------------------------------------------------------------------------|
| `compare.mjs`  | yes/no answers: same record, loosely the same, same shape, contains an expectation |
| `rules.mjs`    | the named comparison rules                                                        |
| `checks.mjs`   | one check, a table of checks, an audit of one record against many expectations    |
| `failures.mjs` | does a failing step fail the way it should (class, pattern, fields, own test)     |
| `text.mjs`     | references against patterns, presence, absence, flagged failures                  |
| `kinds.mjs`    | what kind of value a feeder handed over                                           |
| `stock.mjs`    | stock counts of two systems                                                       |
| `manifest.mjs` | manifest lines regardless of order, duplicates, looking a line up                 |
| `ledger.mjs`   | ledger snapshots: what was added, removed, changed                                |
| `verdict.mjs`  | internal: differences into verdicts and findings                                  |
| `errors.mjs`   | internal: refusing unusable input                                                 |

## Rules

| rule               | holds when                                                              |
|--------------------|-------------------------------------------------------------------------|
| `strict`           | deeply equal, types and prototypes included                             |
| `loose`            | deeply equal with `==` on the leaves                                    |
| `shape`            | deeply equal, prototypes not looked at                                  |
| `contains`         | the first record contains everything the second one states              |
| `identical`        | the same value (`Object.is`)                                            |
| `equal`            | `==`                                                                    |
| `different`        | not `strict`                                                            |
| `looselyDifferent` | not `loose`                                                             |
| `differentShape`   | not `shape`                                                             |
| `notIdentical`     | not `identical`                                                         |
| `notEqual`         | not `equal`                                                             |
