# Writing tariff sheets: a guide for the desks

This guide shows how a sheet is put together. It is an introduction, not the definition of the language:
when you need to know exactly what something does, [SPEC.md](SPEC.md), [BUILTINS.md](BUILTINS.md) and
[ERRORS.md](ERRORS.md) say it, and they are right where this guide is sloppy.

## The shape of a sheet

A sheet starts with its name and, if the amounts are not in a currency with two decimals, the number of
decimals. Then come the inputs, then everything else, one statement per line.

    sheet "Pallet EU" precision 2

    input pallets: number
    input country: text
    input tail_lift: bool = false

    let base = band pallets { upto 1: 95, upto 4: 82, above: 71 }

    require pallets <= 33 else "FULL_TRUCK_ON_REQUEST"

    charge linehaul = pallets * base
    charge tail = 35 when tail_lift

- An `input` is something the booking screen sends with every request. Give it a default (`= false`) when
  the screen may leave it out.
- A `let` is a name for something you need more than once, or just want to see: every `let` is shown to
  the back office together with the charges, which helps a lot when a customer asks how a price came about.
- A `require` refuses the request. The text after `else` is what the booking screen receives, so agree on
  it with whoever maintains the screen.
- A `charge` is one line of the price. With `when` it is only made when the condition holds.

A line is a statement. If an expression gets too long for a line, break it inside parentheses or inside
the braces of a band; a line break anywhere else ends the statement.

## Things people ask about

**How are amounts rounded?** Every charge is rounded to the decimals of the sheet the way an invoice is
rounded, and the total is the sum of the charges as they stand on the invoice. If a later charge uses the
name of an earlier one, it gets the amount as it stands on the invoice, too.

**Is `12.5%` a number?** Yes, it is 0.125. `freight * 12.5%` is an eighth of the freight.

**Why is my calculation off in the tenth decimal?** Numbers carry ten decimals. A division or a
multiplication that would need more is rounded there. That never matters for a price, but it can for a
comparison: `1 / 3 * 3 == 1` is false. Round before you compare.

**Can I write `2 < x < 5`?** No. Write `2 < x and x < 5`.

**How do I get from a weight to a rate?** With a band. The limits go upwards, and a weight that is exactly
on a limit belongs to the arm with that limit:

    let rate = band weight { upto 5: 1.90, upto 20: 1.45, above: 1.10 }

Leave out `above` only if you are sure nothing heavier can arrive: a weight that no arm covers refuses the
request with an error that is hard to explain to a customer. A `require` before the band is friendlier.

**How do I charge by the started half kilogram?** `step(weight, 0.5)`.

**Text and codes.** Compare codes after `upper(trim(code))`; a screen sends what the customer typed.
`"COD" in extras` asks whether a list has an item.

## A few expressions and what they give

| expression | value |
|---|---|
| `2 + 3 * 4` | 14 |
| `(2 + 3) * 4` | 20 |
| `7 div 2` | 3 |
| `7 mod 2` | 1 |
| `2 ^ 10` | 1024 |
| `100 * 12.5%` | 12.5 |
| `1 / 3` | 0.3333333333 |
| `round(2.675, 2)` | 2.68 |
| `floor(2.675, 2)` | 2.67 |
| `ceil(2.671, 2)` | 2.68 |
| `step(2.1, 0.5)` | 2.5 |
| `min(4, 2.5, 3)` | 2.5 |
| `sum([1, 2, 3.5])` | 6.5 |
| `count(["a", "b"])` | 2 |
| `band 5 { upto 5: 1.90, upto 20: 1.45, above: 1.10 }` | 1.9 |
| `band 5.01 { upto 5: 1.90, upto 20: 1.45, above: 1.10 }` | 1.45 |
| `if 3 > 2 then "yes" else "no"` | yes |
| `"Zone " & upper("b")` | Zone B |
| `"n=" & 1 + 2` | n=3 |
| `len("pallet")` | 6 |
| `substr("PO-7781", 4)` | 7781 |
| `trim("  A  ") == "A"` | true |
| `"B" in ["A", "B"]` | true |
| `not 2 > 3` | true |
| `fmt(2.5, 2)` | 2.50 |
| `num("12.50") * 2` | 25 |
| `str(2.50)` | 2.5 |

## When a sheet is refused

The editor shows the first thing that is wrong and puts the cursor there. The usual ones:

| what you see | what it usually means |
|---|---|
| E_SYNTAX at the end of a line | the line ends in the middle of something; an operator at the end of a line does not continue on the next one |
| E_TYPE | two things that do not go together, like a number and a text in a `+`; use `&` to put text together |
| E_UNDEFINED | a name that is used before the line that introduces it, or a typing mistake |
| E_DUPLICATE | the same name twice; inputs, lets and charges share their names |
| E_ORDER | an `input` further down than the first `let`, `charge` or `require` |
| E_BAND_ORDER | band limits that do not go upwards |
| E_CHAIN | `a < b < c`, or `a ^ b ^ c` without parentheses |

## Good habits

- One sheet per product. Copy a sheet rather than making one sheet do two things with a flag.
- Put the `require` lines directly after the inputs they are about.
- Name the charges the way they are printed on the invoice.
- Keep a request and the expected result next to the sheet (`../samples/cases.json`) and add one whenever a
  customer finds a case nobody thought of.
