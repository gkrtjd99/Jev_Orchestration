// Record ids: a prefix that tells the kind of record, a hyphen and a six-digit sequence number per kind.
import { ValidationError } from './errors.mjs';

const PREFIXES = Object.freeze({
  carrier: 'car',
  depot: 'dep',
  customer: 'cus',
  zone: 'zon',
  driver: 'drv',
  vehicle: 'veh',
  contract: 'con',
  rate: 'rat',
  contact: 'cnt',
  closure: 'clo',
  gate: 'gat',
  certificate: 'cer',
  equipment: 'eqp',
});
const WIDTH = 6;

export function createIds() {
  const last = new Map();
  return {
    /** The next id of a kind. */
    next(kind) {
      const prefix = PREFIXES[kind];
      if (prefix === undefined) throw new Error(`no id prefix for kind "${kind}"`);
      const number = (last.get(prefix) ?? 0) + 1;
      last.set(prefix, number);
      return `${prefix}-${String(number).padStart(WIDTH, '0')}`;
    },
    /** The highest number issued so far, by prefix. */
    sequences() {
      return Object.fromEntries(last);
    },
    /** Continues after the numbers of an earlier portal. */
    resume(sequences) {
      const known = Object.values(PREFIXES);
      for (const [prefix, number] of Object.entries(sequences)) {
        if (!known.includes(prefix) || !Number.isInteger(number) || number < 0) throw new ValidationError('INVALID_SNAPSHOT');
      }
      last.clear();
      for (const [prefix, number] of Object.entries(sequences)) last.set(prefix, number);
    },
  };
}
