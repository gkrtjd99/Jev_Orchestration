# After the assessment: storage, refunds, payments on account

## Storage in bond

    schedule.storage = { freeDays: 7, ratePer100KgWeek: '1200' }

Goods wait in the bonded warehouse from their arrival until they are released.

- **Days in bond** count the day of arrival and the day of release (the date of the release at the office):
  goods that arrive on 1 March and are released on 1 March were 1 day in bond, released on 8 March 8 days.
- The first `freeDays` days are free. The days after them are chargeable.
- Storage is charged by the **started week**: 1 to 7 chargeable days are one week, 8 to 14 two weeks, and so
  on. No chargeable days, no charge.
- The weight is the gross weight, charged by the **started 100 kg**: 100 kg are one unit, 100.5 kg two.

    charge = ratePer100KgWeek × units of 100 kg × weeks

With the schedule above, 1,240 kg (13 units) that arrive on 1 March and are released on 14 March (14 days in
bond, 7 chargeable, 1 week) cost 15,600; released on 15 March (8 chargeable days, 2 weeks) 31,200.

`storageCharge(grossWeight, arrivalDate, releasedAt, schedule)`; `daysInBond` and `startedWeeks` are its
steps.

## Refund on re-export

    schedule.refund = { claimDays: 365 }

Duty is refunded on goods that leave the country again. A line can be re-exported in parts, each part with a
claim of its own.

- A claim can be made from the day of release up to `claimDays` days after it, that last day included
  (`lastClaimDay`, `isClaimInTime`).
- The quantities of all claims on a line together cannot exceed the imported quantity (`ConflictError`
  `REFUND_EXCEEDS_IMPORT`). A claim needs a quantity above zero (`ValidationError` `INVALID_QUANTITY`).
- What an importer has been refunded on a line **after** a claim is always

      duty × quantity re-exported so far ÷ quantity imported, rounded down

  and the claim pays the difference between that and what had been refunded before it. The refunds of the
  parts therefore add up to the duty exactly when everything has left again: duty 1,000 on 3 pieces
  re-exported one at a time is refunded as 333, 333 and 334.

`refundForClaim({ duty, imported, earlier, claimed }, schedule)` returns the refund of one claim; `earlier`
lists the quantities of the earlier claims on the line.

## Payments on account

Importers with an account pay several assessments at once. `allocatePayment(items, amount, currency)` says
which open items a payment settles. An item is `{ number, dueDate, outstanding }`.

- The items are served by due date, the earliest first. Items due on the same day are served in ascending
  order of their declaration number.
- Each item receives what it has outstanding, as long as the payment lasts; the item at which it runs out
  receives the rest.
- The result lists the items that received something, in the order they were served, as `{ number, amount }`,
  and what is left of the payment when every item is settled (`unallocated`, zero otherwise).

The items may be listed in any order. Declaration numbers are twelve digits (`docs/lifecycle.md`).

`totalOutstanding(items, currency)` adds up what is outstanding.
