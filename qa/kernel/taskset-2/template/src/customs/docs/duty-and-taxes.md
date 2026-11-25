# Duty and taxes

All amounts are amounts of the home currency (`schedule.currency`).

## Finding the tariff entry

`schedule.tariff` lists entries `{ prefix, validFrom, validTo?, measure, preferential? }`.

- An entry applies from `validFrom` to `validTo`, both days included. An entry without `validTo` (left out
  or `null`) has no end.
- The entry for a line is the entry with the longest prefix among the entries that apply on the date of
  acceptance at the office. An entry that does not apply on that date is not considered at all, so a shorter
  prefix can take over when the longer one has run out.
- A code that no applicable entry covers fails with `NotFoundError` `NO_TARIFF`. Every line needs a tariff
  entry, also when the duty is decided by a quota or by the low-value relief.

`findTariff(schedule, hsCode, date)`.

## Measures

`computeDuty(measure, basis, currency)` charges a measure on `basis = { customsValue, quantity, netWeight }`.

| Measure | Duty before rounding |
| --- | --- |
| `{ type: 'free' }` | 0 |
| `{ type: 'advalorem', ratePercent }` | value part |
| `{ type: 'specific', amount, per?, unit }` | quantity part |
| `{ type: 'compound', ratePercent, amount, per?, unit }` | value part + quantity part |
| `{ type: 'alternative', ratePercent, amount, per?, unit, choose? }` | the higher of the two parts, or the lower when `choose` is `'lower'` |

- **Value part**: `customsValue × ratePercent ÷ 100`.
- **Quantity part**: `amount × Q ÷ per`, where `Q` is the quantity of the line expressed in `unit` and
  `per` is 1 when left out (`{ amount: '15300', per: '100', unit: 'KG' }` is 15,300 for every 100 kg).
  When `unit` is a unit of mass, `Q` is the **net weight** of the line. For any other unit `Q` is the
  declared quantity; it must be of the same dimension as `unit` (`ValidationError` `UNIT_MISMATCH`
  otherwise). `Q` is converted exactly: 30 `DZ` under a measure per `EA` are 360.
- **Alternative** measures compare the two parts as calculated, before any rounding.
- **Rounding**: the duty is rounded **down** to the decimals of the home currency, once, after the whole
  expression of the table has been calculated.

A measure of another shape is refused with `ValidationError` `INVALID_MEASURE`.

## Preference

A line that claims a preference is decided by `docs/origin.md`. When the claim is granted and the tariff
entry has a measure for the agreement (`entry.preferential[agreement]`), the duty is calculated under both
measures, each rounded as above. The preferential duty is charged only when it is lower than the general
duty; a preferential rate never makes goods dearer. The `basis` of the line is `'preferential'` when the
preferential duty was charged and `'mfn'` otherwise (claim refused, no measure for the agreement, or not
lower).

## Tariff quotas

A quota `{ id, prefix, year, amount, unit, inQuotaPercent, outOfQuotaPercent }` lets a limited quantity
enter at `inQuotaPercent` in a calendar year; what exceeds it pays `outOfQuotaPercent`. Both are ad valorem
rates. `createQuotaLedger(definitions)` makes a ledger that keeps count:

| Call | Result |
| --- | --- |
| `find(hsCode, date)` | a copy of the definition of the quota for the code in the year of `date` (longest prefix), or `null` |
| `remaining(id)` | what is left of the quota |
| `draw(id, quantity)` | takes the quantity as far as the quota reaches; returns `{ drawn, excess }` |
| `release(id, quantity)` | gives a quantity back; returns what is left afterwards |

The ledger counts in the base unit of the quota's unit (a quota of 400 `T` is 400,000 `KG`) and reports
`remaining`, `drawn` and `excess` in that unit as figures without superfluous zeros (`"380000"`, `"12.5"`).
`draw` and `release` take a quantity `{ value, unit }` in any unit of the same dimension (`UNIT_MISMATCH`
otherwise). An unknown id fails with `NotFoundError` `UNKNOWN_QUOTA`; giving back more than was drawn with
`ConflictError` `QUOTA_RELEASE_EXCEEDS_USE`.

When the ledger of the context has a quota for a line, the quota decides the duty of the line instead of the
tariff measure, and a preference claim, though still decided and reported, does not change the duty:

1. The quantity of the line is its net weight when the quota is counted in mass and its declared quantity
   otherwise, in the base unit (`UNIT_MISMATCH` when the declared quantity is of another dimension).
2. The part inside the quota is the quantity as far as the quota still reaches. Within one declaration the
   lines are served by ascending line number, and a line finds what the earlier lines of the same
   declaration left.
3. `quotaDuty(customsValue, quantity, inQuota, definition, currency)`: the customs value inside the quota is
   `customsValue × inQuota ÷ quantity`, rounded half up; the rest of the customs value is outside. Each of
   the two values is charged its rate and rounded down; the duty is the sum.

KRW 17,597,654 for 20,000 kg of which 5,000 kg are inside a quota at 5 and 513 per cent: 4,399,414 inside
(rounded up from .5) and 13,198,240 outside; 219,970 + 67,706,971 = 67,926,941.

**Assessing never draws.** `assessDeclaration` only looks at what remains; assessing the same declaration
twice gives the same result and leaves the ledger as it was. The quantities are drawn when the register
records the assessment (`docs/lifecycle.md`).

