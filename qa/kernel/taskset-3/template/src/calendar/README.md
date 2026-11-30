# calendar

Which days a site works, and what a point in time means there.

| Module         | What it is for                                                                          |
| -------------- | --------------------------------------------------------------------------------------- |
| `dates.mjs`    | calendar dates `'YYYY-MM-DD'`: adding days and months, weekdays, month lengths            |
| `holidays.mjs` | holiday calendars: `defineCalendar`, `holidaysInYear`, `isHoliday`, `holidayNames`        |
| `business.mjs` | business days: `isBusinessDay`, `nextBusinessDay`, `previousBusinessDay`, `addBusinessDays`, `businessDaysBetween` |
| `zone.mjs`     | site-local time: `localDateTime(instant, timeZone)`, `instantAt(date, time, timeZone)`    |
| `cutoff.mjs`   | the daily cut-off: `receivedOn(site, instant)`, `dueDate(site, instant, businessDays)`    |
| `sites.mjs`    | the calendars and sites in use: `KOREA`, `UNITED_STATES`, `NETHERLANDS`, `BUSAN`, `LONG_BEACH`, `ROTTERDAM` |

## Calendars

`defineCalendar(definition)` checks a definition and returns the calendar the other functions take.

| Field      | Meaning                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| `name`     | required                                                                                             |
| `weekend`  | weekdays the site does not work, default `['sat', 'sun']`                                            |
| `fixed`    | holidays on the same day every year: `{ month, day, name, observe }`                                 |
| `floating` | holidays on the nth weekday of a month: `{ month, weekday, nth, name }`, `nth` 1 to 5 or -1 for last |
| `oneOff`   | holidays on single dates: `{ date, name }`                                                           |
| `workdays` | weekend dates that are worked all the same                                                           |

`observe` says what happens when a fixed holiday falls on a day off: `'none'` (default), `'nearest-weekday'`
(Saturday is observed on the Friday before, Sunday on the Monday after) or `'next-weekday'` (the first day
after it that is neither a weekend day nor a holiday). The observed day is a holiday too, and it can fall
in the neighbouring year.

A business day is a day that is not a holiday and not a weekend day, or a weekend day listed in `workdays`.
Always ask `isBusinessDay`; do not look at the weekday yourself.

## Sites and instants

A site is `{ timeZone, calendar, cutoff }`. Instants are ISO 8601 strings (`'2026-05-04T07:30:00.000Z'`);
dates and times of day without a zone (`'2026-05-04'`, `'16:00'`) are always the site's own.
