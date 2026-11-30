// bank: take cash out of the drawer for the bank run.
//
//   execute(desk, 'bank', { operator, amount, bag, note?, requestId?, dryRun? })
//
//   amount  the cash that goes into the bag, as text
//   bag     the number of the sealed bag, "BAG-" and four digits
//
// Declines with DRAWER_SHORT when there is less cash in the drawer than that. The result carries
// `amount`, the cash that went out, as text; it changes no parcel.
import { ValidationError } from '../../util/errors.mjs';
import { readArgs, readOperator, readOptions } from '../args.mjs';
import { drawerProblem, moveCash } from '../drawer.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { overLimit, permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';
import { formatAmount, parseAmount } from '../units.mjs';

const NAME = 'bank';
const OWN = Object.freeze(['amount', 'bag']);
const BAG = /^BAG-\d{4}$/;

function readBag(value) {
  const bag = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!BAG.test(bag)) throw new ValidationError('INVALID_BAG', 'a bag number is "BAG-" and four digits');
  return bag;
}

export function bank(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const amount = parseAmount(input.amount);
  const bag = readBag(input.bag);
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { amount, bag, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  if (overLimit(desk, operator, amount)) return refused(NAME, options, [problem('OVER_LIMIT')]);
  const drawer = drawerProblem(desk, -amount);
  if (drawer !== null) return refused(NAME, options, [problem(drawer)]);

  const outcome = { amount: formatAmount(amount) };
  if (options.dryRun) return done(NAME, options, outcome);

  const voucher = issueVoucher(desk);
  const entries = write(desk, { command: NAME, operator, voucher, detail: { bag }, note }, [{ cash: -amount }]);
  moveCash(desk, -amount);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
