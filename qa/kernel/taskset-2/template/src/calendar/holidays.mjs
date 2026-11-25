// Holiday calendars. A calendar says which days a site does not work; see README.md for the fields.
//
//   const calendar = defineCalendar({
//     name: 'KR',
//     weekend: ['sat', 'sun'],
//     fixed: [{ month: 1, day: 1, name: 'New Year' }, { month: 5, day: 5, name: "Children's Day", observe: 'next-weekday' }],
//     floating: [{ month: 11, weekday: 'thu', nth: 4, name: 'Thanksgiving' }],
//     oneOff: [{ date: '2026-06-03', name: 'Local elections' }],
//     workdays: ['2026-02-14'],
//   });
import { ValidationError } from '../util/errors.mjs';
import { WEEKDAYS, addDays, daysInMonth, formatDate, isDate, nthWeekdayOfMonth, weekdayOf } from './dates.mjs';

const OBSERVE = ['none', 'next-weekday', 'nearest-weekday'];
const KNOWN_KEYS = ['name', 'weekend', 'fixed', 'floating', 'oneOff', 'workdays'];
const invalid = (message) => new ValidationError('INVALID_CALENDAR', message);

const isName = (value) => typeof value === 'string' && value.trim() !== '';
const list = (value, what) => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalid(`${what} must be a list`);
  return value;
};

/**
 * Checks a calendar definition and returns the calendar: a frozen object with every optional field filled
 * in. Unknown fields are rejected so that a misspelt one does not silently do nothing.
 * Throws ValidationError('INVALID_CALENDAR').
 */
export function defineCalendar(definition) {
  if (definition === null || typeof definition !== 'object' || Array.isArray(definition)) throw invalid('A calendar definition is an object');
  for (const key of Object.keys(definition)) {
    if (!KNOWN_KEYS.includes(key)) throw invalid(`Unknown field: ${key}`);
  }
  if (!isName(definition.name)) throw invalid('name is required');

  const weekend = list(definition.weekend ?? ['sat', 'sun'], 'weekend');
  if (weekend.some((day) => !WEEKDAYS.includes(day)) || new Set(weekend).size !== weekend.length) throw invalid('weekend must list distinct weekdays');
  if (weekend.length > 6) throw invalid('at least one weekday must be a working day');

  const fixed = list(definition.fixed, 'fixed').map((rule) => {
    if (rule === null || typeof rule !== 'object' || !isName(rule.name)) throw invalid('a fixed holiday needs a name');
    // 29 February is allowed: such a holiday exists in leap years only.
    if (!Number.isInteger(rule.month) || rule.month < 1 || rule.month > 12 || !Number.isInteger(rule.day) || rule.day < 1 || rule.day > daysInMonth(2024, rule.month)) {
      throw invalid(`${rule.name}: not a day of the year`);
    }
    const observe = rule.observe ?? 'none';
    if (!OBSERVE.includes(observe)) throw invalid(`${rule.name}: unknown observe rule ${rule.observe}`);
    return Object.freeze({ month: rule.month, day: rule.day, name: rule.name, observe });
  });

  const floating = list(definition.floating, 'floating').map((rule) => {
    if (rule === null || typeof rule !== 'object' || !isName(rule.name)) throw invalid('a floating holiday needs a name');
    const nthOk = Number.isInteger(rule.nth) && (rule.nth === -1 || (rule.nth >= 1 && rule.nth <= 5));
    if (!Number.isInteger(rule.month) || rule.month < 1 || rule.month > 12 || !WEEKDAYS.includes(rule.weekday) || !nthOk) {
      throw invalid(`${rule.name}: not an nth weekday of a month`);
    }
    return Object.freeze({ month: rule.month, weekday: rule.weekday, nth: rule.nth, name: rule.name });
  });

  const oneOff = list(definition.oneOff, 'oneOff').map((entry) => {
    if (entry === null || typeof entry !== 'object' || !isName(entry.name) || !isDate(entry.date)) throw invalid('a one-off holiday needs a date and a name');
    return Object.freeze({ date: entry.date, name: entry.name });
  });

  const workdays = list(definition.workdays, 'workdays');
  if (workdays.some((date) => !isDate(date))) throw invalid('workdays must be dates');

  return Object.freeze({
    name: definition.name,
    weekend: Object.freeze([...weekend]),
    fixed: Object.freeze(fixed),
    floating: Object.freeze(floating),
    oneOff: Object.freeze(oneOff),
    workdays: Object.freeze([...workdays]),
  });
}

