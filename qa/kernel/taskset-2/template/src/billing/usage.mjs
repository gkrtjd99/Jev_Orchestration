// Metered usage: pallet-days in storage, handled parcels, API calls of the booking interface.
import { ValidationError } from '../util/errors.mjs';
import { currencyDigits } from './currencies.mjs';
import { formatDecimal, parseDecimal, parsePositive } from './decimal.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { compareText, requireList, requireRecord, requireText } from './validate.mjs';

/**
 * Adds up usage records per meter.
 * @param {{ meter: string, quantity: string }[]} records  quantities are decimal text; a correction is a
 *                                                         record with a negative quantity
 * @returns {{ meter: string, quantity: string }[]} one entry per meter, ordered by meter name, the
 *          quantity as plain decimal text without trailing zeros (see formatDecimal)
 */
export function aggregateUsage(records) {
  const totals = new Map();
  for (const record of requireList(records, 'usage records')) {
    requireRecord(record, 'usage record');
    const meter = requireText(record.meter, 'meter');
    totals.set(meter, (totals.get(meter) ?? 0) + parseDecimal(record.quantity, 'quantity'));
  }
  return [...totals.keys()].sort(compareText).map((meter) => ({ meter, quantity: formatDecimal(totals.get(meter)) }));
}

/**
 * @typedef {object} Tier
 * @property {string | null} upTo   the last quantity that still belongs to this tier (the tier includes
 *                                  it); null for the last tier, which has no end
 * @property {string} unitPrice     decimal text, finer than the currency ('0.0035')
 * @property {string} [flatFee]     an amount charged once as soon as any usage falls into the tier
 *
 * @typedef {object} UsagePlan
 * @property {'graduated' | 'volume' | 'package'} model
 * @property {Tier[]} [tiers]          graduated and volume: ascending by upTo, the last one with upTo null
 * @property {string} [packageSize]    package: units per package, more than zero
 * @property {string} [packagePrice]   package: amount per package
 * @property {string} [included]       quantity that is free of charge
 * @property {string} [minimum]        the least that is charged, an amount of the currency
 */

function parseTiers(plan, currency) {
  const tiers = requireList(plan.tiers, 'tiers').map((tier) => {
    requireRecord(tier, 'tier');
    return {
      upTo: tier.upTo === null ? Infinity : parsePositive(tier.upTo, 'tier limit'),
      unitPrice: parsePositive(tier.unitPrice, 'unit price'),
      flatFee: tier.flatFee === undefined ? 0 : toPositiveNumber(tier.flatFee, currency, 'flat fee'),
    };
  });
  const ascending = tiers.every((tier, index) => index === 0 || tier.upTo > tiers[index - 1].upTo);
  if (tiers.length === 0 || !ascending || tiers[tiers.length - 1].upTo !== Infinity) {
    throw new ValidationError('BAD_PLAN', 'Tiers must ascend and the last tier must be open-ended');
  }
  return tiers;
}

// Graduated: every tier is charged for the part of the quantity that falls into it.
function graduated(billable, tiers) {
  let value = 0;
  let lower = 0;
  for (const tier of tiers) {
    const units = Math.min(billable, tier.upTo) - lower;
    if (units <= 0) break;
    value += units * tier.unitPrice + tier.flatFee;
    lower = tier.upTo;
  }
  return value;
}

// Volume: the whole quantity is charged at the price of the one tier it ends in.
function volume(billable, tiers) {
  if (billable <= 0) return 0;
  const tier = tiers.find((candidate) => billable <= candidate.upTo);
  return billable * tier.unitPrice + tier.flatFee;
}

/**
 * Prices a metered quantity.
 *
 * The plan's included quantity is taken off first (what is left is the billable quantity, never less than
 * zero). Then, by model:
 *
 * - `graduated`: the tiers are filled one after the other; the charge is the sum over the tiers of the
 *   units in the tier x the tier's unit price, plus the flat fee of every tier that holds any usage.
 * - `volume`: the whole billable quantity x the unit price of the tier it falls into, plus that tier's
 *   flat fee. Nothing is charged for a billable quantity of zero.
 * - `package`: usage is sold in whole packages; a started package counts as a whole one.
 *
 * The charge of a graduated or volume plan is added up without rounding and rounded once with mode
 * `ceiling` (a fraction of a minor unit is charged as a whole unit). Finally the plan's minimum applies.
 *
 * Throws ValidationError BAD_PLAN for a plan that is not well formed.
 *
 * @param {string} quantity   decimal text, not negative
 * @param {UsagePlan} plan
 * @param {string} currency
 * @returns {{ billable: string, charge: string, packages?: number }}  `billable` as plain decimal text;
 *          `packages` (a whole number) only for the package model
 */
export function rateUsage(quantity, plan, currency) {
  const digits = currencyDigits(currency);
  requireRecord(plan, 'plan');
  const used = parsePositive(quantity, 'quantity');
  const included = plan.included === undefined ? 0 : parsePositive(plan.included, 'included quantity');
  const billable = Math.max(0, used - included);
  const result = { billable: formatDecimal(billable) };
  let charge;
  if (plan.model === 'graduated') {
    charge = roundTo(graduated(billable, parseTiers(plan, currency)), digits, 'ceiling');
  } else if (plan.model === 'volume') {
    charge = roundTo(volume(billable, parseTiers(plan, currency)), digits, 'ceiling');
  } else if (plan.model === 'package') {
    const size = parsePositive(plan.packageSize, 'package size');
    if (size === 0) throw new ValidationError('BAD_PLAN', 'A package must hold something');
    const packages = Math.ceil(Number((billable / size).toPrecision(15)));
    charge = packages * toPositiveNumber(plan.packagePrice, currency, 'package price');
    result.packages = packages;
  } else {
    throw new ValidationError('BAD_PLAN', `Unknown pricing model: ${String(plan.model)}`);
  }
  if (plan.minimum !== undefined) charge = Math.max(charge, toPositiveNumber(plan.minimum, currency, 'minimum'));
  result.charge = toText(charge, currency);
  return result;
}
