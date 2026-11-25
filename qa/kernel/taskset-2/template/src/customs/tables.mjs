// The schedule, exchange rates, holidays and quotas the office works with at present.
// Every function returns a fresh copy, so callers may change what they get.

/** The schedule in force since 1 January 2026. */
export function currentSchedule() {
  return {
    currency: 'KRW',
    utcOffsetMinutes: 540,
    tariff: [
      { prefix: '0101', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '8' } },
      { prefix: '0406', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '36' }, preferential: { KREU: { type: 'advalorem', ratePercent: '12' } } },
      { prefix: '0901', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '2' } },
      { prefix: '090121', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '8' }, preferential: { RCEP: { type: 'free' } } },
      { prefix: '1006', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '5' } },
      { prefix: '1701', validFrom: '2026-01-01', measure: { type: 'specific', amount: '15300', per: '100', unit: 'KG' } },
      { prefix: '2204', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '15' }, preferential: { KREU: { type: 'free' } } },
      { prefix: '2208', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '20' }, preferential: { KREU: { type: 'advalorem', ratePercent: '5' } } },
      { prefix: '2402', validFrom: '2026-01-01', measure: { type: 'compound', ratePercent: '40', amount: '1200', per: '1', unit: 'TH' } },
      { prefix: '2710', validFrom: '2026-01-01', validTo: '2026-06-30', measure: { type: 'specific', amount: '16', per: '1', unit: 'L' } },
      { prefix: '2710', validFrom: '2026-07-01', measure: { type: 'specific', amount: '18', per: '1', unit: 'L' } },
      { prefix: '3004', validFrom: '2026-01-01', measure: { type: 'free' } },
      { prefix: '4901', validFrom: '2026-01-01', measure: { type: 'free' } },
      { prefix: '61', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '13' }, preferential: { RCEP: { type: 'advalorem', ratePercent: '5.2' } } },
      { prefix: '6109', validFrom: '2026-01-01', measure: { type: 'alternative', ratePercent: '13', amount: '850', per: '1', unit: 'EA', choose: 'higher' }, preferential: { RCEP: { type: 'advalorem', ratePercent: '4' } } },
      { prefix: '7108', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '3' } },
      { prefix: '8471', validFrom: '2026-01-01', measure: { type: 'free' } },
      { prefix: '8517', validFrom: '2026-01-01', measure: { type: 'free' } },
      { prefix: '8703', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '8' }, preferential: { KREU: { type: 'free' }, RCEP: { type: 'advalorem', ratePercent: '6.4' } } },
      { prefix: '9102', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '8' }, preferential: { KREU: { type: 'free' } } },
      { prefix: '9503', validFrom: '2026-01-01', measure: { type: 'advalorem', ratePercent: '8' }, preferential: { RCEP: { type: 'free' } } },
    ],
    agreements: {
      RCEP: { members: ['CN', 'JP', 'AU', 'NZ', 'ASEAN'], certificateValidDays: 365, directShipment: true },
      KREU: { members: ['EU'], certificateValidDays: 365, directShipment: true },
    },
    countryGroups: {
      ASEAN: ['BN', 'ID', 'KH', 'LA', 'MM', 'MY', 'PH', 'SG', 'TH', 'VN'],
      EU: ['AT', 'BE', 'DE', 'DK', 'ES', 'FI', 'FR', 'IE', 'IT', 'NL', 'PL', 'PT', 'SE'],
    },
    valuation: { deemedInsurancePercent: '0.3' },
    excise: [
      { prefix: '2204', ratePercent: '30' },
      { prefix: '2208', ratePercent: '72' },
      { prefix: '8703', ratePercent: '5' },
      { prefix: '9102', ratePercent: '20', exemptAmount: '2000000' },
      { prefix: '7108', ratePercent: '20', exemptAmount: '5000000' },
    ],
    vat: {
      ratePercent: '10',
      exempt: ['4901', '1006'],
      reduced: [],
    },
    deMinimis: { amount: '150000', excluded: ['22', '24'] },
    fees: { ratePercent: '0.2', minimum: '5000', maximum: '120000', includedLines: 5, perExtraLine: '700' },
    payment: { dueDays: 15, dailyInterestPercent: '0.022' },
    filing: {
      days: 30,
      tiers: [
        { upToDays: 20, percent: '0.5' },
        { upToDays: 50, percent: '1' },
        { upToDays: 80, percent: '1.5' },
        { upToDays: null, percent: '2' },
      ],
      maximum: '5000000',
    },
    storage: { freeDays: 7, ratePer100KgWeek: '1200' },
    refund: { claimDays: 365 },
    restrictions: [
      { prefix: '3004', kind: 'licence', licence: 'PHARMA' },
      { prefix: '300490', kind: 'licence', licence: 'NARCOTICS', origins: ['IN', 'CN'] },
      { prefix: '9503', kind: 'licence', licence: 'TOY-SAFETY' },
      { prefix: '2402', kind: 'prohibited', origins: ['KP'] },
    ],
  };
}

/** Exchange rates of the first quarter of 2026, as published every Monday. */
export function currentRates() {
  const table = [];
  const mondays = ['2025-12-29', '2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26', '2026-02-02', '2026-02-09', '2026-02-16', '2026-02-23', '2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23', '2026-03-30'];
  const usd = ['1438.50', '1441.20', '1436.00', '1429.70', '1433.10', '1440.00', '1444.80', '1447.30', '1442.60', '1438.90', '1435.40', '1431.00', '1433.75', '1436.20'];
  const eur = ['1502.10', '1508.40', '1499.90', '1494.30', '1497.60', '1503.00', '1511.20', '1515.70', '1509.40', '1504.80', '1500.10', '1496.50', '1499.25', '1502.60'];
  const jpy = ['921.43', '918.77', '915.12', '912.36', '916.81', '920.54', '924.13', '927.68', '923.91', '919.27', '916.42', '913.86', '915.29', '917.93'];
  const cny = ['197.80', '198.10', '197.40', '196.90', '197.20', '198.00', '198.60', '199.10', '198.50', '197.90', '197.50', '197.00', '197.30', '197.70'];
  mondays.forEach((validFrom, week) => {
    table.push({ currency: 'USD', validFrom, rate: usd[week] });
    table.push({ currency: 'EUR', validFrom, rate: eur[week] });
    table.push({ currency: 'JPY', validFrom, rate: jpy[week], per: '100' });
    table.push({ currency: 'CNY', validFrom, rate: cny[week] });
  });
  return table;
}

/** Public holidays of 2026 at the office. */
export function currentHolidays() {
  return [
    '2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-02', '2026-05-05', '2026-05-25', '2026-06-03',
    '2026-08-17', '2026-09-24', '2026-09-25', '2026-10-05', '2026-10-09', '2026-12-25',
  ];
}

/** The tariff quotas of 2026. */
export function currentQuotas() {
  return [
    { id: 'RICE-2026', prefix: '1006', year: 2026, amount: '400', unit: 'T', inQuotaPercent: '5', outOfQuotaPercent: '513' },
    { id: 'CHEESE-2026', prefix: '0406', year: 2026, amount: '120', unit: 'T', inQuotaPercent: '0', outOfQuotaPercent: '36' },
    { id: 'GREEN-COFFEE-2026', prefix: '090111', year: 2026, amount: '2500', unit: 'T', inQuotaPercent: '0', outOfQuotaPercent: '2' },
  ];
}
