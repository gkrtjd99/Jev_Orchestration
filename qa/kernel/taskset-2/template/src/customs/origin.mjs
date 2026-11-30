// Preferential origin: does a line qualify for the rate of a trade agreement?
//
// schedule.agreements   { [name]: { members, certificateValidDays, directShipment } }
//   members               country codes and names of country groups
//   certificateValidDays  how many days a certificate of origin is valid
//   directShipment        true when the goods must not pass through a country outside the agreement
// schedule.countryGroups  { [name]: [country codes] }
// The rules are in docs/origin.md.
import { NotFoundError } from '../util/errors.mjs';
import { addDays } from './dates.mjs';

// Member lists with the groups already replaced, by agreement.
const expanded = new Map();

/**
 * The countries of an agreement, groups replaced by their countries: each country once, sorted.
 * @throws {NotFoundError} UNKNOWN_AGREEMENT
 */
export function membersOf(schedule, agreement) {
  const definition = (schedule.agreements ?? {})[agreement];
  if (!definition || !Object.hasOwn(schedule.agreements, agreement)) {
    throw new NotFoundError('UNKNOWN_AGREEMENT', `unknown trade agreement: ${String(agreement)}`);
  }
  if (expanded.has(agreement)) return expanded.get(agreement);
  const groups = schedule.countryGroups ?? {};
  const countries = new Set();
  for (const member of definition.members) {
    for (const country of Object.hasOwn(groups, member) ? groups[member] : [member]) countries.add(country);
  }
  const members = [...countries].sort();
  expanded.set(agreement, members);
  return members;
}

/** The last date on which a certificate issued on `issuedOn` can be used. */
export function lastValidDay(issuedOn, certificateValidDays) {
  return addDays(issuedOn, certificateValidDays);
}

const denied = (reason) => ({ status: 'denied', reason });

/**
 * Decides a preference claim.
 * @param {{agreement: string, certificate?: {number: string, issuedOn: string}}} claim  the claim of the line
 * @param {{origin: string, date: string, transhipment?: string[]}} shipment
 *   origin        country of origin of the line
 *   date          date of acceptance at the office
 *   transhipment  countries the consignment passed through on its way
 * @param {object} schedule
 * @returns {{status: 'granted'} | {status: 'denied', reason: string}}
 */
export function evaluatePreference(claim, shipment, schedule) {
  const agreements = schedule.agreements ?? {};
  if (!Object.hasOwn(agreements, claim.agreement)) return denied('UNKNOWN_AGREEMENT');
  const agreement = agreements[claim.agreement];
  const members = membersOf(schedule, claim.agreement);
  if (!members.includes(shipment.origin)) return denied('NOT_A_MEMBER');
  if (agreement.directShipment) {
    const outside = (shipment.transhipment ?? []).some((country) => !members.includes(country));
    if (outside) return denied('NOT_DIRECT');
  }
  if (!claim.certificate) return denied('NO_CERTIFICATE');
  if (claim.certificate.issuedOn > shipment.date) return denied('CERTIFICATE_NOT_YET_VALID');
  if (shipment.date > lastValidDay(claim.certificate.issuedOn, agreement.certificateValidDays)) return denied('CERTIFICATE_EXPIRED');
  return { status: 'granted' };
}
