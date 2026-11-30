// Freight quotes: the entry point of the pricing subsystem.
//
//   quoteShipment(request, card) -> quote
//
// request
//   {
//     origin: 'ICN', destination: 'LAX', service: 'standard' | 'express',
//     pieces: [{ weightKg: '12.5', lengthCm: '40', widthCm: '30', heightCm: '20', quantity: 2 }],
//     insured: true, declaredValue: '1500.00',     // optional; declaredValue is required when insured
//     dangerousGoods: true,                        // optional
//     discountPercent: '7.5',                      // optional
//     taxExempt: true,                             // optional
//   }
// quote
//   {
//     currency: 'USD',
//     chargeableWeightKg: '25', ratePerKg: '6.90', minimumApplied: false,
//     lines: [{ code: 'freight', amount: '172.50', taxCode: 'standard' }, ...],
//     subtotal: '197.51',
//     taxes: [{ code: 'standard', rate: '10', base: '197.51', amount: '19.75' }],
//     tax: '19.75',
//     total: '217.26',
//   }
// The rules behind the numbers are in RULES.md.
import { ValidationError } from '../util/errors.mjs';
import { cmp, dec, fromInteger, sum, toText } from './decimal.mjs';
import { formatMoney, minorDigits } from './currency.mjs';
import { isAmountText, isNonEmptyString, isPercentText, isPlainObject, isPositiveText } from './fields.mjs';
import { findLane, freightCharge, SERVICES, validateCard } from './rates.mjs';
import { chargeableWeight } from './weight.mjs';
import { surchargeLines } from './surcharges.mjs';
import { taxEntries } from './tax.mjs';

const MAX_QUANTITY = 9999;
const HUNDRED = fromInteger(100);

const invalidRequest = (message) => new ValidationError('INVALID_REQUEST', message);
const isOptionalFlag = (value) => value === undefined || typeof value === 'boolean';

function validatePiece(piece, index) {
  if (!isPlainObject(piece)) throw invalidRequest(`piece ${index + 1} is not an object`);
  if (!isPositiveText(piece.weightKg, 3)) throw invalidRequest(`piece ${index + 1}: weightKg must be a positive weight in kg with at most 3 decimals`);
  for (const side of ['lengthCm', 'widthCm', 'heightCm']) {
    if (!isPositiveText(piece[side], 1)) throw invalidRequest(`piece ${index + 1}: ${side} must be a positive length in cm with at most 1 decimal`);
  }
  if (piece.quantity !== undefined && !(Number.isInteger(piece.quantity) && piece.quantity >= 1 && piece.quantity <= MAX_QUANTITY)) {
    throw invalidRequest(`piece ${index + 1}: quantity must be a whole number from 1 to ${MAX_QUANTITY}`);
  }
}

/** Throws ValidationError INVALID_REQUEST unless the request can be quoted in the given currency. */
export function validateRequest(request, currency) {
  if (!isPlainObject(request)) throw invalidRequest('not a request');
  if (!isNonEmptyString(request.origin) || !isNonEmptyString(request.destination)) throw invalidRequest('origin and destination are required');
  if (!SERVICES.includes(request.service)) throw invalidRequest(`unknown service ${String(request.service)}`);
  if (!Array.isArray(request.pieces) || request.pieces.length === 0) throw invalidRequest('at least one piece is required');
  request.pieces.forEach(validatePiece);
  for (const flag of ['insured', 'dangerousGoods', 'taxExempt']) {
    if (!isOptionalFlag(request[flag])) throw invalidRequest(`${flag} must be true or false`);
  }
  if (request.insured === true && !isPositiveText(request.declaredValue, minorDigits(currency))) {
    throw invalidRequest(`declaredValue must be a positive ${currency} amount when the shipment is insured`);
  }
  if (request.discountPercent !== undefined) {
    if (!isPercentText(request.discountPercent) || cmp(dec(request.discountPercent), HUNDRED) > 0) {
      throw invalidRequest('discountPercent must be a percentage from 0 to 100');
    }
  }
}

/**
 * Prices one shipment on one rate card.
 * Throws ValidationError (INVALID_CARD, UNKNOWN_CURRENCY, INVALID_REQUEST, OVER_MAX_WEIGHT) or
 * NotFoundError (NO_RATE).
 */
export function quoteShipment(request, card) {
  validateCard(card);
  validateRequest(request, card.currency);
  const { currency } = card;
  const money = (amount) => formatMoney(amount, currency);

  const weight = chargeableWeight(request.pieces, card);
  const lane = findLane(card, request.origin, request.destination, request.service);
  const freight = freightCharge(card, lane, weight);
  const lines = [{ code: 'freight', amount: freight.amount }, ...surchargeLines(request, card, freight)];
  const taxes = request.taxExempt === true ? [] : taxEntries(lines, card);
  const subtotal = sum(lines.map((line) => line.amount));
  const tax = sum(taxes.map((entry) => entry.amount));

  return {
    currency,
    chargeableWeightKg: toText(weight),
    ratePerKg: freight.bracket.ratePerKg,
    minimumApplied: freight.minimumApplied,
    lines: lines.map((line) => ({ code: line.code, amount: money(line.amount), taxCode: card.tax.codes[line.code] })),
    subtotal: money(subtotal),
    taxes: taxes.map((entry) => ({ code: entry.code, rate: entry.rate, base: money(entry.base), amount: money(entry.amount) })),
    tax: money(tax),
    total: money(sum([subtotal, tax])),
  };
}
