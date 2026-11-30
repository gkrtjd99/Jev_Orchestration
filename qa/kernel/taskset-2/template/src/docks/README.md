# docks

Dock appointments for the sites of the depot network. Every site runs on its own wall clock, and the
sites are spread over many time zones, so this is the one place in the code base where "what time is it
there" is decided.

A site is a plain object:

    {
      id: 'newark',
      timeZone: 'America/New_York',     // IANA zone; every wall-clock time of the site is read in it
      docks: ['D1', 'D2', 'D3'],
      turnaroundMinutes: 15,            // optional, default 0
      slotMinutes: 30,                  // optional, default 30
      hours: {                          // weekday -> windows [open, close], see "Opening hours"
        mon: [['06:00', '14:00'], ['14:00', '22:00']],
        sat: [['22:00', '06:00']],
      },
      closedDates: ['2026-12-25'],      // optional
    }

| Module         | What it is for                                                                    |
| -------------- | --------------------------------------------------------------------------------- |
| `zone.mjs`     | wall-clock time <-> instant; works in epoch milliseconds                          |
| `hours.mjs`    | opening hours: `openIntervals(site, date)`, `isOpen(site, from, to)`              |
| `schedule.mjs` | the appointment book: `createSchedule(site)`                                      |
| `standing.mjs` | weekly standing appointments: `occurrences(site, rule, from, to)`                 |

Outside `zone.mjs` instants are exchanged as ISO 8601 strings in UTC, the way `Date.prototype.toISOString`
writes them. Dates are `'YYYY-MM-DD'` and always mean the site's own calendar date. Wall-clock times are
`'YYYY-MM-DDTHH:mm'`.

## Rules

These are the rules operations agreed on. They hold at every site and on every day of the year, the days
on which the clocks change included.

### Time

1. A wall-clock time is read in the site's time zone. `toInstant(local, timeZone)` returns the instant at
   which the site's clocks show it.
2. When the clocks are set back, an hour of wall-clock times occurs twice. Such a time means its **first**
   occurrence.
3. When the clocks are set forward, some wall-clock times do not occur at all. `toInstant` rejects such a
   time with `ValidationError` `NONEXISTENT_LOCAL_TIME`; a carrier cannot arrive at a time that does not
   happen.
4. A site day begins at the first instant at which the site's calendar shows that date
   (`startOfDay(date, timeZone)`) and ends where the next one begins. A day is 23 or 25 hours long when the
   clocks change, and where the clocks change at midnight it does not begin at 00:00.
5. Durations are elapsed time: an appointment of 90 minutes ends 90 minutes after it starts, whatever the
   clocks do in between.

### Opening hours

6. `hours[weekday]` lists the windows that open on that weekday of the site's calendar, each `[open,
   close]` in wall-clock `'HH:mm'`. A close of `'24:00'` is the end of that day. A close that is not later
   than the open is on the next day (a night shift `['22:00', '06:00']`).
7. Opening and closing times are never rejected. Each takes effect at the first instant at which the
   site's clocks show that time or a later one: a time that occurs twice counts the first time, and a time
   the clocks skip takes effect at the moment of the change. A window that is left with no time at all is
   dropped.
8. No window opens on a date listed in `closedDates`. That is all a closed date does: a night shift that
   opened the evening before still runs until its close.
9. Windows that touch or overlap are one stretch of open time, whichever dates they opened on: a window
   that closes at 14:00 and one that opens at 14:00, a `'24:00'` close followed by a `'00:00'` open on the
   next day, a night shift that ends when the morning window begins.
10. `openIntervals(site, date)` returns the windows that open on that date, joined according to rule 9
    among themselves, in order, as `[{ start, end }]`. `isOpen(site, from, to)` is true when the site is
    open during all of `[from, to)`.

### Appointments

11. `book({ dockId, carrier, start, minutes })` books `[start, start + minutes)` on one dock. `start` is
    a site wall-clock time or, to name an exact instant, an ISO 8601 instant ending in `Z`. `minutes` is a
    whole number from 1 to 720. The checks run in this order and the first one that fails decides the
    error: `UNKNOWN_DOCK`, `INVALID_CARRIER`, `INVALID_DURATION`, the start (`INVALID_LOCAL_TIME`,
    `NONEXISTENT_LOCAL_TIME`), all `ValidationError`; then `ConflictError` `OUTSIDE_HOURS` unless the site
    is open during the whole appointment; then `ConflictError` `DOCK_TAKEN`.
12. Two appointments on the same dock must not overlap, and there must be at least `turnaroundMinutes`
    between the end of one and the start of the other, whichever of the two comes first and whichever was
    booked first. The turnaround itself may fall outside opening hours. Docks do not affect each other.
13. `move(id, { start, minutes, dockId })` changes an appointment; what is left out stays as it is (the
    same instant, the same length, the same dock). The appointment keeps its id. Its own current slot is
    not in its way. A move that is refused, for whatever reason, changes nothing.
14. `cancel(id)` removes the appointment and frees its slot. `move` and `cancel` throw `NotFoundError`
    `UNKNOWN_APPOINTMENT` for an id that is not in the book.
15. `appointmentsOn(dockId, date)` lists the appointments of the dock that have any part in that site day
    (rule 4), by start.
16. `freeSlots(dockId, date, minutes)` lists the instants at which an appointment of that length can still
    be booked on the dock. The candidates are, for each interval of `openIntervals(site, date)`, its start
    and every `slotMinutes` of elapsed time after it, up to but not including its end. A candidate is
    listed exactly when `book` would accept it.

### Standing appointments

17. A rule `{ weekday, time, minutes, firstDate, lastDate, everyWeeks }` stands for one appointment on the
    first `weekday` on or after `firstDate` and then every `everyWeeks` weeks (default 1) on the same
    weekday at the same wall-clock `time`, up to and including `lastDate` if there is one.
18. `occurrences(site, rule, from, to)` returns the occurrences on the site dates from `from` to `to`, both
    included, as `[{ date, start, end }]`.
19. A date on which the time does not occur (rule 3), or on which the site is not open during the whole
    appointment, has no occurrence. The other dates are not affected: nothing is moved to make up for it.
