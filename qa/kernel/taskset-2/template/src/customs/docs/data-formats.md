# Data formats

## Decimal texts

A figure is a text of digits, optionally followed by a point and more digits: `"1250"`, `"0.45359237"`,
`"12.50"`. There is no sign, no exponent, no thousands separator and no surrounding space. Numbers of the
language (`12.5`) are not figures. A text that is not a figure is refused with `ValidationError`
`INVALID_DECIMAL`.

Two figures are compared by their value: `"9"` is less than `"10"`, and `"2.50"` equals `"2.5"`.

## Money

| Currency | Decimals |
| --- | --- |
| KRW, JPY | 0 |
| USD, EUR, GBP, CNY | 2 |
| KWD, BHD | 3 |

Any other currency code is refused with `ValidationError` `UNKNOWN_CURRENCY`.

An amount that is **given to** the subsystem is a figure with no more decimals than its currency has:
`"12"`, `"12.5"` and `"12.50"` are amounts of USD, `"12.345"` is not (`ValidationError` `INVALID_AMOUNT`
where a function checks it).

An amount that is **returned** has exactly the decimals of its currency: `"12.50"` USD, `"1250"` KRW,
`"0.125"` KWD.

## Dates and instants

A date is a calendar date `YYYY-MM-DD` that exists: `2024-02-29` is a date, `2026-02-29`, `2026-04-31` and
`2026-13-01` are not.

An instant is a date, `T`, a time to the minute or finer (seconds and up to three decimals of a second are
optional) and a zone, which is `Z` or an offset such as `+09:00`: `2026-03-09T18:00:00Z`,
`2026-03-10T03:00+09:00` (the same moment), `2026-03-09T13:00:00.250-05:00` (a quarter of a second later).

**The date at the office** at an instant is the calendar date at the customs office at that moment. The
office is `schedule.utcOffsetMinutes` minutes ahead of UTC all year (540 for the present schedule). All three
instants above fall on 10 March 2026 at an office nine hours ahead of UTC. `localDate(instant,
utcOffsetMinutes)` gives this date.

Day counts are whole calendar days: from 25 March to 28 March is 3 days.

Saturdays, Sundays and the holidays handed to a function are not business days.

## Quantities and units

A quantity is `{ value, unit }` with a figure and one of these units:

| Unit | Dimension | Base unit | One unit in base units |
| --- | --- | --- | --- |
| `KG` | mass | `KG` | 1 |
| `G` | mass | `KG` | 0.001 |
| `T` | mass | `KG` | 1000 |
| `LB` | mass | `KG` | 0.45359237 |
| `EA` | count | `EA` | 1 |
| `DZ` | count | `EA` | 12 |
| `TH` | count | `EA` | 1000 |
| `L` | volume | `L` | 1 |
| `ML` | volume | `L` | 0.001 |
| `HL` | volume | `L` | 100 |
| `M` | length | `M` | 1 |
| `CM` | length | `M` | 0.01 |

Units are written in upper case. An unknown unit is refused with `ValidationError` `UNKNOWN_UNIT`.
Conversions are exact. Quantities of different dimensions cannot be converted into each other or compared;
where a rule needs a quantity in a unit of another dimension, the call fails with `ValidationError`
`UNIT_MISMATCH`.

## Commodity codes

A commodity code is 6, 8 or 10 digits. It may be written with dots or spaces between groups
(`8471.30.0000`, `8471 30`); the subsystem works with the digits only (`normalizeHs`). The first two digits
are the chapter. Chapters 01 to 97 are in use, except chapter 77, which the Harmonized System keeps in
reserve. A code of another length, with other characters or in a chapter that is not in use is refused with
`ValidationError` `INVALID_HS_CODE`.

Tables refer to goods by **prefix**: 2, 4, 6, 8 or 10 digits, written with or without dots. A prefix covers
every code that starts with its digits. Where a rule says that *the* entry for a code applies, it is the
entry with the longest prefix that covers the code, wherever it stands in the table. Where a rule says that
*every* entry that covers the code applies, it means all of them.

## Countries

Countries are two upper-case letters (`KR`, `VN`). Schedules list countries in the same form.

## Declarations

    {
      importerId, acceptedAt, arrivalDate, incoterm, currency,
      freight?: { amount, currency }, insurance?: { amount, currency },
      transhipment?: [country, ...],
      lines: [
        { lineNo, hsCode, description?, origin, quantity, netWeight, grossWeight, invoiceValue,
          preference?: { agreement, certificate?: { number, issuedOn } },
          licences?: [{ type, number, validUntil }] },
        ...
      ]
    }

