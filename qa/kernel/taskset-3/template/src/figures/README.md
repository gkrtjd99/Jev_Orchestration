# figures

Figures on freight documents: weights, volumes, rates, currency amounts, temperatures, tallies in
the radices of the legacy terminals, and the reading of figures that were typed in or scanned.

Everything here takes numbers (doubles), tallies (BigInt) and text, and gives back text, numbers
or plain records. Nothing is rounded twice: a figure is turned into text once, by the rule of the
notation that was asked for, and text is read as the figure nearest to what it says.

## Public API

Callers import from `src/figures/index.mjs` and from nowhere else. What that file exports is the
public API; the other files are free to be rearranged as long as it stays as it is.

| file              | what it is for                                                                |
|-------------------|-------------------------------------------------------------------------------|
| `notation.mjs`    | the four notations: plain, fixed decimals, significant digits, scientific     |
| `radix.mjs`       | figures and tallies in a radix from 2 to 36                                   |
| `reading.mjs`     | text as a figure, as the figure it starts with, as a whole number, as a tally |
| `money.mjs`       | currency amounts as printed and as typed                                      |
| `weight.mjs`      | weights in kg, g, t and lb                                                    |
| `volume.mjs`      | volumes, dimensions, load factors                                             |
| `rate.mjs`        | freight rates, percentages, exchange rates                                    |
| `temperature.mjs` | set points of refrigerated containers                                         |
| `range.mjs`       | ranges and tolerances                                                         |
| `terminal.mjs`    | fixed-width words and diagnostic rows of the legacy terminals                 |
| `tally.mjs`       | grouped tallies, check characters, bay codes                                  |
| `scan.mjs`        | scanned lines of figures, measures with a unit                                |
| `sheet.mjs`       | comma-separated sheets of figures                                             |
| `column.mjs`      | aligned columns and their total line                                          |
| `statement.mjs`   | statement lines with leader dots                                              |
| `compact.mjs`     | short forms for labels and tiles, the engineering form                        |
| `wire.mjs`        | the field line exchanged with label printers and hand scanners                |
| `guard.mjs`       | internal: argument checks                                                     |

## Conventions

- A figure is any number. NaN and the infinities are printed as `NaN`, `Infinity` and `-Infinity`
  by the notations and are refused only where a function says so.
- Arguments of the wrong kind (a figure that is not a number, text that is not a string, a count
  that is neither a number nor left out) are programming errors: a plain `TypeError`, raised before
  anything else is looked at.
- Counts of digits and radices are passed on as they are given. A count or radix that cannot be
  used is refused with a `RangeError`, text that is not a tally with a `SyntaxError`; these come
  without a `code`.
- What a document or a clerk got wrong is a `ValidationError` (from `src/util/errors.mjs`) with a
  `code`: `UNKNOWN_CURRENCY`, `UNKNOWN_STYLE`, `AMOUNT_OUT_OF_RANGE`, `UNREADABLE_AMOUNT`,
  `UNKNOWN_UNIT`, `UNREADABLE_WEIGHT`, `UNKNOWN_SCALE`, `UNREADABLE_TEMPERATURE`, `EMPTY_RANGE`,
  `UNREADABLE_RANGE`, `BAD_RATE`, `BAD_WIDTH`, `NOT_A_TALLY`, `WORD_OVERFLOW`, `UNREADABLE_WORD`,
  `BAD_REFERENCE`, `BAD_BAY`, `NO_FIGURE`, `BAD_CELL`, `BAD_FIELD`.
- Reading is lenient where the desks have always been lenient: surrounding blanks, a leading sign,
  exponents, `Infinity`, and hexadecimal, octal and binary literals (`0x1F`, `0o17`, `0b101`) are
  all figures. Printing is strict: the same figure always gives the same text.

## Examples

    toPlaces(1250.5, 2)                 '1250.50'
    toSignificant(0.000123456, 3)       '0.000123'
    toScientific(1250.5, 2)             '1.25e+3'
    toPlain(0.1 + 0.2)                  '0.30000000000000004'
    toRadix(255.5, 16)                  'ff.8'
    tallyToRadix(1234567890123456789n, 36)   '9do1sj396nf9'
    readFigure(' 12.50 ')               12.5
    readLeadingFigure('12.50 kg')       12.5
    readWhole('0x1F')                   31
    formatAmount(-1250.5, 'USD', 'accounting')   '(1,250.50) USD'
    formatWeight(1250.5, 'lb')          '2756.9 lb'
    terminalWord(62368, 16, 8)          '0000F3A0'
    engineeringFigure(12500)            '12.5e+3'