// The holidays of one year on the dates they actually fall on, before any observance is applied.
function actualHolidays(calendar, year) {
  const found = [];
  for (const rule of calendar.fixed) {
    if (rule.day <= daysInMonth(year, rule.month)) found.push({ date: formatDate(year, rule.month, rule.day), name: rule.name, observe: rule.observe });
  }
  for (const rule of calendar.floating) {
    const date = nthWeekdayOfMonth(year, rule.month, rule.weekday, rule.nth);
    if (date !== null) found.push({ date, name: rule.name, observe: 'none' });
  }
  for (const entry of calendar.oneOff) {
    if (Number(entry.date.slice(0, 4)) === year) found.push({ date: entry.date, name: entry.name, observe: 'none' });
  }
  return found;
}

// A holiday that falls on a day off can be observed on a working day instead:
//   'nearest-weekday'  a Saturday holiday is observed on the Friday before, a Sunday holiday on the Monday after
//   'next-weekday'     a holiday on a weekend day is observed on the first day after it that is neither a
//                      weekend day nor a holiday already
// The observed day can lie in the neighbouring year (1 January on a Saturday is observed on 31 December),
// which is why the neighbouring years are computed as well.
function computeYear(calendar, year) {
  const actual = [year - 1, year, year + 1].flatMap((each) => actualHolidays(calendar, each)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const taken = new Set(actual.map((holiday) => holiday.date));
  const all = actual.map((holiday) => ({ date: holiday.date, name: holiday.name, observed: false }));
  for (const holiday of actual) {
    const weekday = weekdayOf(holiday.date);
    let observedOn = null;
    if (holiday.observe === 'nearest-weekday') {
      if (weekday === 'sat') observedOn = addDays(holiday.date, -1);
      if (weekday === 'sun') observedOn = addDays(holiday.date, 1);
      if (observedOn !== null && taken.has(observedOn)) observedOn = null;
    } else if (holiday.observe === 'next-weekday' && calendar.weekend.includes(weekday)) {
      observedOn = addDays(holiday.date, 1);
      while (calendar.weekend.includes(weekdayOf(observedOn)) || taken.has(observedOn)) observedOn = addDays(observedOn, 1);
    }
    if (observedOn !== null) {
      taken.add(observedOn);
      all.push({ date: observedOn, name: `${holiday.name} (observed)`, observed: true });
    }
  }
  const prefix = `${String(year).padStart(4, '0')}-`;
  return all.filter((holiday) => holiday.date.startsWith(prefix)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name < b.name ? -1 : 1));
}

const cache = new WeakMap();

/** The holidays of a year, observed days included, by date: [{ date, name, observed }]. */
export function holidaysInYear(calendar, year) {
  if (!Number.isInteger(year)) throw new ValidationError('INVALID_DATE', `Not a year: ${year}`);
  let years = cache.get(calendar);
  if (!years) cache.set(calendar, years = new Map());
  if (!years.has(year)) years.set(year, Object.freeze(computeYear(calendar, year).map((holiday) => Object.freeze(holiday))));
  return years.get(year);
}

/** True when `date` is a holiday of the calendar, or the day a holiday is observed on. */
export function isHoliday(calendar, date) {
  if (!isDate(date)) throw new ValidationError('INVALID_DATE', `Not a date: ${date}`);
  return holidaysInYear(calendar, Number(date.slice(0, 4))).some((holiday) => holiday.date === date);
}

/** The names of the holidays on `date` (empty on an ordinary day). */
export function holidayNames(calendar, date) {
  if (!isDate(date)) throw new ValidationError('INVALID_DATE', `Not a date: ${date}`);
  return holidaysInYear(calendar, Number(date.slice(0, 4))).filter((holiday) => holiday.date === date).map((holiday) => holiday.name);
}
