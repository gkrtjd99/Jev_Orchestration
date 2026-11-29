// Refund of duty on goods that leave the country again (drawback).
//
// schedule.refund = { claimDays }
// The rules are in docs/after-assessment.md, "Refund on re-export".
import { ConflictError, ValidationError } from '../util/errors.mjs';
import { addDays } from './dates.mjs';
import { exact, isZero, order, over, plus, times, ZERO } from './exact.mjs';
import { moneyValue, toMoney } from './money.mjs';

/** The last date on which a refund can be claimed for goods released on `releasedOn`. */
export function lastClaimDay(releasedOn, schedule) {
  return addDays(releasedOn, schedule.refund.claimDays);
}

/** True when a claim made on `claimedOn` is in time. */
export function isClaimInTime(releasedOn, claimedOn, schedule) {
  return claimedOn >= releasedOn && claimedOn <= lastClaimDay(releasedOn, schedule);
}

/** Duty refundable once `quantity` of `imported` has left again. */
function entitlement(duty, quantity, imported, currency) {
  return exact(toMoney(over(times(duty, quantity), imported), currency, 'down'));
}

/**
 * The refund to pay for one claim.
 * @param {{duty: string, imported: string, earlier: string[], claimed: string}} claim
 *   duty      duty paid on the line, an amount of the home currency
 *   imported  quantity of the line as it was declared
 *   earlier   quantities of the earlier claims on the same line, in the same unit
 *   claimed   quantity of this claim, in the same unit, above zero
 * @param {object} schedule
 * @returns {string} an amount of the home currency
 * @throws {ConflictError} REFUND_EXCEEDS_IMPORT when more would have left than came in
 * @throws {ValidationError} INVALID_QUANTITY when the claimed quantity is zero
 */
export function refundForClaim(claim, schedule) {
  const home = schedule.currency;
  const duty = moneyValue(claim.duty, home);
  const imported = exact(claim.imported);
  const claimed = exact(claim.claimed);
  if (isZero(claimed) || isZero(imported)) throw new ValidationError('INVALID_QUANTITY', 'a claim needs a quantity above zero');
  const before = claim.earlier.reduce((total, quantity) => plus(total, exact(quantity)), ZERO);
  const after = plus(before, claimed);
  if (order(after, imported) > 0) throw new ConflictError('REFUND_EXCEEDS_IMPORT', 'more re-exported than imported');
  return toMoney(entitlement(duty, claimed, imported, home), home);
}
