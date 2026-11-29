# billing

Invoicing, payments and receivables of the depot: what a customer is charged, what has been paid and what
is still open.

## Conventions

- **Amounts** cross the public API (`index.mjs`) as decimal text with exactly the number of decimals of
  their currency: `'12.50'` for USD, `'1250'` for KRW, `'12.500'` for KWD. Zero is never signed. An amount
  with fewer decimals is accepted on the way in (`'12.5'`), one with more decimals is rejected.
- **Quantities, rates, percentages and weights** are decimal text as well (`'2.5'`, `'9.975'`). They may
  have any number of decimals.
- **Counts and days** are whole JavaScript numbers. **Dates** are `'YYYY-MM-DD'`.
- Results are plain objects and arrays. Nothing that is passed in is changed.
- Failures are the coded errors of `src/util/errors.mjs`; callers look at `code` only.

Inside the subsystem a parsed amount is a JavaScript number in the major unit of the currency (12.5 for
`'12.50'`). `money.mjs` converts in both directions, `rounding.mjs` holds the rounding modes, and every
module documents which mode it uses and at which point of its calculation it rounds.

Numbers of that kind carry binary noise (`0.1 + 0.2` is `0.30000000000000004`), so the code trims it
before it rounds or compares: products and quotients are cut to fifteen significant digits, and amounts
that differ by less than `1e-9` count as equal. These guards belong to the number type. They are not
billing rules.

## Modules

| Area | Modules |
| --- | --- |
| Foundations | `currencies`, `money`, `decimal`, `rounding`, `validate`, `dates` |
| Arithmetic | `arith`, `cash`, `allocate` |
| Invoicing | `lines`, `discounts`, `tax`, `invoice`, `quote`, `credits`, `withholding`, `duty`, `labour` |
| Recurring and metered | `proration`, `subscription`, `usage`, `demurrage`, `revenue` |
| Money movement | `fx`, `fees`, `interest`, `installments`, `payments`, `vouchers`, `commission`, `rebates`, `netting`, `payout` |
| Receivables | `ledger`, `statement`, `reconcile`, `writeoff`, `aging`, `dunning`, `creditlimit`, `budget` |
| Reporting and exchange | `stats`, `summary`, `margin`, `sorting`, `format`, `parse`, `serialize` |
