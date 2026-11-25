import test from 'node:test';
import assert from 'node:assert/strict';
import { toInstant, toLocal, startOfDay, addDays, weekdayOf } from '../src/docks/zone.mjs';
import { openIntervals, isOpen } from '../src/docks/hours.mjs';
import { createSchedule } from '../src/docks/schedule.mjs';
import { occurrences } from '../src/docks/standing.mjs';

const NEWARK = {
  id: 'newark',
  timeZone: 'America/New_York',
  docks: ['D1', 'D2', 'D3'],
  turnaroundMinutes: 15,
  slotMinutes: 30,
  hours: {
    mon: [['06:00', '14:00'], ['14:00', '22:00']],
    tue: [['06:00', '14:00'], ['14:00', '22:00']],
    wed: [['06:00', '14:00'], ['14:00', '22:00']],
    thu: [['06:00', '14:00'], ['14:00', '22:00']],
    fri: [['06:00', '12:00'], ['13:00', '22:00']],
    sat: [['22:00', '06:00']],
  },
  closedDates: ['2026-05-25'],
};

const BUSAN = {
  id: 'busan',
  timeZone: 'Asia/Seoul',
  docks: ['A', 'B'],
  hours: { mon: [['09:00', '18:00']], tue: [['09:00', '18:00']], wed: [['09:00', '18:00']], thu: [['09:00', '18:00']], fri: [['09:00', '18:00']] },
};

const utc = (text) => Date.parse(`${text}:00.000Z`);

test('zone: wall-clock times and instants', () => {
  assert.equal(toInstant('2026-05-04T09:00', 'America/New_York'), utc('2026-05-04T13:00'));
  assert.equal(toInstant('2026-01-15T09:00', 'America/New_York'), utc('2026-01-15T14:00'));
  assert.equal(toInstant('2026-05-04T09:00', 'Asia/Seoul'), utc('2026-05-04T00:00'));
  assert.equal(toInstant('2026-07-01T12:30', 'Europe/Amsterdam'), utc('2026-07-01T10:30'));
  assert.equal(toLocal(utc('2026-05-04T13:00'), 'America/New_York'), '2026-05-04T09:00');
  assert.equal(toLocal(utc('2026-12-31T15:30'), 'Asia/Seoul'), '2027-01-01T00:30');
  assert.equal(startOfDay('2026-05-04', 'America/New_York'), utc('2026-05-04T04:00'));
});

test('zone: what is not a time is rejected', () => {
  assert.throws(() => toInstant('2026-03-08T02:30', 'America/New_York'), { name: 'ValidationError', code: 'NONEXISTENT_LOCAL_TIME' });
  assert.throws(() => toInstant('2026-02-30T10:00', 'America/New_York'), { name: 'ValidationError', code: 'INVALID_LOCAL_TIME' });
  assert.throws(() => toInstant('2026-05-04 10:00', 'America/New_York'), { name: 'ValidationError', code: 'INVALID_LOCAL_TIME' });
  assert.throws(() => toInstant('2026-05-04T10:00', 'Mars/Olympus_Mons'), { name: 'ValidationError', code: 'UNKNOWN_TIME_ZONE' });
});

