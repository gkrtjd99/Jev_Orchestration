// pay: take a payment towards what a parcel owes.
//
//   execute(desk, 'pay', { operator, ref, amount, method, note?, requestId?, dryRun?, expectedVersion? })
//
//   ref     the parcel
//   amount  what the customer pays, as text
//   method  how: 'cash' or 'card'; cash goes into the drawer
//
// Declines with EXCEEDS_BALANCE when the amount is more than the parcel still owes (the desk does not
// keep credit for customers); exactly what it owes is fine. The result carries `amount`, what was paid,
// as text.
import { readArgs, readChoice, readOperator, readOptions } from '../args.mjs';
import { amend, balanceOf, findParcel, store, view } from '../desk.mjs';
import { PAYMENT_METHODS, cashPart, drawerProblem, moveCash } from '../drawer.mjs';
import { closed, held, stale } from '../guards.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { overLimit, permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { parseRef } from '../refs.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';
import { formatAmount, parseAmount } from '../units.mjs';

const NAME = 'pay';
const OWN = Object.freeze(['ref', 'amount', 'method', 'expectedVersion']);

export function pay(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const ref = parseRef(input.ref);
  const amount = parseAmount(input.amount);
  const method = readChoice(input.method, PAYMENT_METHODS, 'INVALID_METHOD');
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { ref, amount, method, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  const parcel = findParcel(desk, ref);
  const code = closed(parcel)
    ?? stale(parcel, options.expectedVersion)
    ?? held(parcel)
    ?? (amount > balanceOf(parcel) ? 'EXCEEDS_BALANCE' : null);
  if (code !== null) return refused(NAME, options, [problem(code, ref)]);
  if (overLimit(desk, operator, amount)) return refused(NAME, options, [problem('OVER_LIMIT')]);
  const cash = cashPart(method, amount);
  const drawer = drawerProblem(desk, cash);
  if (drawer !== null) return refused(NAME, options, [problem(drawer)]);

  const next = amend(desk, operator, parcel, { paidMinor: parcel.paidMinor + amount });
  const outcome = { parcels: [view(next)], amount: formatAmount(amount) };
  if (options.dryRun) return done(NAME, options, outcome);

  const voucher = issueVoucher(desk);
  const entries = write(desk, { command: NAME, operator, voucher, detail: { method }, note }, [{ before: parcel, after: next, cash }]);
  store(desk, next);
  moveCash(desk, cash);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
