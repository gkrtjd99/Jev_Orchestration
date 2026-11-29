// Rate cards: validation, lane lookup and the freight charge. RULES.md, section 3.
//
// A card is plain data, loaded from the tariff files (see cards.mjs for the ones in production):
//   {
//     currency: 'USD',
//     weightStepKg: '0.5',
//     volumetricDivisor: 5000,                       // cm3 per kg
//     lanes: [{ origin, destination, service, minimumCharge, brackets: [{ upToKg, ratePerKg }] }],
//     fuelSurchargePercent: '12.5',
//     remoteAreaFee: '18.00', remoteDestinations: ['ANC'],
//     oversize: { longestSideOverCm: '120', feePerPiece: '35.00' },
//     dangerousGoodsFee: '45.00',
//     insurance: { percent: '0.35', minimumPremium: '5.00' },
//     tax: { rates: { standard: '10', zero: '0' }, codes: { freight: 'standard', ... } },
//   }
import { NotFoundError, ValidationError } from '../util/errors.mjs';
import { cmp, dec, max, mul } from './decimal.mjs';
import { minorDigits, roundMoney } from './currency.mjs';
import { isAmountText, isNonEmptyString, isPercentText, isPlainObject, isPositiveText } from './fields.mjs';

export const SERVICES = Object.freeze(['standard', 'express']);

/** Every line a quote can carry, in the order the lines appear on it. */
export const LINE_CODES = Object.freeze(['freight', 'fuel', 'remote', 'oversize', 'dangerousGoods', 'insurance', 'discount']);

const RATE_DECIMALS = 6;
const WEIGHT_DECIMALS = 3;

const invalidCard = (message) => new ValidationError('INVALID_CARD', message);

function validateBrackets(brackets, where) {
  if (!Array.isArray(brackets) || brackets.length === 0) throw invalidCard(`${where}: brackets missing`);
  const limits = [];
  let openEnded = 0;
  for (const bracket of brackets) {
    if (!isPlainObject(bracket) || !isAmountText(bracket.ratePerKg, RATE_DECIMALS)) throw invalidCard(`${where}: bad ratePerKg`);
    if (bracket.upToKg === null) { openEnded += 1; continue; }
    if (!isPositiveText(bracket.upToKg, WEIGHT_DECIMALS)) throw invalidCard(`${where}: bad upToKg`);
    const limit = dec(bracket.upToKg);
    if (limits.some((other) => cmp(other, limit) === 0)) throw invalidCard(`${where}: limit ${bracket.upToKg} twice`);
    limits.push(limit);
  }
  if (openEnded > 1) throw invalidCard(`${where}: more than one open-ended bracket`);
}

function validateLanes(lanes, moneyDecimals) {
  if (!Array.isArray(lanes) || lanes.length === 0) throw invalidCard('lanes missing');
  const seen = new Set();
  for (const lane of lanes) {
    if (!isPlainObject(lane) || !isNonEmptyString(lane.origin) || !isNonEmptyString(lane.destination)) throw invalidCard('lane without origin or destination');
    const where = `${lane.origin}-${lane.destination} ${String(lane.service)}`;
    if (!SERVICES.includes(lane.service)) throw invalidCard(`${where}: unknown service`);
    if (!isAmountText(lane.minimumCharge, moneyDecimals)) throw invalidCard(`${where}: bad minimumCharge`);
    validateBrackets(lane.brackets, where);
    const key = JSON.stringify([lane.origin, lane.destination, lane.service]);
    if (seen.has(key)) throw invalidCard(`${where}: listed twice`);
    seen.add(key);
  }
}

function validateTax(tax) {
  if (!isPlainObject(tax) || !isPlainObject(tax.rates) || !isPlainObject(tax.codes)) throw invalidCard('tax missing');
  for (const [code, rate] of Object.entries(tax.rates)) {
    if (!isPercentText(rate)) throw invalidCard(`tax rate ${code} is not a percentage`);
  }
  for (const line of LINE_CODES) {
    if (!Object.hasOwn(tax.rates, tax.codes[line])) throw invalidCard(`no tax code for ${line} lines`);
  }
}

