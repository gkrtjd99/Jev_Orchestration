# The register, declaration numbers and the monthly statement

## The register

`createRegistry({ officeCode, schedule })` makes the register of one office. A declaration moves through
these states:

    draft ──lodge──▶ lodged ──assess──▶ assessed ──pay──▶ paid ──release──▶ released
      │                │  ▲                 │
      └────cancel──────┤  └─────amend───────┘
                       ▼
                   cancelled

| Operation | Allowed in | Afterwards |
| --- | --- | --- |
| `register(declaration)` | — | `draft` |
| `lodge(id, at)` | `draft` | `lodged` |
| `assess(id, context, at)` | `lodged` | `assessed` (`paid` when nothing is due) |
| `pay(id, amount, at)` | `assessed` | `assessed`, or `paid` once everything is paid |
| `release(id, at)` | `paid` | `released` |
| `cancel(id, at)` | `draft`, `lodged` | `cancelled` |
| `amend(id, changes, at)` | `lodged`, `assessed` | `lodged` |

An operation in any other state fails with `ConflictError` `INVALID_TRANSITION` and changes nothing. An
unknown id fails with `NotFoundError` `UNKNOWN_DECLARATION`. `at` is the instant of the operation
(`ValidationError` `INVALID_INSTANT`).

**register** checks the declaration (`INVALID_DECLARATION`) and returns the id under which the register
knows it. The register keeps its own copy: whatever the caller does to the object afterwards, the register
still has the declaration as it was handed in.

**lodge** gives the declaration its number (below) and returns it. The year of the number is the year of the
date of lodging at the office.

**assess** assesses the declaration (`assessDeclaration` with the schedule of the register; `context` is
`{ rates, holidays?, quotas? }`), keeps the assessment and returns a copy of it. It then draws from the quota
ledger of the context the quantity each line has inside a quota (`line.quota`), exactly once per line. A
declaration that is assessed with nothing to pay (total 0) becomes `paid` at once.

**pay** records a payment towards `assessment.totals.total`. The amount is an amount of the home currency
above zero (`ValidationError` `INVALID_AMOUNT`). A payment of more than what is still outstanding fails with
`ConflictError` `OVERPAYMENT` and is not recorded; a payment of exactly the outstanding amount, or of any
smaller amount, is accepted. Amounts are compared by value. It returns `{ paid, outstanding, status }`; the
declaration becomes `paid` when nothing is outstanding.

**release** fails with `ConflictError` `RELEASE_BLOCKED` while the assessment has findings.

**cancel** withdraws a declaration that has not been assessed. An assessed declaration cannot be cancelled;
it can only be amended or paid.

**amend** replaces the top-level fields named in `changes` (`{ freight: {...}, lines: [...] }`), checks the
result (`INVALID_DECLARATION`, nothing is changed then), and returns the new version; versions count from 1.
The declaration keeps its number and is `lodged` again. If it was assessed, the assessment no longer
describes it: the assessment is discarded, so that `get(id).assessment` is absent until the declaration is
assessed again, and the quantities drawn for it are given back to the quota ledger. Once a payment has been
recorded, a declaration cannot be amended any more (`ConflictError` `PAYMENT_STARTED`).

**get(id)** returns the declaration as the register has it:

    { id, number, status, version, declaration, paid, history, assessment? }

`number` is `null` until the declaration is lodged, `paid` is the sum of the payments, `history` lists the
changes of state as `{ at, from, to }` in the order they happened (an amendment is recorded as a change to
`lodged`), and `assessment` is present only while there is one. **list(filter)** returns the same for every
declaration in the order of registration, optionally only those of a `status` or of an `importerId`. What
`get` and `list` return is a copy; changing it does not change the register.

## Declaration numbers

A declaration number is twelve digits:

    OOO YY SSSSSS C
    │   │  │      └ check digit
    │   │  └ sequence number, six digits with leading zeros
    │   └ last two digits of the year
    └ office code, three digits

The sequence starts at `000001` for every office and **starts again at `000001` with the first number of
each year**. `createNumbering(officeCode)` keeps the count for one office; `next(date)` gives out the next
number for the year of `date`. Numbers given out for different years do not influence each other, whatever
the order of the calls. An office code that is not three digits is refused with `ValidationError`
`INVALID_OFFICE`; the number after `999999` with `ConflictError` `SEQUENCE_EXHAUSTED`.

**Check digit.** Take the first eleven digits. Starting from the **last** of them and moving to the left,
multiply the digits by the weights 2, 3, 4, 5, 6, 7, 2, 3, 4, 5, 6. Add the products, take the remainder `r`
of the sum divided by 11; the check digit is `(11 − r) mod 10`.

For `040 26 000123`: the digits from the right are 3, 2, 1, 0, 0, 0, 6, 2, 0, 4, 0; the products 6, 6, 4, 0,
0, 0, 12, 6, 0, 20, 0 add up to 54; 54 mod 11 = 10; the check digit is 1 and the number `040260001231`.

`checkDigit(body)` returns the digit for eleven digits; `isValidNumber(text)` says whether a text is twelve
digits ending in the right check digit.

## Monthly statement

`summarize(snapshots, month, schedule)` adds up what was assessed in a month (`"2026-03"`). `snapshots` is
what `list()` returns.

- A declaration counts when its status is `assessed`, `paid` or `released` and the date of its acceptance
  **at the office** lies in the month. A declaration accepted at `2026-03-31T16:00:00Z` belongs to April at
  an office nine hours ahead of UTC.
- `totals` adds up the `totals` of the assessments: `customsValue`, `duty`, `excise`, `vat`, `fee`, `total`.
- `byChapter` adds up `customsValue` and `duty` of the lines by chapter of the commodity code, in ascending
  order of the chapter.
- `byOrigin` adds up `customsValue` and `duty` of the lines by country of origin, the country with the
  highest duty first; countries with the same duty in ascending order of their code. Duties are amounts and
  are compared by value.

Result:

    {
      month, count,
      totals: { customsValue, duty, excise, vat, fee, total },
      byChapter: [{ chapter, customsValue, duty }, ...],
      byOrigin: [{ origin, customsValue, duty }, ...]
    }

`count` is the number of declarations that count. A month without any gives zero amounts and empty lists.

## Trade statistics

`statisticalRecords(snapshot, schedule)` turns an assessed declaration (as `get` and `list` return it) into
one record per line, by ascending line number:

    { month, hsCode, origin, netMassKg, value }

- `month` is the month of the date of acceptance at the office.
- `hsCode` is the commodity code in digits, brought to ten digits by adding zeros at the end (`090121` is
  reported as `0901210000`).
- `netMassKg` is the net weight of the line in kilograms as a whole number, rounded half up. The statistics
  do not accept a mass of zero: a weight that would round to 0 is reported as 1.
- `value` is the customs value of the line.

A declaration without an assessment gives no records.

`mergeStatistics(records, currency)` adds up `netMassKg` and `value` of the records that share month,
commodity code and origin, and returns one record for each such group in ascending order of month, then
code, then origin.
