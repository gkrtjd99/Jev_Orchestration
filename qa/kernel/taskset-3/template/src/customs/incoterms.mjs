// Delivery terms of the invoice and what they leave out of the invoice price.
// The customs value is a CIF value: carriage and insurance up to the port of entry belong to it. What has to
// be added depends on what the seller's price already contains. See docs/valuation.md, "Delivery terms".
import { ValidationError } from '../util/errors.mjs';

const ADDITIONS = Object.freeze({
  EXW: { freight: true, insurance: true },
  FCA: { freight: true, insurance: true },
  FOB: { freight: true, insurance: true },
  CFR: { freight: false, insurance: true },
  CPT: { freight: false, insurance: false },
  CIF: { freight: false, insurance: false },
  CIP: { freight: false, insurance: false },
  DAP: { freight: false, insurance: false },
  DDP: { freight: false, insurance: false },
});

export const isIncoterm = (term) => typeof term === 'string' && Object.hasOwn(ADDITIONS, term);

/**
 * What must be added to the invoice price under a delivery term.
 * @returns {{freight: boolean, insurance: boolean}}
 * @throws {ValidationError} UNKNOWN_INCOTERM
 */
export function additionsFor(term) {
  if (!isIncoterm(term)) throw new ValidationError('UNKNOWN_INCOTERM', `unknown delivery term: ${String(term)}`);
  return { ...ADDITIONS[term] };
}