/** Throws ValidationError INVALID_CARD (UNKNOWN_CURRENCY for the currency) unless the card is usable. */
export function validateCard(card) {
  if (!isPlainObject(card)) throw invalidCard('not a card');
  const moneyDecimals = minorDigits(card.currency);
  const isMoney = (value) => isAmountText(value, moneyDecimals);
  if (!isPositiveText(card.weightStepKg, WEIGHT_DECIMALS)) throw invalidCard('bad weightStepKg');
  if (!Number.isSafeInteger(card.volumetricDivisor) || card.volumetricDivisor <= 0) throw invalidCard('bad volumetricDivisor');
  validateLanes(card.lanes, moneyDecimals);
  if (!isPercentText(card.fuelSurchargePercent)) throw invalidCard('bad fuelSurchargePercent');
  if (!isMoney(card.remoteAreaFee)) throw invalidCard('bad remoteAreaFee');
  if (!Array.isArray(card.remoteDestinations) || !card.remoteDestinations.every(isNonEmptyString)) throw invalidCard('bad remoteDestinations');
  if (!isPlainObject(card.oversize) || !isPositiveText(card.oversize.longestSideOverCm, 1) || !isMoney(card.oversize.feePerPiece)) throw invalidCard('bad oversize');
  if (!isMoney(card.dangerousGoodsFee)) throw invalidCard('bad dangerousGoodsFee');
  if (!isPlainObject(card.insurance) || !isPercentText(card.insurance.percent) || !isMoney(card.insurance.minimumPremium)) throw invalidCard('bad insurance');
  validateTax(card.tax);
}

// Lanes are looked up for every quote and the big cards have a few thousand of them.
const laneCache = new Map();

/** The card's lane for origin, destination and service. NotFoundError NO_RATE when the card has none. */
export function findLane(card, origin, destination, service) {
  const key = `${origin}>${destination}`;
  let lane = laneCache.get(key);
  if (lane === undefined) {
    lane = card.lanes.find((entry) => entry.origin === origin && entry.destination === destination && entry.service === service);
    if (lane === undefined) throw new NotFoundError('NO_RATE', `No ${service} rate from ${origin} to ${destination}`);
    laneCache.set(key, lane);
  }
  return lane;
}

// Brackets by ascending limit, the open-ended one (upToKg null) last.
function orderedBrackets(lane) {
  return lane.brackets.sort((a, b) => {
    if (a.upToKg === null) return 1;
    if (b.upToKg === null) return -1;
    return a.upToKg < b.upToKg ? -1 : a.upToKg > b.upToKg ? 1 : 0;
  });
}

/** The bracket a chargeable weight falls into. ValidationError OVER_MAX_WEIGHT above the last limit. */
export function bracketFor(lane, weight) {
  for (const bracket of orderedBrackets(lane)) {
    if (bracket.upToKg === null || cmp(weight, dec(bracket.upToKg)) < 0) return bracket;
  }
  throw new ValidationError('OVER_MAX_WEIGHT', `No bracket of ${lane.origin}-${lane.destination} covers the weight`);
}

/**
 * The freight charge of a shipment on a lane.
 *   bracket         the bracket that applies
 *   byWeight        chargeable weight x the bracket's rate, rounded to the currency
 *   minimumApplied  whether the lane's minimum charge replaces byWeight
 *   amount          the freight line of the quote
 */
export function freightCharge(card, lane, weight) {
  const bracket = bracketFor(lane, weight);
  const byWeight = roundMoney(mul(weight, dec(bracket.ratePerKg)), card.currency);
  const minimum = dec(lane.minimumCharge);
  return { bracket, byWeight, minimumApplied: cmp(byWeight, minimum) < 0, amount: max(byWeight, minimum) };
}
