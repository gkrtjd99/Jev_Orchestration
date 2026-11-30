# Customs value

The customs value of a line is its CIF value in the home currency: the price on the invoice plus its share
of the carriage and of the insurance up to the port of entry. `valueDeclaration(declaration, context)`
calculates it for every line; `context` is `{ schedule, rates }`.

All amounts in this document are amounts of the home currency unless it says otherwise.

## Exchange rates

The office publishes its rates in a table of entries `{ currency, validFrom, rate, per? }`.

- `rate` is the number of units of the home currency for `per` units of the foreign currency. `per` is left
  out when it is 1. The office quotes the yen per 100: `{ currency: 'JPY', validFrom: '2026-01-05', rate:
  '921.43', per: '100' }` means that 100 JPY are 921.43 KRW.
- The entry that applies to a declaration is the entry of the currency with the latest `validFrom` that is
  not later than the date of acceptance at the office. An entry applies from its `validFrom` on, that day
  included, until a later entry of the same currency takes over.
- When no entry of the currency has started by that date, the conversion fails with `NotFoundError`
  `NO_EXCHANGE_RATE`.

Converting an amount: `amount × rate ÷ per`, calculated exactly and rounded half up to the decimals of the
home currency. It is rounded this one time only. JPY 14,650 at 921.43 per 100 is 134,989.495 and therefore
KRW 134,989.

An amount that is already in the home currency is not looked up in the table; it is brought to the decimals
of the home currency.

Every amount of a declaration is converted by itself at the rate of its own currency: the invoice value of
each line (invoice currency), the freight and the insurance (each in the currency it was declared in).

## Delivery terms

The delivery term of the invoice says what the seller's price already contains, and with that what has to be
added to arrive at a CIF value.

| Delivery term | Freight is added | Insurance is added |
| --- | --- | --- |
| `EXW`, `FCA`, `FOB` | yes | yes |
| `CFR`, `CPT` | no | yes |
| `CIF`, `CIP`, `DAP`, `DDP` | no | no |

Any other term is refused with `ValidationError` `UNKNOWN_INCOTERM`.

What is not added is ignored even when the declaration states it: a freight amount on a `CFR` declaration
has no influence on the customs value.

## Freight

When freight is added, the declaration must state it; otherwise the valuation fails with `ValidationError`
`MISSING_FREIGHT`. The freight of the consignment is converted as a whole and then apportioned over the
lines **by gross weight**.

## Insurance

When insurance is added and the declaration states it, the stated amount is converted as a whole.

When insurance is added and the declaration does not state it, the insurance is deemed to be
`schedule.valuation.deemedInsurancePercent` per cent of the insured value, rounded half up. The insured
value is the invoice value of all lines plus the freight that is added to the consignment (nothing when
freight is not added), both in the home currency.

Either way the insurance is apportioned over the lines **by invoice value** (the converted invoice values).

## Apportionment

`apportion(total, weights, currency)` splits an amount over parts so that the parts add up to the amount
again. It works in the smallest unit of the currency (1 for KRW, 0.01 for USD, 0.001 for KWD):

1. Each part first receives its exact share `total × weight ÷ sum of weights`, cut off to whole smallest
   units.
2. The smallest units that are left over are handed out one at a time, to the parts in the order of what was
   cut off from each: largest cut-off fraction first. Parts with the same cut-off fraction are served in the
   order of the list.

KRW 100 over the weights 1, 5, 1: the exact shares are 14.29, 71.43 and 14.29 (rounded here for display),
so the parts start as 14, 71, 14 and one won is left. The second part lost the most (0.43), so the result is
14, 72, 14. KRW 1,000 over 1, 1, 1 is 334, 333, 333.

A part with weight zero receives nothing. When every weight is zero, an amount of zero gives zero for every
part and any other amount is refused with `ValidationError` `NOTHING_TO_APPORTION`.

In a valuation the list is the list of lines by ascending line number.

## Result

    {
      currency, date,
      lines: [{ lineNo, invoiceValue, freight, insurance, customsValue }, ...],
      totals: { invoiceValue, freight, insurance, customsValue }
    }

- `date` is the date of acceptance at the office.
- `lines` are in ascending order of `lineNo`. `invoiceValue` is the converted invoice value of the line,
  `freight` and `insurance` its shares, `customsValue` the three together.
- `totals.freight` and `totals.insurance` are the amounts that were apportioned (zero when nothing is
  added); the shares of the lines add up to them exactly. `totals.invoiceValue` and `totals.customsValue` are
  the sums over the lines.
