// The desk itself: its settings, its people and the parcels it looks after.
//
// A desk is one plain object that the commands in commands/ work on. Parcel records are immutable: a
// command that changes a parcel makes the next record with amend() and puts it in place with store().
import { NotFoundError, ValidationError } from '../util/errors.mjs';
import { timestamp } from './days.mjs';
import { formatAmount, formatWeight } from './units.mjs';

/** Roles of the people at the desk, lowest first. */
export const ROLES = Object.freeze(['clerk', 'senior', 'supervisor']);
/** Size classes of the tariff. */
export const SIZE_CLASSES = Object.freeze(['S', 'M', 'L']);
/** Statuses a parcel does not come back from. */
export const CLOSED_STATUSES = Object.freeze(['collected', 'disposed', 'forwarded']);

const SHELF = /^[A-Z]-\d{2}$/;
const DEPOT = /^[A-Z]{3}$/;
const DEFAULTS = Object.freeze({
  utcOffsetMinutes: 540,
  limits: { clerk: 10000, senior: 50000, supervisor: null },
  drawerMaxMinor: 300000,
  shelves: { 'A-01': 6, 'A-02': 6, 'B-01': 4, 'B-02': 4, 'C-01': 2 },
  depots: ['GMP', 'ICN', 'PUS'],
  tariff: {
    freeDays: 7,
    maxStorageDays: 60,
    maxHoldDays: 30,
    dailyMinor: { S: 50, M: 120, L: 300 },
    disposalMinor: { S: 500, M: 900, L: 1500 },
    forwardMinor: { S: 300, M: 600, L: 1200 },
  },
});

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const invalid = (what) => new ValidationError('INVALID_DESK', what);

function readOperators(list) {
  if (!Array.isArray(list) || list.length === 0) throw invalid('a desk needs at least one operator');
  const operators = new Map();
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string' || entry.id === '') throw invalid('an operator needs an id');
    if (!ROLES.includes(entry.role)) throw invalid(`operator ${entry.id} has no known role`);
    if (operators.has(entry.id)) throw invalid(`operator ${entry.id} is listed twice`);
    operators.set(entry.id, Object.freeze({ id: entry.id, role: entry.role, active: entry.active !== false }));
  }
  return operators;
}

function readLimits(limits) {
  const result = {};
  for (const role of ROLES) {
    const limit = limits[role];
    if (limit !== null && !isCount(limit)) throw invalid(`limit of ${role}`);
    result[role] = limit;
  }
  return Object.freeze(result);
}

function readShelves(shelves) {
  const result = new Map();
  for (const [code, capacity] of Object.entries(shelves)) {
    if (!SHELF.test(code) || !isCount(capacity)) throw invalid(`shelf ${code}`);
    result.set(code, capacity);
  }
  return result;
}

function readDepots(depots) {
  if (!Array.isArray(depots) || depots.some((code) => typeof code !== 'string' || !DEPOT.test(code))) throw invalid('depots');
  return Object.freeze([...new Set(depots)].sort());
}

function readTariff(tariff) {
  const result = {};
  for (const key of ['freeDays', 'maxStorageDays', 'maxHoldDays']) {
    if (!isCount(tariff[key])) throw invalid(`tariff.${key}`);
    result[key] = tariff[key];
  }
  for (const table of ['dailyMinor', 'disposalMinor', 'forwardMinor']) {
    for (const size of SIZE_CLASSES) if (!isCount(tariff[table]?.[size])) throw invalid(`tariff.${table}.${size}`);
    result[table] = Object.freeze({ ...tariff[table] });
  }
  return Object.freeze(result);
}

/**
 * A new, empty desk.
 *
 * @param {object} options
 * @param {{ id: string, role: 'clerk' | 'senior' | 'supervisor', active?: boolean }[]} options.operators
 * @param {() => number} [options.clock] milliseconds since the epoch; the system clock by default
 * @param {number} [options.utcOffsetMinutes] offset of the desk's wall clock from UTC
 * @param {{ clerk: number | null, senior: number | null, supervisor: number | null }} [options.limits]
 *   most money, in minor units, that one command of an operator of that role may move; null is no limit
 * @param {number} [options.drawerMaxMinor] most cash the drawer may hold
 * @param {Record<string, number>} [options.shelves] shelf code to the number of parcels it takes
 * @param {string[]} [options.depots] codes of the depots this desk forwards parcels to
 * @param {object} [options.tariff] freeDays, maxStorageDays, maxHoldDays and the fee tables dailyMinor,
 *   disposalMinor and forwardMinor, each from size class to minor units; what is left out keeps its default
 */