test('zone: calendar helpers', () => {
  assert.equal(addDays('2026-02-27', 2), '2026-03-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(weekdayOf('2026-05-04'), 'mon');
});

test('hours: the windows of a date', () => {
  assert.deepEqual(openIntervals(NEWARK, '2026-05-04'), [{ start: '2026-05-04T10:00:00.000Z', end: '2026-05-05T02:00:00.000Z' }]);
  assert.deepEqual(openIntervals(NEWARK, '2026-05-08'), [
    { start: '2026-05-08T10:00:00.000Z', end: '2026-05-08T16:00:00.000Z' },
    { start: '2026-05-08T17:00:00.000Z', end: '2026-05-09T02:00:00.000Z' },
  ]);
  assert.deepEqual(openIntervals(NEWARK, '2026-05-09'), [{ start: '2026-05-10T02:00:00.000Z', end: '2026-05-10T10:00:00.000Z' }]);
  assert.deepEqual(openIntervals(NEWARK, '2026-05-10'), []);
  assert.deepEqual(openIntervals(NEWARK, '2026-05-25'), []);
});

test('hours: open or not', () => {
  assert.equal(isOpen(NEWARK, '2026-05-04T13:00:00.000Z', '2026-05-04T14:00:00.000Z'), true);
  assert.equal(isOpen(NEWARK, '2026-05-04T17:30:00.000Z', '2026-05-04T19:00:00.000Z'), true);   // 13:30 to 15:00, across the shift change
  assert.equal(isOpen(NEWARK, '2026-05-08T15:30:00.000Z', '2026-05-08T17:30:00.000Z'), false);  // Friday's break
  assert.equal(isOpen(NEWARK, '2026-05-04T09:30:00.000Z', '2026-05-04T10:30:00.000Z'), false);  // starts before opening
  assert.equal(isOpen(NEWARK, '2026-05-10T03:00:00.000Z', '2026-05-10T05:00:00.000Z'), true);   // Saturday's night shift
  assert.equal(isOpen(NEWARK, '2026-05-25T14:00:00.000Z', '2026-05-25T15:00:00.000Z'), false);  // closed date
  assert.throws(() => isOpen(NEWARK, '2026-05-04T14:00:00.000Z', '2026-05-04T14:00:00.000Z'), { code: 'INVALID_RANGE' });
});

test('schedule: booking', () => {
  const schedule = createSchedule(NEWARK);
  const first = schedule.book({ dockId: 'D1', carrier: 'Kestrel Freight', start: '2026-05-04T09:00', minutes: 60 });
  assert.deepEqual({ ...first, id: undefined }, { id: undefined, dockId: 'D1', carrier: 'Kestrel Freight', start: '2026-05-04T13:00:00.000Z', end: '2026-05-04T14:00:00.000Z' });
  assert.throws(() => schedule.book({ dockId: 'D1', carrier: 'Orrin Haulage', start: '2026-05-04T09:30', minutes: 30 }), { name: 'ConflictError', code: 'DOCK_TAKEN' });
  assert.throws(() => schedule.book({ dockId: 'D1', carrier: 'Orrin Haulage', start: '2026-05-04T10:00', minutes: 30 }), { name: 'ConflictError', code: 'DOCK_TAKEN' });
  const afterTurnaround = schedule.book({ dockId: 'D1', carrier: 'Orrin Haulage', start: '2026-05-04T10:15', minutes: 30 });
  assert.equal(afterTurnaround.start, '2026-05-04T14:15:00.000Z');
  assert.equal(schedule.book({ dockId: 'D2', carrier: 'Orrin Haulage', start: '2026-05-04T09:30', minutes: 30 }).dockId, 'D2');
  assert.equal(schedule.book({ dockId: 'D3', carrier: 'Tamsin Lines', start: '2026-05-04T13:00:00.000Z', minutes: 45 }).end, '2026-05-04T13:45:00.000Z');
});

test('schedule: what cannot be booked', () => {
  const schedule = createSchedule(NEWARK);
  const request = { dockId: 'D1', carrier: 'Kestrel Freight', start: '2026-05-04T09:00', minutes: 60 };
  assert.throws(() => schedule.book({ ...request, dockId: 'D9' }), { name: 'ValidationError', code: 'UNKNOWN_DOCK' });
  assert.throws(() => schedule.book({ ...request, carrier: ' ' }), { name: 'ValidationError', code: 'INVALID_CARRIER' });
  assert.throws(() => schedule.book({ ...request, minutes: 0 }), { name: 'ValidationError', code: 'INVALID_DURATION' });
  assert.throws(() => schedule.book({ ...request, minutes: 721 }), { name: 'ValidationError', code: 'INVALID_DURATION' });
  assert.throws(() => schedule.book({ ...request, start: 'tomorrow' }), { name: 'ValidationError', code: 'INVALID_LOCAL_TIME' });
  assert.throws(() => schedule.book({ ...request, start: '2026-05-04T05:30' }), { name: 'ConflictError', code: 'OUTSIDE_HOURS' });
  assert.throws(() => schedule.book({ ...request, start: '2026-05-10T10:00' }), { name: 'ConflictError', code: 'OUTSIDE_HOURS' });
  assert.deepEqual(schedule.appointmentsOn('D1', '2026-05-04'), []);
});

test('schedule: cancel, move and the day list', () => {
  const schedule = createSchedule(BUSAN);
  const morning = schedule.book({ dockId: 'A', carrier: 'Hanbit Logistics', start: '2026-05-06T09:00', minutes: 90 });
  const noon = schedule.book({ dockId: 'A', carrier: 'Daon Express', start: '2026-05-06T12:00', minutes: 60 });
  assert.deepEqual(schedule.appointmentsOn('A', '2026-05-06').map((a) => a.carrier), ['Hanbit Logistics', 'Daon Express']);
  const moved = schedule.move(noon.id, { start: '2026-05-06T15:00' });
  assert.equal(moved.start, '2026-05-06T06:00:00.000Z');
  assert.equal(moved.end, '2026-05-06T07:00:00.000Z');
  assert.equal(schedule.book({ dockId: 'A', carrier: 'Saebyeok Cargo', start: '2026-05-06T12:00', minutes: 60 }).carrier, 'Saebyeok Cargo');
  schedule.cancel(morning.id);
  assert.deepEqual(schedule.appointmentsOn('A', '2026-05-06').map((a) => a.carrier), ['Saebyeok Cargo', 'Daon Express']);
  assert.deepEqual(schedule.appointmentsOn('A', '2026-05-07'), []);
  assert.throws(() => schedule.cancel(morning.id), { name: 'NotFoundError', code: 'UNKNOWN_APPOINTMENT' });
  assert.throws(() => schedule.move('nope', { start: '2026-05-06T10:00' }), { name: 'NotFoundError', code: 'UNKNOWN_APPOINTMENT' });
});

test('schedule: free slots', () => {
  const schedule = createSchedule({ ...BUSAN, slotMinutes: 60 });
  schedule.book({ dockId: 'A', carrier: 'Hanbit Logistics', start: '2026-05-06T11:00', minutes: 120 });
  const local = (slots) => slots.map((slot) => toLocal(Date.parse(slot), 'Asia/Seoul').slice(11));
  assert.deepEqual(local(schedule.freeSlots('A', '2026-05-06', 120)), ['09:00', '13:00', '14:00', '15:00', '16:00']);
  assert.deepEqual(local(schedule.freeSlots('B', '2026-05-06', 480)), ['09:00', '10:00']);
  assert.deepEqual(schedule.freeSlots('A', '2026-05-09', 60), []);
});

test('standing: weekly occurrences', () => {
  const rule = { weekday: 'wed', time: '10:00', minutes: 45, firstDate: '2026-05-04' };
  assert.deepEqual(occurrences(BUSAN, rule, '2026-05-01', '2026-05-20'), [
    { date: '2026-05-06', start: '2026-05-06T01:00:00.000Z', end: '2026-05-06T01:45:00.000Z' },
    { date: '2026-05-13', start: '2026-05-13T01:00:00.000Z', end: '2026-05-13T01:45:00.000Z' },
    { date: '2026-05-20', start: '2026-05-20T01:00:00.000Z', end: '2026-05-20T01:45:00.000Z' },
  ]);
  const fortnightly = { weekday: 'tue', time: '18:00', minutes: 60, firstDate: '2026-05-05', lastDate: '2026-06-20', everyWeeks: 2 };
  assert.deepEqual(occurrences(NEWARK, fortnightly, '2026-05-12', '2026-07-31').map((o) => o.start),
    ['2026-05-19T22:00:00.000Z', '2026-06-02T22:00:00.000Z', '2026-06-16T22:00:00.000Z']);
  assert.deepEqual(occurrences(NEWARK, { ...fortnightly, time: '23:00' }, '2026-05-01', '2026-06-30'), []);
  assert.throws(() => occurrences(NEWARK, { ...fortnightly, weekday: 'tuesday' }, '2026-05-01', '2026-06-30'), { name: 'ValidationError', code: 'INVALID_RULE' });
});
