// The rate cards in production. Tariff changes are made here and reviewed by finance.
const allLines = (code) => ({ freight: code, fuel: code, remote: code, oversize: code, dangerousGoods: code, discount: code });

const parcelBrackets = (rates) => [
  { upToKg: '10', ratePerKg: rates[0] },
  { upToKg: '30', ratePerKg: rates[1] },
  { upToKg: '70', ratePerKg: rates[2] },
];

/** Courier parcels up to 70 kg, air. Weighed to the 100 g. */
export const parcelCard = {
  currency: 'USD',
  weightStepKg: '0.1',
  volumetricDivisor: 5000,
  lanes: [
    { origin: 'ICN', destination: 'LAX', service: 'standard', minimumCharge: '24.00', brackets: parcelBrackets(['8.40', '6.90', '5.75']) },
    { origin: 'ICN', destination: 'LAX', service: 'express', minimumCharge: '38.00', brackets: parcelBrackets(['12.60', '10.35', '8.65']) },
    { origin: 'ICN', destination: 'NRT', service: 'standard', minimumCharge: '15.00', brackets: parcelBrackets(['4.10', '3.45', '2.95']) },
    { origin: 'ICN', destination: 'NRT', service: 'express', minimumCharge: '22.00', brackets: parcelBrackets(['6.15', '5.20', '4.40']) },
    { origin: 'ICN', destination: 'ANC', service: 'standard', minimumCharge: '29.00', brackets: parcelBrackets(['9.90', '8.15', '6.80']) },
  ],
  fuelSurchargePercent: '14.5',
  remoteAreaFee: '22.00',
  remoteDestinations: ['ANC'],
  oversize: { longestSideOverCm: '120', feePerPiece: '35.00' },
  dangerousGoodsFee: '48.00',
  insurance: { percent: '0.35', minimumPremium: '4.50' },
  tax: { rates: { standard: '10', zero: '0' }, codes: { ...allLines('standard'), insurance: 'zero' } },
};

/** Palletised freight, sea and road. Weighed to the kilogram, 1 m3 counts as 333 kg. */
export const palletCard = {
  currency: 'EUR',
  weightStepKg: '1',
  volumetricDivisor: 3000,
  lanes: [
    {
      origin: 'ICN', destination: 'LAX', service: 'standard', minimumCharge: '95.00',
      brackets: [{ upToKg: '100', ratePerKg: '1.92' }, { upToKg: '300', ratePerKg: '1.58' }, { upToKg: '1000', ratePerKg: '1.24' }, { upToKg: null, ratePerKg: '0.98' }],
    },
    {
      origin: 'PUS', destination: 'RTM', service: 'standard', minimumCharge: '120.00',
      brackets: [{ upToKg: '100', ratePerKg: '2.35' }, { upToKg: '300', ratePerKg: '1.96' }, { upToKg: '1000', ratePerKg: '1.61' }, { upToKg: null, ratePerKg: '1.27' }],
    },
    {
      origin: 'PUS', destination: 'RTM', service: 'express', minimumCharge: '180.00',
      brackets: [{ upToKg: '100', ratePerKg: '3.30' }, { upToKg: '300', ratePerKg: '2.84' }, { upToKg: '1000', ratePerKg: '2.37' }, { upToKg: null, ratePerKg: '1.95' }],
    },
  ],
  fuelSurchargePercent: '9.75',
  remoteAreaFee: '60.00',
  remoteDestinations: [],
  oversize: { longestSideOverCm: '240', feePerPiece: '85.00' },
  dangerousGoodsFee: '110.00',
  insurance: { percent: '0.275', minimumPremium: '12.00' },
  tax: { rates: { standard: '21', reduced: '9', zero: '0' }, codes: { ...allLines('standard'), insurance: 'zero' } },
};

/** Air freight within the Gulf, quoted in Kuwaiti dinar (three decimals). */
export const gulfCard = {
  currency: 'KWD',
  weightStepKg: '0.5',
  volumetricDivisor: 6000,
  lanes: [
    {
      origin: 'KWI', destination: 'DXB', service: 'standard', minimumCharge: '6.500',
      brackets: [{ upToKg: '20', ratePerKg: '0.385' }, { upToKg: '45', ratePerKg: '0.342' }, { upToKg: '70', ratePerKg: '0.298' }, { upToKg: null, ratePerKg: '0.261' }],
    },
    {
      origin: 'KWI', destination: 'DXB', service: 'express', minimumCharge: '9.750',
      brackets: [{ upToKg: '20', ratePerKg: '0.560' }, { upToKg: '45', ratePerKg: '0.495' }, { upToKg: '70', ratePerKg: '0.438' }, { upToKg: null, ratePerKg: '0.384' }],
    },
  ],
  fuelSurchargePercent: '11.25',
  remoteAreaFee: '4.000',
  remoteDestinations: [],
  oversize: { longestSideOverCm: '150', feePerPiece: '7.500' },
  dangerousGoodsFee: '12.000',
  insurance: { percent: '0.4', minimumPremium: '1.500' },
  tax: { rates: { standard: '5', zero: '0' }, codes: { ...allLines('standard'), insurance: 'zero' } },
};
