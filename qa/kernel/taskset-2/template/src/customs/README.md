# Customs declarations

Import declarations for goods cleared through the depot's bonded warehouse: customs value, duty and taxes,
preference under trade agreements, tariff quotas, deadlines and penalties, and the register of declarations
with their numbers and the monthly statement, storage in bond, refunds and payments on account.

Other subsystems use `index.mjs` only.

## Modules

| Module | What it does | Rules |
| --- | --- | --- |
| `exact.mjs`, `money.mjs` | exact arithmetic on decimal texts, amounts of money | `docs/data-formats.md` |
| `dates.mjs` | dates, instants, the date at the office, business days | `docs/data-formats.md`, `docs/deadlines.md` |
| `units.mjs` | units of quantity | `docs/data-formats.md` |
| `hs.mjs` | commodity codes and prefix tables | `docs/data-formats.md` |
| `validate.mjs` | what an acceptable declaration looks like | `docs/data-formats.md` |
| `parse.mjs` | lines of a declaration from an entry sheet | `docs/data-formats.md` |
| `currency.mjs` | exchange rates and conversion | `docs/valuation.md` |
| `incoterms.mjs`, `apportion.mjs`, `valuation.mjs` | customs value | `docs/valuation.md` |
| `tariff.mjs`, `duty.mjs` | tariff entries and measures | `docs/duty-and-taxes.md` |
| `origin.mjs` | preference claims | `docs/origin.md` |
| `quota.mjs` | tariff quotas | `docs/duty-and-taxes.md` |
| `excise.mjs`, `vat.mjs`, `deminimis.mjs`, `fees.mjs` | taxes, low-value relief, processing fee | `docs/duty-and-taxes.md` |
| `restrictions.mjs` | prohibitions and licences | `docs/duty-and-taxes.md` |
| `assess.mjs` | the assessment of a declaration | `docs/duty-and-taxes.md` |
| `deadlines.mjs` | payment and filing deadlines, interest, penalty | `docs/deadlines.md` |
| `numbering.mjs`, `registry.mjs`, `summary.mjs`, `statistics.mjs` | declaration numbers, the register, the monthly statement, trade statistics | `docs/lifecycle.md` |
| `warehouse.mjs`, `refund.mjs`, `account.mjs` | storage in bond, refunds on re-export, payments on account | `docs/after-assessment.md` |
| `format.mjs` | text output for the counter | (doc comments) |
| `tables.mjs` | the schedule, rates, holidays and quotas in force | (doc comments) |

The documents in `docs/` and the doc comments of the functions describe what the code has to do. The
finance and compliance teams sign off the documents, not the code.

## Ground rules

These hold for every module. The documents do not repeat them.

1. **Exact figures.** Figures come in and go out as decimal texts. Nothing is calculated in floating point.
   A result is rounded only where a document says so, in the way it says, and only once: intermediate
   results are never rounded unless a document names the intermediate result and its rounding.
2. **Decimals of the currency.** Every amount of money that leaves the subsystem has exactly the number of
   decimals of its currency (`docs/data-formats.md`). Unless a function says otherwise the currency is the
   currency of the schedule, called the home currency.
3. **The date at the office.** Whenever a rule speaks of the date of an event (acceptance, lodging,
   payment), it means the calendar date at the customs office at that instant, not the date in UTC and not
   the date written in the instant.
4. **Arguments are left alone.** No function changes anything it is given, at any depth; callers pass
   frozen objects. Objects with a memory (rule 5) keep their own copies of what they are given and hand out
   copies, so that changing an argument afterwards, or a result, never changes what they remember.
5. **No hidden state.** The result of a call depends on its arguments only, never on earlier calls. The only
   objects with a memory are those made by `createRegistry`, `createNumbering` and `createQuotaLedger`, and
   each of them keeps its memory to itself: two objects made from the same arguments know nothing of each
   other.
6. **Tables in any order.** The tables of a schedule, exchange rate tables and quota definitions may be
   listed in any order. Where the order of a table does matter, the document of that table says so.
7. **Errors.** Failures are `ValidationError`, `ConflictError` or `NotFoundError` from `../util/errors.mjs`
   with the code the documents give. Callers look at the type and the code only.

## Tests

    node --test test/customs*.test.mjs
