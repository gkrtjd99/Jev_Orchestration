# Freight quote rules

Signed off by finance. `quoteShipment(request, card)` in `quote.mjs` prices one shipment on one rate card
according to these rules; the shapes of the request, the card and the quote are described at the top of
`quote.mjs` and `rates.mjs`.

## 1. Numbers

- Every weight, dimension, rate, percentage and amount is decimal text and is calculated with exactly.
  Nothing is rounded except where a rule below says "rounded".
- "Rounded" always means: to the minor unit of the card's currency (two decimals for USD, EUR and GBP, none
  for JPY and KRW, three for KWD and BHD), ties away from zero. 0.125 becomes 0.13 and -0.125 becomes -0.13.
- Percentages can have up to four decimals (12.5, 8.875, 0.0625) and are applied exactly as written.
- The request and the card are read-only inputs. Quoting never changes them, and it works when they are
  deeply frozen. A quote depends on nothing but the request and the card it was asked for.

## 2. Chargeable weight

- Actual weight: `weightKg x quantity`, added up over the pieces. `quantity` is 1 when it is left out.
- Volumetric weight: `lengthCm x widthCm x heightCm x quantity`, added up over the pieces, divided by the
  card's `volumetricDivisor`.
- The chargeable weight is the greater of the two (compared for the shipment as a whole, not piece by
  piece), raised to the next multiple of the card's `weightStepKg`. A weight that already is a multiple
  stays as it is. A weight that is above a multiple by any amount, however small, is raised: 12.5000002 kg
  on a card with 0.5 kg steps is charged as 13 kg.

## 3. Freight

- The lane is the card's entry for the request's origin, destination and service. Without one the quote
  fails with NotFoundError `NO_RATE`.
- A lane's brackets can be listed in any order. The bracket that applies is the one with the lowest
  `upToKg` that is not below the chargeable weight, so a bracket includes its own limit. A bracket with
  `upToKg: null` has no limit. If the weight is above every limit of a lane that has no such bracket, the
  quote fails with ValidationError `OVER_MAX_WEIGHT`.
- Freight = chargeable weight x the bracket's `ratePerKg`, rounded. If that is less than the lane's
  `minimumCharge`, the freight is the minimum charge and `minimumApplied` is true.

## 4. The other lines

After the freight line, in this order:

| code             | when                                             | amount |
|------------------|--------------------------------------------------|--------|
| `fuel`           | always                                           | `fuelSurchargePercent` of the freight line (that is, after the minimum charge), rounded |
| `remote`         | the destination is one of `remoteDestinations`   | `remoteAreaFee` |
| `oversize`       | a piece has a side longer than `oversize.longestSideOverCm` (a side of exactly that length is not longer) | `oversize.feePerPiece` for every such piece; a piece entry with quantity 3 is three pieces |
| `dangerousGoods` | `dangerousGoods` is true                         | `dangerousGoodsFee` |
| `insurance`      | `insured` is true                                | `insurance.percent` of `declaredValue`, rounded, but at least `insurance.minimumPremium` |
| `discount`       | `discountPercent` is given                       | minus `discountPercent` of (freight + fuel), rounded; a negative amount |

A line whose amount comes out as zero is left out. The freight line is always there.

## 5. Tax

- Every line carries the tax code the card assigns to its line code (`tax.codes`).
- For each tax code on the quote: the base is the sum of the lines with that code, and the tax is the
  code's rate (a percentage, `tax.rates`) of the base, rounded once. Tax is not calculated line by line.
- `taxes` lists the codes in the order in which they first appear on the lines. A code with rate 0 is
  listed with amount zero.
- When the request is `taxExempt`, `taxes` is empty and the tax is zero.

## 6. Totals and text

- `subtotal` is the sum of the lines, `tax` the sum of the tax amounts, `total` = subtotal + tax.
- Amounts are written with exactly the decimals of the currency: `172.50` USD, `1250` JPY, `1.235` KWD.
- `chargeableWeightKg` is written without trailing zeros: `12.5`, `13`. `ratePerKg` and the tax `rate` are
  repeated as the card writes them.
