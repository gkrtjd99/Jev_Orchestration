// The general ledger of the depot: a double-entry journal over a chart of accounts.
//
//   const ledger = createLedger({ accounts, store });
//   const entry = await ledger.post({ date, currency, memo, lines });
//
// An entry as it is returned and stored:
//   { id: 'je-000001', seq: 1, date: '2026-03-02', currency: 'USD', memo: 'March rent',
//     lines: [{ account: '6100', side: 'debit', amount: '1200.00' }, { account: '1000', side: 'credit', amount: '1200.00' }] }
//
// Entries are never changed or removed once they are posted. They can be posted for any date, also for
// a date before entries that are already there: `seq` is the order of posting, `date` is the day an entry
// belongs to.
import { NotFoundError, ValidationError } from '../util/errors.mjs';
import { ChartOfAccounts } from './accounts.mjs';
import { movements, reportedBalance, totalsByAccount, trialBalance } from './balances.mjs';
import { assertDate } from './dates.mjs';
import { normaliseDraft } from './journal.mjs';
import { formatAmount, minorDigits } from './money.mjs';
import { buildStatement } from './statement.mjs';
import { createMemoryStore } from './store.mjs';

const SEQUENCE = 'sequence';
const entryId = (seq) => `je-${String(seq).padStart(6, '0')}`;
const byDateThenSeq = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq);

export class Ledger {
  #chart;
  #store;
  #queue = Promise.resolve();

  constructor({ chart, store }) {
    this.#chart = chart;
    this.#store = store;
  }

  // Runs one writing operation at a time, in the order of the calls. The store is asynchronous, so two
  // writers that both read before either has written would otherwise hand out the same sequence number.
  #exclusive(task) {
    const result = this.#queue.then(task);
    this.#queue = result.catch(() => {});
    return result;
  }

  /**
   * Posts a journal entry and returns it. See journal.mjs for the draft and for what is rejected.
   * Rejects with the ValidationError or NotFoundError of normaliseDraft().
   */
  post(draft) {
    return this.#exclusive(async () => {
      const entry = normaliseDraft(draft, this.#chart);
      const seq = ((await this.#store.getMeta(SEQUENCE)) ?? 0) + 1;
      const record = { id: entryId(seq), seq, ...entry };
      await this.#store.insertEntry(record);
      await this.#store.setMeta(SEQUENCE, seq);
      return record;
    });
  }

  /** The entry with this id. NotFoundError UNKNOWN_ENTRY when there is none. */
  async getEntry(id) {
    const record = await this.#store.getEntry(id);
    if (record === null) throw new NotFoundError('UNKNOWN_ENTRY', `Unknown entry: ${String(id)}`);
    return record;
  }

  /**
   * Entries by date, then by order of posting. Optional filters: `account` (entries with a line on that
   * account or on an account below it), `from` and `to` (dates, both included).
   * NotFoundError UNKNOWN_ACCOUNT, ValidationError INVALID_DATE.
   */
  async entries({ account, from, to } = {}) {
    const accounts = account === undefined ? null : new Set(this.#chart.withDescendants(account));
    if (from !== undefined) assertDate(from);
    if (to !== undefined) assertDate(to);
    const records = await this.#store.listEntries();
    return records
      .filter((record) => (from === undefined || record.date >= from) && (to === undefined || record.date <= to))
      .filter((record) => accounts === null || record.lines.some((line) => accounts.has(line.account)))
      .sort(byDateThenSeq);
  }

  /**
   * The balance of an account in one currency as amount text, counting every entry in the journal.
   * Sub-accounts are included. The amount is positive when the balance is on the account's normal side
   * (debit for assets and expenses, credit for liabilities, equity and income) and negative otherwise.
   * NotFoundError UNKNOWN_ACCOUNT, ValidationError UNKNOWN_CURRENCY.
   */
  async balance(account, currency) {
    this.#chart.get(account);
    minorDigits(currency);
    const totals = totalsByAccount(await this.#store.listEntries(), currency);
    return formatAmount(reportedBalance(this.#chart, account, totals), currency);
  }

  /**
   * The trial balance of one currency:
   *   { currency, rows: [{ account, debit, credit }], debit, credit }
   * with a row for every postable account whose debits and credits differ. The two totals are equal.
   * ValidationError UNKNOWN_CURRENCY.
   */
  async trialBalance(currency) {
    minorDigits(currency);
    return trialBalance(this.#chart, totalsByAccount(await this.#store.listEntries(), currency), currency);
  }

  /**
   * Debit and credit totals per postable account for the entries of one currency dated from `from` to `to`
   * (optional, both included): [{ account, debit, credit }] in the order of the chart, accounts without a
   * line left out. ValidationError UNKNOWN_CURRENCY and INVALID_DATE.
   */
  async movements(currency, { from, to } = {}) {
    minorDigits(currency);
    if (from !== undefined) assertDate(from);
    if (to !== undefined) assertDate(to);
    const records = (await this.#store.listEntries())
      .filter((record) => (from === undefined || record.date >= from) && (to === undefined || record.date <= to));
    return movements(this.#chart, totalsByAccount(records, currency), currency);
  }

  /**
   * The statement of an account in one currency, optionally between two dates (both included): opening
   * balance, one line per entry with a running balance, closing balance. See statement.mjs for the shape.
   * NotFoundError UNKNOWN_ACCOUNT, ValidationError UNKNOWN_CURRENCY and INVALID_DATE.
   */
  async statement(account, currency, { from, to } = {}) {
    this.#chart.get(account);
    minorDigits(currency);
    if (from !== undefined) assertDate(from);
    if (to !== undefined) assertDate(to);
    return buildStatement(this.#chart, await this.#store.listEntries(), { account, currency, from, to });
  }
}

/**
 * A ledger over the given accounts ([{ code, name, type, parent? }], see accounts.mjs) and store (see
 * store.mjs; a new memory store when left out). The journal lives in the store: a ledger created later
 * over the same store continues where the earlier one stopped.
 */
export function createLedger({ accounts, store = createMemoryStore() } = {}) {
  if (store === null || typeof store !== 'object') throw new ValidationError('INVALID_STORE', 'A ledger needs a store');
  return new Ledger({ chart: new ChartOfAccounts(accounts), store });
}