`validateDeclaration(declaration)` returns every problem as `{ path, code }`, in the order of this table,
the lines in the order they are listed. An acceptable declaration has no problems.

| Path | Requirement | Code |
| --- | --- | --- |
| `importerId` | a text that is not blank | `MISSING_IMPORTER` |
| `acceptedAt` | an instant | `INVALID_INSTANT` |
| `arrivalDate` | a date | `INVALID_DATE` |
| `incoterm` | one of the delivery terms of `docs/valuation.md` | `UNKNOWN_INCOTERM` |
| `currency` | a currency of the table above (the invoice currency) | `UNKNOWN_CURRENCY` |
| `freight.currency` | when freight is given: a currency | `UNKNOWN_CURRENCY` |
| `freight.amount` | when freight is given in a known currency: an amount of that currency | `INVALID_AMOUNT` |
| `insurance.currency` | when insurance is given: a currency | `UNKNOWN_CURRENCY` |
| `insurance.amount` | when insurance is given in a known currency: an amount of that currency | `INVALID_AMOUNT` |
| `transhipment` | when given: a list of countries | `INVALID_COUNTRY` |
| `lines` | a list with at least one line | `NO_LINES` |
| `lines[i]` | an object | `INVALID_LINE` |
| `lines[i].lineNo` | a whole number, 1 or more | `INVALID_LINE_NO` |
| `lines[i].lineNo` | not used by an earlier line | `DUPLICATE_LINE_NO` |
| `lines[i].hsCode` | a commodity code | `INVALID_HS_CODE` |
| `lines[i].origin` | a country | `INVALID_COUNTRY` |
| `lines[i].quantity` | a quantity above zero in a known unit | `INVALID_QUANTITY` |
| `lines[i].netWeight` | a quantity above zero in a unit of mass | `INVALID_WEIGHT` |
| `lines[i].grossWeight` | a quantity above zero in a unit of mass | `INVALID_WEIGHT` |
| `lines[i].grossWeight` | not lighter than the net weight | `GROSS_BELOW_NET` |
| `lines[i].invoiceValue` | an amount of the invoice currency (zero is allowed) | `INVALID_AMOUNT` |
| `lines[i].preference` | when given: an agreement name, and if there is a certificate, its number and a date of issue | `INVALID_PREFERENCE` |
| `lines[i].licences` | when given: a list of licences with type, number and a date `validUntil` | `INVALID_LICENCE` |

`i` is the position of the line in `lines`, counted from 0. The net and the gross weight of a line may be
given in different units; what is compared is the weight (a gross weight of `1 T` is heavier than a net
weight of `950 KG`). `GROSS_BELOW_NET` is only reported when both weights are acceptable by themselves, and
the invoice value is only checked when the invoice currency is known.

Something that is not an object at all has the single problem `{ path: '', code: 'INVALID_DECLARATION' }`.

`assertValidDeclaration(declaration)` returns the declaration when it has no problems and throws
`ValidationError` `INVALID_DECLARATION` otherwise. `assessDeclaration` and the register refuse a declaration
with problems in this way; the functions for the single steps (valuation, duty, taxes ...) expect what they
are given to have been checked.

Line numbers need not be consecutive and lines need not be listed in the order of their numbers. Results
list lines by ascending line number.

## Entry sheets

Brokers hand in the lines of a declaration as text, one line of text per line of the declaration:

    lineNo | hsCode | origin | quantity unit | net weight unit | gross weight unit | invoice value | description

    1 | 8471.30.0000 | CN | 1,250 EA | 2,750.5 KG | 3,100 KG | 1,250,000.50 | Laptops 14" | grey

- Fields are separated by `|`. Space around a field is not part of it.
- The description is the last field and everything after the seventh `|` belongs to it, further `|`
  included: the description above is `Laptops 14" | grey`.
- Figures may be written with commas as thousands separators. Every comma is dropped: the invoice value
  above is `1250000.50`, the quantity `1250`. The figures are not checked further here; that is the business of
  `validateDeclaration`.
- A quantity or weight is a figure, space, and a unit.
- The line number is digits and becomes a number; the other fields stay texts.
- A line of text with fewer than eight fields, a line number that is not digits, or a quantity or weight
  that is not "figure unit" is refused with `ValidationError` `MALFORMED_ENTRY_LINE`.

`parseEntrySheet(text)` reads a whole sheet. Empty lines and lines whose first character that is not a space
is `#` are skipped.
