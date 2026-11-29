# tariff

Tariff sheets: the small language in which the desks write down how a product is priced. A sheet declares
the inputs of a request, names intermediate values and lists the charges; the back office compiles a sheet
once and evaluates it for every request.

    sheet "Parcel domestic" precision 2

    input weight: number
    input express: bool = false

    let chargeable = step(max(weight, 0.5), 0.5)
    charge freight = 4.20 + chargeable * band chargeable { upto 5: 1.90, above: 1.45 }
    charge priority = 7.5 when express

## What is where

| | |
|---|---|
| `docs/SPEC.md` | the language reference: tokens, grammar, types, operators, numbers, text, evaluation, the JavaScript interface |
| `docs/BUILTINS.md` | what each built-in function computes |
| `docs/ERRORS.md` | the error codes, the place each one names, and which error is reported first |
| `docs/GUIDE.md` | an introduction for the people who write sheets; examples, not definitions |
| `lexer.mjs` | `tokenize(source)`: the tokens of a sheet |
| `decimal.mjs` | exact decimal arithmetic |
| `builtins.mjs` | the built-in functions as data: parameters and result types |
| `limits.mjs` | the limits of the language |
| `errors.mjs` | `TariffError` and the list of codes |
| `outline.mjs` | `outline(source)`: what the sheet editor shows next to the text |
| `samples/` | sheets of the desks, with requests and the results the desks expect for them |

The three documents in `docs/` other than the guide are the definition of the language. Where the guide and
the definition differ, the definition is right and the guide has a mistake.

## State

The editor support is in place: the tokeniser, the outline and the completion data of the built-in
functions. Sheets are not compiled or evaluated here yet; the desks still price from their spreadsheets, and
`samples/cases.json` records what those give for the sample sheets.
