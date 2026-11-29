// Chargeable weight: what a shipment is billed for. RULES.md, section 2.
import { dec } from './decimal.mjs';

/** Actual and volumetric weight of the whole shipment in kg, before the step-up. */
export function shipmentWeights(pieces, card) {
  let actualKg = 0;
  let volumetricKg = 0;
  for (const piece of pieces) {
    const quantity = piece.quantity ?? 1;
    actualKg += Number(piece.weightKg) * quantity;
    const volumeCm3 = Number(piece.lengthCm) * Number(piece.widthCm) * Number(piece.heightCm) * quantity;
    volumetricKg += volumeCm3 / card.volumetricDivisor;
  }
  return { actualKg, volumetricKg };
}

/**
 * The weight the freight charge is based on, as a decimal: the greater of actual and volumetric weight
 * of the shipment, raised to a full weight step of the card.
 */
export function chargeableWeight(pieces, card) {
  const { actualKg, volumetricKg } = shipmentWeights(pieces, card);
  const step = Number(card.weightStepKg);
  const steps = Math.ceil(Math.max(actualKg, volumetricKg) / step);
  return dec((steps * step).toFixed(3));
}
