# Sample sheets

Three sheets the desks use today, rewritten from their spreadsheets, and `cases.json`: requests for each of
them with what the desks expect, taken from the spreadsheets and checked by hand against the language
reference. A case is

    { "sheet": "<file>", "request": { ... }, "result": { ... } }

or, for a request that must be refused,

    { "sheet": "<file>", "request": { ... }, "error": { "code": "...", "line": ..., "column": ..., ... } }

with the result and the error as `docs/SPEC.md` section 8.5 and `docs/ERRORS.md` describe them.
