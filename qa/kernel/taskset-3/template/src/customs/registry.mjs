// The register of declarations of one office: what was declared, where each declaration stands and what
// has been paid. The life of a declaration is described in docs/lifecycle.md.
import { ConflictError, NotFoundError, ValidationError } from '../util/errors.mjs';
import { assessDeclaration } from './assess.mjs';
import { isInstant, localDate } from './dates.mjs';
import { exact, isZero, minus, plus } from './exact.mjs';
import { isMoney, toMoney, zeroMoney } from './money.mjs';
import { createNumbering } from './numbering.mjs';
import { assertValidDeclaration } from './validate.mjs';

const NEXT = Object.freeze({
  draft: ['lodged', 'cancelled'],
  lodged: ['lodged', 'assessed', 'cancelled'],
  assessed: ['lodged', 'paid', 'cancelled'],
  paid: ['released'],
  released: [],
  cancelled: [],
});

const copy = (value) => (value === undefined ? undefined : structuredClone(value));

/**
 * A register for one office.
 * @param {{officeCode: string, schedule: object}} options
 *   officeCode  three digits, the start of every declaration number of the office
 *   schedule    the schedule in force
 */
export function createRegistry({ officeCode, schedule }) {
  const numbering = createNumbering(officeCode);
  const home = schedule.currency;
  const records = new Map();

  const need = (id) => {
    const record = records.get(id);
    if (!record) throw new NotFoundError('UNKNOWN_DECLARATION', `unknown declaration: ${String(id)}`);
    return record;
  };
  const instant = (at) => {
    if (!isInstant(at)) throw new ValidationError('INVALID_INSTANT', `not an instant: ${String(at)}`);
    return at;
  };
  const refuse = (record, to) => {
    throw new ConflictError('INVALID_TRANSITION', `declaration ${record.id} is ${record.status} and cannot become ${to}`);
  };
  const move = (record, to, at) => {
    if (!NEXT[record.status].includes(to)) refuse(record, to);
    record.history.push({ at, from: record.status, to });
    record.status = to;
  };
  const snapshot = (record) => {
    const view = {
      id: record.id,
      number: record.number,
      status: record.status,
      version: record.version,
      declaration: copy(record.declaration),
      paid: record.paid,
      history: copy(record.history),
    };
    if (record.assessment !== undefined) view.assessment = copy(record.assessment);
    return view;
  };
  const quotaLines = (record) => {
    if (record.quotas === null || record.assessment === undefined) return [];
    return record.assessment.lines.filter((line) => line.quota !== undefined);
  };

  return {
    /**
     * Takes in a declaration as a draft.
     * @returns {string} the id under which the register knows the declaration
     * @throws {ValidationError} INVALID_DECLARATION
     */
    register(declaration) {
      assertValidDeclaration(declaration);
      const id = `D${records.size + 1}`;
      records.set(id, {
        id,
        number: null,
        status: 'draft',
        version: 1,
        declaration,
        paid: zeroMoney(home),
        history: [],
        assessment: undefined,
        quotas: null,
      });
      return id;
    },

    /**
     * Lodges a draft: the declaration receives its number.
     * @returns {string} the declaration number
     */
    lodge(id, at) {
      const record = need(id);
      instant(at);
      if (record.status !== 'draft') refuse(record, 'lodged');
      move(record, 'lodged', at);
      record.number = numbering.next(localDate(at, schedule.utcOffsetMinutes));
      return record.number;
    },

    /**
     * Assesses a lodged declaration and draws the quota quantities of its lines.
     * @param {string} id
     * @param {{rates: Array<object>, holidays?: string[], quotas?: object}} context
     * @param {string} at
     * @returns {object} the assessment
     */
    assess(id, context, at) {
      const record = need(id);
      instant(at);
      if (record.status !== 'lodged') refuse(record, 'assessed');
      const assessment = assessDeclaration(record.declaration, { ...context, schedule });
      move(record, 'assessed', at);
      record.assessment = assessment;
      record.quotas = context.quotas ?? null;
      if (isZero(exact(assessment.totals.total))) move(record, 'paid', at);
      return copy(assessment);
    },

    /**
     * Records a payment towards the assessment.
     * @param {string} id
     * @param {string} amount  an amount of the home currency above zero
     * @param {string} at
     * @returns {{paid: string, outstanding: string, status: string}}
     * @throws {ConflictError} INVALID_TRANSITION when the declaration is not assessed, OVERPAYMENT when the
     *   amount is more than what is outstanding
     * @throws {ValidationError} INVALID_AMOUNT
     */
    pay(id, amount, at) {
      const record = need(id);
      instant(at);
      if (record.status !== 'assessed') refuse(record, 'paid');
      if (!isMoney(amount, home) || isZero(exact(amount))) throw new ValidationError('INVALID_AMOUNT', `not a payment: ${String(amount)}`);
      const outstanding = minus(exact(record.assessment.totals.total), exact(record.paid));
      if (amount > toMoney(outstanding, home)) throw new ConflictError('OVERPAYMENT', `only ${toMoney(outstanding, home)} is outstanding`);
      record.paid = toMoney(plus(exact(record.paid), exact(amount)), home);
      const left = minus(outstanding, exact(amount));
      if (isZero(left)) move(record, 'paid', at);
      return { paid: record.paid, outstanding: toMoney(left, home), status: record.status };
    },

    /**
     * Releases the goods of a paid declaration.
     * @throws {ConflictError} RELEASE_BLOCKED when the assessment has findings
     */
    release(id, at) {
      const record = need(id);
      instant(at);
      if (record.status !== 'paid') refuse(record, 'released');
      if (record.assessment.findings.length > 0) throw new ConflictError('RELEASE_BLOCKED', `declaration ${id} has open findings`);
      move(record, 'released', at);
    },

    /** Withdraws a declaration that has not been assessed yet. */
    cancel(id, at) {
      move(need(id), 'cancelled', instant(at));
    },

    /**
     * Changes a lodged or assessed declaration. The given fields replace the fields of the same name.
     * @param {string} id
     * @param {object} changes  top-level fields of a declaration
     * @param {string} at
     * @returns {number} the new version
     * @throws {ConflictError} PAYMENT_STARTED when something has been paid already
     */
    amend(id, changes, at) {
      const record = need(id);
      instant(at);
      if (record.status !== 'lodged' && record.status !== 'assessed') refuse(record, 'lodged');
      if (!isZero(exact(record.paid))) throw new ConflictError('PAYMENT_STARTED', `declaration ${id} is being paid`);
      const amended = { ...record.declaration, ...copy(changes) };
      assertValidDeclaration(amended);
      for (const line of quotaLines(record)) {
        record.quotas.release(line.quota.id, { value: line.quota.quantity, unit: line.quota.unit });
      }
      move(record, 'lodged', at);
      record.declaration = amended;
      record.version += 1;
      record.quotas = null;
      return record.version;
    },

    /** The declaration as the register has it. The result is the caller's own copy. */
    get(id) {
      return snapshot(need(id));
    },

    /**
     * The declarations of the register in the order they were registered.
     * @param {{status?: string, importerId?: string}} [filter]
     */
    list(filter = {}) {
      return [...records.values()]
        .filter((record) => filter.status === undefined || record.status === filter.status)
        .filter((record) => filter.importerId === undefined || record.declaration.importerId === filter.importerId)
        .map(snapshot);
    },
  };
}
