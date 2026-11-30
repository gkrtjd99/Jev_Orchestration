# Deadlines, interest and penalties

## Payment

    schedule.payment = { dueDays: 15, dailyInterestPercent: '0.022' }

The amounts of an assessment are due `dueDays` days after the date of acceptance at the office. If that day
is not a business day, they are due on the first business day after it. Holidays can follow a weekend and a
weekend can follow a holiday; the due date is the first day that is neither.

`paymentDueDate(acceptedAt, schedule, holidays)` returns the due date. `rollForward(date, holidays)` is the
second step by itself: the date when it is a business day, otherwise the first business day after it.

A declaration accepted at `2026-03-09T18:00:00Z` was accepted on 10 March at the office (nine hours ahead of
UTC) and is due on 25 March 2026. A declaration accepted on 30 January 2026 would be due on Saturday
14 February; Monday 16 to Wednesday 18 February are holidays, so it is due on Thursday 19 February.

## Interest on late payment

Paying on the due date is in time. Every day after the due date, up to and including the day of payment, is
a day of delay: a payment on the day after the due date is 1 day late, a payment three days after it 3 days
(`daysLate(dueDate, paidOn)`).

    interest = amount × dailyInterestPercent ÷ 100 × days of delay

calculated exactly and rounded down to the decimals of the home currency. KRW 7,425,295 paid 3 days late at
0.022 per cent a day costs 4,900.69..., that is KRW 4,900. A payment in time bears no interest.

`lateInterest(amount, dueDate, paidOn, schedule)`: `dueDate` is the due date above and `paidOn` the date of
payment at the office.

## Late filing

    schedule.filing = {
      days: 30,
      tiers: [
        { upToDays: 20, percent: '0.5' },
        { upToDays: 50, percent: '1' },
        { upToDays: 80, percent: '1.5' },
        { upToDays: null, percent: '2' },
      ],
      maximum: '5000000',
    }

Goods must be declared within `days` days of their arrival: the filing deadline is the date of arrival plus
`days` days (`filingDeadline`). It is not moved for weekends or holidays.

The delay is the number of days from the filing deadline to the date at the office on which the declaration
was lodged. A declaration lodged on or before the deadline bears no penalty.

The tiers are listed in ascending order of `upToDays`, and this order matters; the last tier has `upToDays:
null` and takes every longer delay. A tier covers delays up to and including its `upToDays`: with the tiers
above a delay of 20 days is charged 0.5 per cent and a delay of 21 days 1 per cent.

    penalty = total customs value × percent ÷ 100, rounded down, but not more than `maximum`

`filingPenalty(arrivalDate, lodgedAt, customsValue, schedule)`. Goods that arrived on 10 January 2026 must
be declared by 9 February. Lodged at `2026-03-01T10:00:00+09:00` the declaration is 20 days late; with a
customs value of KRW 40,000,000 the penalty is KRW 200,000.
