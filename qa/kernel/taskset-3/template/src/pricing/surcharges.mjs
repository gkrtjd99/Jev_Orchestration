// Everything on a quote besides the freight line and the tax. RULES.md, section 4.
import { add, cmp, dec, fromInteger, isZero, max, mul, neg, percentOf, roundTo } from './decimal.mjs';
import { roundMoney } from './currency.mjs';

const PREMIUM_PLACES = 2;

/** Fuel surcharge on the freight charge. */
function fuelSurcharge(card, freight) {
  return roundMoney(percentOf(freight.byWeight, dec(card.fuelSurchargePercent)), card.currency);
}

/** How many pieces of the shipment count as oversize on this card. */
export function oversizePieces(pieces, card) {
  const limit = dec(card.oversize.longestSideOverCm);
  const isOversize = (piece) => [piece.lengthCm, piece.widthCm, piece.heightCm].some((side) => cmp(dec(side), limit) > 0);
  return pieces.filter(isOversize).length;
}

/** Insurance premium on the declared value, never below the card's minimum premium. */
function insurancePremium(request, card) {
  const premium = roundTo(percentOf(dec(request.declaredValue), dec(card.insurance.percent)), PREMIUM_PLACES);
  return max(premium, dec(card.insurance.minimumPremium));
}

/**
 * The lines that follow the freight line, in quote order: [{ code, amount }] with decimal amounts.
 * `freight` is what freightCharge() returned. Lines that come out as zero are dropped.
 */
export function surchargeLines(request, card, freight) {
  const lines = [];
  const fuel = fuelSurcharge(card, freight);
  lines.push({ code: 'fuel', amount: fuel });
  if (card.remoteDestinations.includes(request.destination)) {
    lines.push({ code: 'remote', amount: dec(card.remoteAreaFee) });
  }
  const oversize = oversizePieces(request.pieces, card);
  if (oversize > 0) {
    lines.push({ code: 'oversize', amount: mul(dec(card.oversize.feePerPiece), fromInteger(oversize)) });
  }
  if (request.dangerousGoods === true) {
    lines.push({ code: 'dangerousGoods', amount: dec(card.dangerousGoodsFee) });
  }
  if (request.insured === true) {
    lines.push({ code: 'insurance', amount: insurancePremium(request, card) });
  }
  if (request.discountPercent !== undefined) {
    const transport = add(freight.amount, fuel);
    lines.push({ code: 'discount', amount: roundMoney(percentOf(transport, neg(dec(request.discountPercent))), card.currency) });
  }
  return lines.filter((line) => !isZero(line.amount));
}
