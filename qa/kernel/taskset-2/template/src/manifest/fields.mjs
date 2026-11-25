// What each column of a manifest may hold and how it is stored. See FORMAT.md, sections 4 and 5.
// A parser takes the text of one field and returns the stored value, or throws a FieldError whose code
// goes into the error list of the import.
import { foldWidth } from './width.mjs';
import { MAX_GRAMS, centsFrom, gramsFrom, isUnit } from './units.mjs';

/** A field that cannot be accepted. Never leaves the importer. */
export class FieldError extends Error {
  constructor(code) {
    super(code);
    this.name = 'FieldError';
    this.code = code;
  }
}

const reject = (code) => { throw new FieldError(code); };

const ID = /^[A-Z0-9-]{3,20}$/;
const WEIGHT = /^(\d+(?:\.\d+)?)\s*([a-z]*)$/;
const PIECES = /^\d+$/;
const VALUE = /^\d{1,13}(?:\.\d{1,2})?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const MAX_PIECES = 9999;

function shipmentId(raw) {
  const id = raw.trim().toUpperCase();
  if (id === '') reject('MISSING_VALUE');
  if (!ID.test(id)) reject('INVALID_ID');
  return id;
}

function consignee(raw) {
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (name === '') reject('MISSING_VALUE');
  return name;
}

function weight(raw) {
  // Scales in Busan and Incheon print full-width digits and units.
  const text = foldWidth(raw).trim().toLowerCase();
  if (text === '') reject('MISSING_VALUE');
  const match = WEIGHT.exec(text);
  if (!match) reject('INVALID_WEIGHT');
  const unit = match[2] === '' ? 'kg' : match[2];
  if (!isUnit(unit)) reject('INVALID_WEIGHT');
  const grams = gramsFrom(match[1], unit);
  if (grams < 1 || grams > MAX_GRAMS) reject('INVALID_WEIGHT');
  return grams;
}

function pieces(raw) {
  const text = foldWidth(raw).trim();
  if (text === '') return 1;
  if (!PIECES.test(text)) reject('INVALID_PIECES');
  const count = Number(text);
  if (count < 1 || count > MAX_PIECES) reject('INVALID_PIECES');
  return count;
}

function declaredValue(raw) {
  const text = raw.trim();
  if (text === '') return null;
  if (!VALUE.test(text)) reject('INVALID_VALUE');
  return centsFrom(text);
}

function existsInCalendar(year, month, day) {
  if (month < 1 || month > 12 || day < 1) return false;
  // Day 0 of the following month is the last day of this one. setUTCFullYear keeps years below 100 as they are.
  const last = new Date(0);
  last.setUTCFullYear(year, month, 0);
  return day <= last.getUTCDate();
}

function readyDate(raw) {
  const text = raw.trim();
  if (text === '') return null;
  const match = DATE.exec(text);
  if (!match || !existsInCalendar(Number(match[1]), Number(match[2]), Number(match[3]))) reject('INVALID_DATE');
  return text;
}

function notes(raw) {
  return raw.normalize('NFC');
}

/** Parser of every column, by column name. */
export const PARSERS = {
  shipment_id: shipmentId,
  consignee,
  weight,
  pieces,
  declared_value: declaredValue,
  ready_date: readyDate,
  notes,
};