## Excise

`schedule.excise` lists entries `{ prefix, ratePercent, exemptAmount? }`. The entry for the code applies;
goods without an entry bear no excise.

    base   = customs value + duty
    excise = (base − exemptAmount) × ratePercent ÷ 100, rounded down

`exemptAmount` is 0 when left out. Only what exceeds the exempt amount is taxed; a base that does not exceed
it bears no excise. A watch with a base of 2,592,000 under `{ ratePercent: '20', exemptAmount: '2000000' }`
bears 118,400.

`computeExcise({ hsCode, customsValue, duty }, schedule)`.

## Value added tax

`schedule.vat = { ratePercent, exempt?, reduced? }`.

    base = customs value + duty + excise
    VAT  = base × rate ÷ 100, rounded down

The rate is `ratePercent`, unless the code is covered by a prefix of `exempt` (no VAT) or has an entry in
`reduced` (`[{ prefix, ratePercent }]`, the entry for the code applies). `exempt` wins over `reduced`.

`computeVat({ hsCode, customsValue, duty, excise }, schedule)`; `vatRateFor(hsCode, schedule)` gives the rate
or `null` for exempt goods.

## Low-value relief

`schedule.deMinimis = { amount, excluded? }`. A declaration gets the relief when

- the customs value of all its lines together is not more than `amount` (a consignment worth exactly the
  amount gets the relief), and
- none of its lines is covered by a prefix of `excluded`. One excluded line takes the relief from the whole
  declaration.

A schedule without `deMinimis` gives no relief. `qualifiesForDeMinimis(totalCustomsValue, hsCodes, schedule)`.

With the relief every line has duty 0 and VAT 0, the `basis` of every line is `'deminimis'`, no quota is
looked at or drawn, and no processing fee is charged. Excise is charged as always (on a base with duty 0).

## Processing fee

`schedule.fees = { ratePercent, minimum, maximum, includedLines, perExtraLine }`.

1. The percentage fee is `total customs value × ratePercent ÷ 100`, rounded half up to the decimals of the
   home currency.
2. It is raised to `minimum` when it is lower and cut to `maximum` when it is higher.
3. For every line beyond `includedLines` the declaration pays `perExtraLine` on top. The line charge is not
   subject to `minimum` or `maximum`.

With `{ ratePercent: '0.2', minimum: '5000', maximum: '120000', includedLines: 5, perExtraLine: '700' }`: a
declaration worth 30,000,000 with 6 lines pays 60,000 + 700 = 60,700; one worth 76,520,385 with 7 lines pays
120,000 + 1,400 = 121,400.

`processingFee(totalCustomsValue, lineCount, schedule)`.

## Prohibitions and licences

`schedule.restrictions` lists rules `{ prefix, kind, origins?, licence? }`. **Every** rule that covers the
code of a line concerns the line, not only the one with the longest prefix; a rule with `origins` concerns
only goods originating in one of those countries.

| Rule | Finding |
| --- | --- |
| `kind: 'prohibited'` | `PROHIBITED` |
| `kind: 'licence'`, the line has no licence of type `licence` | `LICENCE_REQUIRED` |
| `kind: 'licence'`, the line has licences of that type but none that is still valid | `LICENCE_EXPIRED` |

A licence is valid up to and including its `validUntil`, compared with the date of acceptance at the office.

`checkRestrictions(line, schedule, date)` returns the findings of a line as `{ lineNo, code, prefix }`, in
the order of the rules in the schedule; `prefix` is the prefix of the rule in digits. Findings do not stop
the assessment. They stop the release (`docs/lifecycle.md`).

## Assessment

`assessDeclaration(declaration, context)` with `context = { schedule, rates, holidays?, quotas? }`:

1. The declaration is checked (`docs/data-formats.md`).
2. It is valued (`docs/valuation.md`).
3. The low-value relief is decided on the total customs value.
4. Each line, by ascending line number: preference, tariff entry, duty (relief, else quota, else measure and
   preference), excise, VAT.
5. Findings of all lines, by ascending line number.
6. Processing fee, totals, due date (`docs/deadlines.md`).

Result:

    {
      currency, date, dueDate, deMinimis,
      lines: [{ lineNo, hsCode, customsValue, preference, basis, duty, excise, vat, total, quota? }, ...],
      totals: { customsValue, duty, excise, vat, fee, total },
      findings: [{ lineNo, code, prefix }, ...]
    }

- `date` is the date of acceptance at the office, `dueDate` the payment due date, `deMinimis` whether the
  relief was given.
- `lines` are in ascending order of `lineNo`; `hsCode` is the code in digits.
- `preference` is `{ status: 'none' }` for a line without a claim, otherwise the decision of
  `evaluatePreference`.
- `basis` is `'mfn'`, `'preferential'`, `'quota'` or `'deminimis'`.
- `total` of a line is duty + excise + VAT.
- `quota` is present only on lines whose duty was decided by a quota, whether or not the quota still had
  room: `{ id, quantity, unit }` with the id of the quota and the quantity of the line inside the quota in the
  base unit `unit`, written like the quantities of the ledger (`"20000"`, `"0"` when nothing was left).
- `totals.customsValue`, `duty`, `excise` and `vat` are the sums over the lines, `fee` is the processing
  fee, and `totals.total` is duty + excise + VAT + fee.
