// Tags: short words on a parcel that the shelf lists and the handover screen show ("fragile", "id-check").
import { ValidationError } from '../util/errors.mjs';

const TAG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Most tags a parcel carries. The label has room for eight. */
export const MAX_TAGS = 8;
/** Longest tag. */
export const MAX_TAG_LENGTH = 20;

/**
 * One tag as typed: case and blanks around it are forgiven.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function readTag(value) {
  const tag = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (tag.length > MAX_TAG_LENGTH || !TAG.test(tag)) throw new ValidationError('INVALID_TAG', `not a tag: ${String(value)}`);
  return tag;
}

/**
 * A list of tags as typed. Comes back sorted and without repeats; a parcel's tags are always kept that
 * way.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
export function readTags(value) {
  if (!Array.isArray(value)) throw new ValidationError('INVALID_TAG', 'tags are a list');
  return [...new Set(value.map(readTag))].sort();
}

/** The tags of a parcel after adding some and removing others, sorted and without repeats. */
export function mergeTags(current, add, remove) {
  return [...new Set([...current, ...add])].filter((tag) => !remove.includes(tag)).sort();
}
