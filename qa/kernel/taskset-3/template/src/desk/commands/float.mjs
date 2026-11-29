// float: put change money into the drawer at the start of a shift.
//
//   execute(desk, 'float', { operator, amount, note?, requestId?, dryRun? })
//
//   amount  the cash that goes in, as text
//
// Declines with DRAWER_FULL when the drawer would hold more than it may. The result carries `amount`,
// the cash that went in, as text; it changes no parcel.
import { readArgs, readOperator, readOptions } from '../args.mjs';
import { drawerProblem, moveCash } from '../drawer.mjs';
import { issueVoucher, write } from '../journal.mjs';
import { overLimit, permitted } from '../limits.mjs';
import { done, problem, refused } from '../outcome.mjs';
import { recall, remember } from '../requests.mjs';
import { readNote } from '../text.mjs';
import { formatAmount, parseAmount } from '../units.mjs';

const NAME = 'float';
const OWN = Object.freeze(['amount']);

export function float(desk, args) {
  const input = readArgs(args, OWN);
  const operator = readOperator(desk, input);
  const amount = parseAmount(input.amount);
  const note = readNote(input.note);
  const options = readOptions(input);
  if (!permitted(operator, NAME)) return refused(NAME, options, [problem('FORBIDDEN')]);

  const request = { amount, note };
  const earlier = options.dryRun ? null : recall(desk, options.requestId, NAME, operator, request);
  if (earlier) return earlier;

  if (overLimit(desk, operator, amount)) return refused(NAME, options, [problem('OVER_LIMIT')]);
  const drawer = drawerProblem(desk, amount);
  if (drawer !== null) return refused(NAME, options, [problem(drawer)]);

  const outcome = { amount: formatAmount(amount) };
  if (options.dryRun) return done(NAME, options, outcome);

  const voucher = issueVoucher(desk);
  const entries = write(desk, { command: NAME, operator, voucher, note }, [{ cash: amount }]);
  moveCash(desk, amount);
  const result = done(NAME, options, { ...outcome, voucher, entries });
  remember(desk, options.requestId, NAME, operator, request, result);
  return result;
}
