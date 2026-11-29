// Import charges the depot advances for its customers: customs duty and import VAT.
import { currencyDigits } from './currencies.mjs';
import { parsePositive } from './decimal.mjs';
import { toPositiveNumber, toText } from './money.mjs';
import { roundTo } from './rounding.mjs';
import { requireRecord } from './validate.mjs';

/**
 * @typedef {object} Shipment
 * @property {string} goods        value of the goods
 * @property {string} freight      freight to the border
 * @property {string} [insurance]  zero when left out
 *
 * @typedef {object} Tariff
 * @property {string} dutyRate     percent of the dutiable value
 * @property {string} vatRate      percent
 * @property {string} [deMinimis]  shipments with a customs value up to and including this amount are
 *                                 free of duty (import VAT is still due)
 *
 * @typedef {object} LandedCost
 * @property {string} customsValue  goods + freight + insurance
 * @property {string} dutiable      the customs value as it is declared
 * @property {string} duty
 * @property {string} vatBase       customs value + duty
 * @property {string} vat
 * @property {string} total         customs value + duty + vat
 */

/**
 * The landed cost of an imported shipment.
 *
 * Customs declarations are made in whole units of the currency: the dutiable value is the customs value
 * with everything after the decimal point dropped (in every currency, also the ones with three decimals).
 * Duty is the duty rate on the dutiable value, rounded half-up to the currency, unless the customs value
 * is within the de minimis limit. Import VAT is charged on the undropped customs value plus the duty,
 * rounded half-up to the currency.
 *
 * @param {Shipment} shipment   all amounts not negative
 * @param {Tariff} tariff
 * @param {string} currency
 * @returns {LandedCost}
 */
export function landedCost(shipment, tariff, currency) {
  const digits = currencyDigits(currency);
  requireRecord(shipment, 'shipment');
  requireRecord(tariff, 'tariff');
  const goods = toPositiveNumber(shipment.goods, currency, 'goods');
  const freight = toPositiveNumber(shipment.freight, currency, 'freight');
  const insurance = shipment.insurance === undefined ? 0 : toPositiveNumber(shipment.insurance, currency, 'insurance');
  const dutyRate = parsePositive(tariff.dutyRate, 'duty rate');
  const vatRate = parsePositive(tariff.vatRate, 'VAT rate');
  const deMinimis = tariff.deMinimis === undefined ? null : toPositiveNumber(tariff.deMinimis, currency, 'de minimis limit');

  const customsValue = Number((goods + freight + insurance).toPrecision(15));
  const dutiable = roundTo(customsValue, 0, 'down');
  const exempt = deMinimis !== null && customsValue <= deMinimis;
  const duty = exempt ? 0 : roundTo((dutiable * dutyRate) / 100, digits, 'half-up');
  const vatBase = customsValue + duty;
  const vat = roundTo((vatBase * vatRate) / 100, digits, 'half-up');
  return {
    customsValue: toText(customsValue, currency),
    dutiable: toText(dutiable, currency),
    duty: toText(duty, currency),
    vatBase: toText(vatBase, currency),
    vat: toText(vat, currency),
    total: toText(vatBase + vat, currency),
  };
}
