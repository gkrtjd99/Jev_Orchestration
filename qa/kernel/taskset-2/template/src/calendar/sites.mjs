// The calendars and sites of the depot network. Holidays that follow the lunar calendar are entered per
// year as one-off dates when the official calendar for the year is published.
import { defineCalendar } from './holidays.mjs';

export const KOREA = defineCalendar({
  name: 'KR',
  fixed: [
    { month: 1, day: 1, name: 'New Year' },
    { month: 3, day: 1, name: 'Independence Movement Day', observe: 'next-weekday' },
    { month: 5, day: 5, name: "Children's Day", observe: 'next-weekday' },
    { month: 6, day: 6, name: 'Memorial Day' },
    { month: 8, day: 15, name: 'Liberation Day', observe: 'next-weekday' },
    { month: 10, day: 3, name: 'National Foundation Day', observe: 'next-weekday' },
    { month: 10, day: 9, name: 'Hangul Day', observe: 'next-weekday' },
    { month: 12, day: 25, name: 'Christmas Day', observe: 'next-weekday' },
  ],
  oneOff: [
    { date: '2026-02-16', name: 'Seollal holiday' },
    { date: '2026-02-17', name: 'Seollal' },
    { date: '2026-02-18', name: 'Seollal holiday' },
    { date: '2026-05-24', name: "Buddha's Birthday" },
    { date: '2026-05-25', name: "Buddha's Birthday (observed)" },
    { date: '2026-06-03', name: 'Local elections' },
    { date: '2026-09-24', name: 'Chuseok holiday' },
    { date: '2026-09-25', name: 'Chuseok' },
    { date: '2026-09-26', name: 'Chuseok holiday' },
    { date: '2027-02-06', name: 'Seollal holiday' },
    { date: '2027-02-07', name: 'Seollal' },
    { date: '2027-02-08', name: 'Seollal holiday' },
    { date: '2027-02-09', name: 'Seollal (observed)' },
    { date: '2027-05-13', name: "Buddha's Birthday" },
    { date: '2027-09-14', name: 'Chuseok holiday' },
    { date: '2027-09-15', name: 'Chuseok' },
    { date: '2027-09-16', name: 'Chuseok holiday' },
  ],
});

export const UNITED_STATES = defineCalendar({
  name: 'US',
  fixed: [
    { month: 1, day: 1, name: "New Year's Day", observe: 'nearest-weekday' },
    { month: 6, day: 19, name: 'Juneteenth', observe: 'nearest-weekday' },
    { month: 7, day: 4, name: 'Independence Day', observe: 'nearest-weekday' },
    { month: 11, day: 11, name: 'Veterans Day', observe: 'nearest-weekday' },
    { month: 12, day: 25, name: 'Christmas Day', observe: 'nearest-weekday' },
  ],
  floating: [
    { month: 1, weekday: 'mon', nth: 3, name: 'Martin Luther King Jr. Day' },
    { month: 2, weekday: 'mon', nth: 3, name: "Washington's Birthday" },
    { month: 5, weekday: 'mon', nth: -1, name: 'Memorial Day' },
    { month: 9, weekday: 'mon', nth: 1, name: 'Labor Day' },
    { month: 10, weekday: 'mon', nth: 2, name: 'Columbus Day' },
    { month: 11, weekday: 'thu', nth: 4, name: 'Thanksgiving Day' },
  ],
});

export const NETHERLANDS = defineCalendar({
  name: 'NL',
  fixed: [
    { month: 1, day: 1, name: 'Nieuwjaarsdag' },
    { month: 4, day: 27, name: 'Koningsdag' },
    { month: 12, day: 25, name: 'Eerste Kerstdag' },
    { month: 12, day: 26, name: 'Tweede Kerstdag' },
  ],
  oneOff: [
    { date: '2026-04-03', name: 'Goede Vrijdag' },
    { date: '2026-04-06', name: 'Tweede Paasdag' },
    { date: '2026-05-14', name: 'Hemelvaartsdag' },
    { date: '2026-05-25', name: 'Tweede Pinksterdag' },
    { date: '2027-03-26', name: 'Goede Vrijdag' },
    { date: '2027-03-29', name: 'Tweede Paasdag' },
    { date: '2027-05-06', name: 'Hemelvaartsdag' },
    { date: '2027-05-17', name: 'Tweede Pinksterdag' },
  ],
});

export const BUSAN = Object.freeze({ timeZone: 'Asia/Seoul', calendar: KOREA, cutoff: '15:00' });
export const LONG_BEACH = Object.freeze({ timeZone: 'America/Los_Angeles', calendar: UNITED_STATES, cutoff: '16:00' });
export const ROTTERDAM = Object.freeze({ timeZone: 'Europe/Amsterdam', calendar: NETHERLANDS, cutoff: '14:30' });
