import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, daysBetween, daysInMonth, isDate, monthOf, nthWeekdayOfMonth, weekdayOf } from '../src/calendar/dates.mjs';
import { defineCalendar, holidayNames, holidaysInYear, isHoliday } from '../src/calendar/holidays.mjs';
import { addBusinessDays, businessDaysBetween, isBusinessDay, nextBusinessDay, previousBusinessDay } from '../src/calendar/business.mjs';
import { instantAt, localDateTime } from '../src/calendar/zone.mjs';
import { dueDate, receivedOn } from '../src/calendar/cutoff.mjs';
import { BUSAN, KOREA, LONG_BEACH, NETHERLANDS, ROTTERDAM, UNITED_STATES } from '../src/calendar/sites.mjs';

test('dates: arithmetic', () => {
  assert.equal(addDays('2026-02-27', 3), '2026-03-02');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(daysBetween('2026-12-25', '2027-01-04'), 10);
  assert.equal(weekdayOf('2026-05-04'), 'mon');
  assert.equal(weekdayOf('1969-12-28'), 'sun');
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2100, 2), 28);
  assert.equal(monthOf('2026-05-04'), '2026-05');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-03-15', -4), '2025-11-15');
  assert.equal(nthWeekdayOfMonth(2026, 11, 'thu', 4), '2026-11-26');
  assert.equal(nthWeekdayOfMonth(2026, 5, 'mon', -1), '2026-05-25');
  assert.equal(nthWeekdayOfMonth(2026, 2, 'mon', 5), null);
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2026-2-9'), false);
});

test('holidays: definitions are checked', () => {
  assert.throws(() => defineCalendar({ weekend: ['sat', 'sun'] }), { name: 'ValidationError', code: 'INVALID_CALENDAR' });
  assert.throws(() => defineCalendar({ name: 'X', weekend: ['sat', 'sunday'] }), { code: 'INVALID_CALENDAR' });
  assert.throws(() => defineCalendar({ name: 'X', fixed: [{ month: 2, day: 30, name: 'Nope' }] }), { code: 'INVALID_CALENDAR' });
  assert.throws(() => defineCalendar({ name: 'X', oneOff: [{ date: '2026-02-30', name: 'Nope' }] }), { code: 'INVALID_CALENDAR' });
  assert.throws(() => defineCalendar({ name: 'X', oneoff: [] }), { code: 'INVALID_CALENDAR' });
  assert.deepEqual(defineCalendar({ name: 'X' }).weekend, ['sat', 'sun']);
});

test('holidays: fixed, floating and observed days', () => {
  assert.equal(isHoliday(UNITED_STATES, '2026-11-26'), true);
  assert.equal(isHoliday(UNITED_STATES, '2026-07-03'), true);                    // 4 July 2026 is a Saturday
  assert.deepEqual(holidayNames(UNITED_STATES, '2026-07-03'), ['Independence Day (observed)']);
  assert.equal(isHoliday(UNITED_STATES, '2027-12-31'), true);                    // 1 January 2028 is a Saturday
  assert.equal(isHoliday(KOREA, '2026-03-02'), true);                            // 1 March 2026 is a Sunday
  assert.equal(isHoliday(KOREA, '2026-03-03'), false);
  assert.equal(isHoliday(KOREA, '2026-09-25'), true);
  assert.deepEqual(holidaysInYear(NETHERLANDS, 2026).map((holiday) => holiday.date),
    ['2026-01-01', '2026-04-03', '2026-04-06', '2026-04-27', '2026-05-14', '2026-05-25', '2026-12-25', '2026-12-26']);
});