export function createDesk(options = {}) {
  if (options === null || typeof options !== 'object') throw invalid('options');
  const clock = options.clock ?? Date.now;
  if (typeof clock !== 'function') throw invalid('clock');
  const utcOffsetMinutes = options.utcOffsetMinutes ?? DEFAULTS.utcOffsetMinutes;
  if (!Number.isSafeInteger(utcOffsetMinutes) || Math.abs(utcOffsetMinutes) > 14 * 60) throw invalid('utcOffsetMinutes');
  const drawerMaxMinor = options.drawerMaxMinor ?? DEFAULTS.drawerMaxMinor;
  if (!isCount(drawerMaxMinor)) throw invalid('drawerMaxMinor');
  return {
    clock,
    utcOffsetMinutes,
    operators: readOperators(options.operators),
    limits: readLimits({ ...DEFAULTS.limits, ...options.limits }),
    shelves: readShelves(options.shelves ?? DEFAULTS.shelves),
    depots: readDepots(options.depots ?? DEFAULTS.depots),
    tariff: readTariff({ ...DEFAULTS.tariff, ...options.tariff }),
    drawerMaxMinor,
    drawerMinor: 0,
    parcels: new Map(),
    journal: [],
    requests: new Map(),
    lastParcel: 0,
    lastVoucher: 0,
  };
}

function seal(record) {
  return Object.freeze({
    ...record,
    hold: record.hold === null ? null : Object.freeze({ ...record.hold }),
    tags: Object.freeze([...record.tags]),
  });
}

/**
 * The first record of a parcel that is being taken in. Nothing is stored yet.
 *
 * @param {object} desk
 * @param {{ id: string }} operator
 * @param {object} fields ref, shelf, sizeClass, weightGrams, recipient, receivedOn, storedUntil, tags
 */
export function firstRecord(desk, operator, fields) {
  return seal({
    ref: fields.ref,
    status: 'stored',
    shelf: fields.shelf,
    sizeClass: fields.sizeClass,
    weightGrams: fields.weightGrams,
    recipient: fields.recipient,
    receivedOn: fields.receivedOn,
    storedUntil: fields.storedUntil,
    hold: null,
    tags: fields.tags,
    chargedMinor: 0,
    waivedMinor: 0,
    paidMinor: 0,
    version: 1,
    updatedAt: timestamp(desk),
    updatedBy: operator.id,
  });
}

/**
 * The next record of a parcel: the given fields replaced, the version one higher, stamped with the
 * desk's clock and the operator. The record passed in is not changed and nothing is stored.
 *
 * @param {object} desk
 * @param {{ id: string }} operator
 * @param {object} parcel the current record
 * @param {object} patch the fields that change
 */
export function amend(desk, operator, parcel, patch) {
  return seal({ ...parcel, ...patch, version: parcel.version + 1, updatedAt: timestamp(desk), updatedBy: operator.id });
}

/** Puts a record in place of the one the desk has for that parcel. */
export function store(desk, record) {
  desk.parcels.set(record.ref, record);
}

/**
 * The current record of a parcel.
 *
 * @param {object} desk
 * @param {string} ref a reference in label form
 */
export function findParcel(desk, ref) {
  const parcel = desk.parcels.get(ref);
  if (!parcel) throw new NotFoundError('UNKNOWN_PARCEL', `the desk has no parcel ${ref}`);
  return parcel;
}

/** The current records of several parcels, in the order of the references. */
export function findParcels(desk, refs) {
  return refs.map((ref) => findParcel(desk, ref));
}

/** What is still owed on a parcel, in minor units. */
export function balanceOf(parcel) {
  return parcel.chargedMinor - parcel.waivedMinor - parcel.paidMinor;
}

/** Whether the parcel is still at the desk. */
export function isOpen(parcel) {
  return !CLOSED_STATUSES.includes(parcel.status);
}

/**
 * A parcel as it is shown to callers: a fresh object, money and weight as text.
 *
 * @param {object} parcel a record
 */
export function view(parcel) {
  return {
    ref: parcel.ref,
    status: parcel.status,
    shelf: parcel.shelf,
    sizeClass: parcel.sizeClass,
    weightKg: formatWeight(parcel.weightGrams),
    recipient: parcel.recipient,
    receivedOn: parcel.receivedOn,
    storedUntil: parcel.storedUntil,
    hold: parcel.hold === null ? null : { ...parcel.hold },
    tags: [...parcel.tags],
    charged: formatAmount(parcel.chargedMinor),
    waived: formatAmount(parcel.waivedMinor),
    paid: formatAmount(parcel.paidMinor),
    balance: formatAmount(balanceOf(parcel)),
    version: parcel.version,
    updatedAt: parcel.updatedAt,
    updatedBy: parcel.updatedBy,
  };
}
