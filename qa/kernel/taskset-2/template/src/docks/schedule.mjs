// The appointment book of one site.
//
//   const schedule = createSchedule(site);
//   const appointment = schedule.book({ dockId: 'D1', carrier: 'Kestrel Freight', start: '2026-05-04T09:00', minutes: 60 });
//
// An appointment is { id, dockId, carrier, start, end } with start and end as ISO 8601 instants (UTC).
// The rules are in README.md under "Appointments".
import { ConflictError, NotFoundError, ValidationError } from '../util/errors.mjs';
import { MINUTE, addDays, checkDate, startOfDay, toInstant } from './zone.mjs';
import { checkSite, iso, openBetween, windowsOpening } from './hours.mjs';

export const MAX_MINUTES = 720;
const EXACT_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

export function createSchedule(site) {
  checkSite(site);
  const turnaround = (site.turnaroundMinutes ?? 0) * MINUTE;
  const step = (site.slotMinutes ?? 30) * MINUTE;
  /** id -> { id, dockId, carrier, startMs, endMs } */
  const appointments = new Map();
  let sequence = 0;

  const view = (entry) => ({ id: entry.id, dockId: entry.dockId, carrier: entry.carrier, start: iso(entry.startMs), end: iso(entry.endMs) });

  function requireDock(dockId) {
    if (!site.docks.includes(dockId)) throw new ValidationError('UNKNOWN_DOCK', `No dock ${dockId} at ${site.id}`);
    return dockId;
  }

  function requireMinutes(minutes) {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) throw new ValidationError('INVALID_DURATION', `minutes must be a whole number from 1 to ${MAX_MINUTES}`);
    return minutes;
  }

  function requireEntry(id) {
    const entry = appointments.get(id);
    if (!entry) throw new NotFoundError('UNKNOWN_APPOINTMENT', `No appointment ${id}`);
    return entry;
  }

  // A start is either a site wall-clock time or an exact instant (ISO 8601 ending in Z).
  function startOf(start) {
    if (typeof start === 'string' && EXACT_INSTANT.test(start)) {
      const instant = Date.parse(start);
      if (Number.isNaN(instant)) throw new ValidationError('INVALID_LOCAL_TIME', `Not a time: ${start}`);
      return instant;
    }
    return toInstant(start, site.timeZone);
  }

  // The appointment that leaves no room for [startMs, endMs) on the dock, if there is one. An appointment
  // keeps its dock until its turnaround is over.
  function blocker(dockId, startMs, endMs, ignoreId) {
    for (const other of appointments.values()) {
      if (other.dockId !== dockId || other.id === ignoreId) continue;
      if (startMs < other.endMs + turnaround && other.startMs < endMs) return other;
    }
    return null;
  }

  function requireRoom(dockId, startMs, endMs, ignoreId) {
    if (!openBetween(site, startMs, endMs)) throw new ConflictError('OUTSIDE_HOURS', `${site.id} is not open for all of that time`);
    const other = blocker(dockId, startMs, endMs, ignoreId);
    if (other) throw new ConflictError('DOCK_TAKEN', `${dockId} is taken by ${other.id}`);
  }

  function book(request) {
    if (request === null || typeof request !== 'object') throw new ValidationError('INVALID_REQUEST', 'A booking is an object');
    const dockId = requireDock(request.dockId);
    if (typeof request.carrier !== 'string' || request.carrier.trim() === '') throw new ValidationError('INVALID_CARRIER', 'carrier is required');
    const minutes = requireMinutes(request.minutes);
    const startMs = startOf(request.start);
    const endMs = startMs + minutes * MINUTE;
    requireRoom(dockId, startMs, endMs, null);
    sequence += 1;
    const entry = { id: `${site.id ?? 'site'}-${String(sequence).padStart(5, '0')}`, dockId, carrier: request.carrier.trim(), startMs, endMs };
    appointments.set(entry.id, entry);
    return view(entry);
  }

  function cancel(id) {
    const entry = requireEntry(id);
    appointments.delete(id);
    return view(entry);
  }

  // Takes the appointment out of the book, so that it is not in its own way, and books it again.
  function move(id, changes = {}) {
    const entry = requireEntry(id);
    if (changes === null || typeof changes !== 'object') throw new ValidationError('INVALID_REQUEST', 'changes is an object');
    appointments.delete(id);
    return book({
      dockId: changes.dockId ?? entry.dockId,
      carrier: entry.carrier,
      start: changes.start ?? iso(entry.startMs),
      minutes: changes.minutes ?? (entry.endMs - entry.startMs) / MINUTE,
    });
  }

  function appointmentsOn(dockId, date) {
    requireDock(dockId);
    const dayStart = startOfDay(checkDate(date), site.timeZone);
    const dayEnd = startOfDay(addDays(date, 1), site.timeZone);
    return [...appointments.values()]
      .filter((entry) => entry.dockId === dockId && entry.startMs < dayEnd && entry.endMs > dayStart)
      .sort((a, b) => a.startMs - b.startMs)
      .map(view);
  }

  function freeSlots(dockId, date, minutes) {
    requireDock(dockId);
    const length = requireMinutes(minutes) * MINUTE;
    // Each appointment keeps its dock busy until its turnaround is over.
    const busy = [...appointments.values()]
      .filter((entry) => entry.dockId === dockId)
      .map((entry) => ({ from: entry.startMs, until: entry.endMs + turnaround }));
    const slots = [];
    for (const window of windowsOpening(site, date)) {
      for (let at = window.start; at + length <= window.end; at += step) {
        if (busy.some((taken) => at < taken.until && taken.from < at + length)) continue;
        slots.push(iso(at));
      }
    }
    return slots;
  }

  return { book, cancel, move, appointmentsOn, freeSlots };
}