test('business days', () => {
  const shifts = defineCalendar({ name: 'shifts', weekend: ['fri', 'sat'], oneOff: [{ date: '2026-05-10', name: 'Stocktaking' }], workdays: ['2026-05-09'] });
  assert.equal(isBusinessDay(KOREA, '2026-05-05'), false);
  assert.equal(isBusinessDay(KOREA, '2026-05-06'), true);
  assert.equal(isBusinessDay(shifts, '2026-05-08'), false);
  assert.equal(isBusinessDay(shifts, '2026-05-09'), true);
  assert.equal(isBusinessDay(shifts, '2026-05-10'), false);
  assert.equal(nextBusinessDay(KOREA, '2026-09-23'), '2026-09-28');
  assert.equal(previousBusinessDay(KOREA, '2026-02-19'), '2026-02-13');
  assert.equal(addBusinessDays(KOREA, '2026-05-01', 3), '2026-05-07');
  assert.equal(addBusinessDays(KOREA, '2026-05-02', 1), '2026-05-04');
  assert.equal(addBusinessDays(KOREA, '2026-05-02', -1), '2026-05-01');
  assert.equal(addBusinessDays(KOREA, '2026-05-02', 0), '2026-05-02');
  assert.equal(addBusinessDays(UNITED_STATES, '2028-01-03', -1), '2027-12-30');
  assert.equal(businessDaysBetween(KOREA, '2026-04-30', '2026-05-08'), 5);
});

test('zone: site-local time', () => {
  assert.deepEqual(localDateTime('2026-05-04T07:30:00.000Z', 'Asia/Seoul'), { date: '2026-05-04', time: '16:30' });
  assert.deepEqual(localDateTime('2026-05-04T05:30:00.000Z', 'America/Los_Angeles'), { date: '2026-05-03', time: '22:30' });
  assert.equal(new Date(instantAt('2026-05-04', '16:00', 'America/Los_Angeles')).toISOString(), '2026-05-04T23:00:00.000Z');
  assert.equal(new Date(instantAt('2026-03-08', '03:30', 'America/Los_Angeles')).toISOString(), '2026-03-08T10:30:00.000Z');
  assert.equal(new Date(instantAt('2026-10-25', '02:30', 'Europe/Amsterdam')).toISOString(), '2026-10-25T00:30:00.000Z');
  assert.throws(() => instantAt('2026-03-29', '02:30', 'Europe/Amsterdam'), { name: 'ValidationError', code: 'NONEXISTENT_LOCAL_TIME' });
  assert.throws(() => localDateTime('yesterday', 'Asia/Seoul'), { name: 'ValidationError', code: 'INVALID_INSTANT' });
});

test('cut-off: the day something counts as received', () => {
  assert.equal(receivedOn(BUSAN, '2026-05-04T05:59:00.000Z'), '2026-05-04');     // 14:59 in Busan
  assert.equal(receivedOn(BUSAN, '2026-05-04T06:00:00.000Z'), '2026-05-06');     // 15:00, and 5 May is a holiday
  assert.equal(receivedOn(BUSAN, '2026-05-02T01:00:00.000Z'), '2026-05-04');     // a Saturday morning
  assert.equal(receivedOn(LONG_BEACH, '2026-05-05T01:00:00.000Z'), '2026-05-05'); // still Monday evening there, after the cut-off
  assert.equal(receivedOn(ROTTERDAM, '2026-04-02T12:29:00.000Z'), '2026-04-02');
  assert.equal(receivedOn(ROTTERDAM, '2026-04-02T12:30:00.000Z'), '2026-04-07');
  assert.equal(dueDate(BUSAN, '2026-09-22T03:00:00.000Z', 2), '2026-09-28');
  assert.equal(dueDate(BUSAN, '2026-09-22T03:00:00.000Z', 0), '2026-09-22');
  assert.throws(() => dueDate(BUSAN, '2026-09-22T03:00:00.000Z', -1), { name: 'ValidationError', code: 'INVALID_TERMS' });
  assert.throws(() => receivedOn({ ...BUSAN, cutoff: '3pm' }, '2026-05-04T05:59:00.000Z'), { name: 'ValidationError', code: 'INVALID_SITE' });
});
