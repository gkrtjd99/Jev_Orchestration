// The chart of accounts: which accounts exist, how they nest and on which side each one grows.
import { ConflictError, NotFoundError, ValidationError } from '../util/errors.mjs';

export const ACCOUNT_TYPES = Object.freeze(['asset', 'liability', 'equity', 'income', 'expense']);

// Assets and expenses grow with debits; liabilities, equity and income grow with credits.
const DEBIT_NORMAL = new Set(['asset', 'expense']);

const invalid = (message) => new ValidationError('INVALID_ACCOUNT', message);

export class ChartOfAccounts {
  #accounts = new Map();
  #children = new Map();

  /** accounts: [{ code, name, type, parent? }]; a parent has to be listed before its children. */
  constructor(accounts = []) {
    if (!Array.isArray(accounts)) throw invalid('accounts must be a list');
    for (const account of accounts) this.add(account);
  }

  /**
   * Adds one account. A child has the type of its parent.
   * ValidationError INVALID_ACCOUNT, ConflictError DUPLICATE_ACCOUNT, NotFoundError UNKNOWN_ACCOUNT (the parent).
   */
  add({ code, name, type, parent = null } = {}) {
    if (typeof code !== 'string' || code === '') throw invalid('an account needs a code');
    if (typeof name !== 'string' || name === '') throw invalid(`account ${code} needs a name`);
    if (!ACCOUNT_TYPES.includes(type)) throw invalid(`account ${code}: unknown type ${String(type)}`);
    if (this.#accounts.has(code)) throw new ConflictError('DUPLICATE_ACCOUNT', `Account ${code} exists already`);
    if (parent !== null) {
      if (this.get(parent).type !== type) throw invalid(`account ${code} must have the type of its parent ${parent}`);
      this.#children.get(parent).push(code);
    }
    const account = Object.freeze({ code, name, type, parent });
    this.#accounts.set(code, account);
    this.#children.set(code, []);
    return account;
  }

  has(code) {
    return this.#accounts.has(code);
  }

  /** The account, or NotFoundError UNKNOWN_ACCOUNT. */
  get(code) {
    const account = this.#accounts.get(code);
    if (!account) throw new NotFoundError('UNKNOWN_ACCOUNT', `Unknown account: ${String(code)}`);
    return account;
  }

  /** Every account in the order it was added. */
  list() {
    return [...this.#accounts.values()];
  }

  /** Entries can only be posted to accounts without children. */
  isPostable(code) {
    return this.#children.get(this.get(code).code).length === 0;
  }

  /** 'debit' for assets and expenses, 'credit' for liabilities, equity and income. */
  normalSide(code) {
    return DEBIT_NORMAL.has(this.get(code).type) ? 'debit' : 'credit';
  }

  /** The codes of the account and of every account below it. */
  withDescendants(code) {
    const codes = [this.get(code).code];
    for (let i = 0; i < codes.length; i += 1) codes.push(...this.#children.get(codes[i]));
    return codes;
  }
}
