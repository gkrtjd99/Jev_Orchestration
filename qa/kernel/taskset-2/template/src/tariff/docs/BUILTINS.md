# Tariff sheets: built-in functions

Part of the language definition ([SPEC.md](SPEC.md)). The parameters of each function, which of them may be
left out and the type of the result are in `../builtins.mjs`; this document says what the functions
compute. Section numbers refer to SPEC.md.

A call is evaluated by evaluating all its arguments from left to right and then applying the function
(section 8.3). When a function fails, the error names the place of the function's name in the call
(ERRORS.md).

Unless a function says otherwise, a number it returns is a result in the sense of section 6.2: rounded to
`MAX_FRACTION_DIGITS` digits if necessary and checked against the range.

"Whole" below means a number without a fractional part; `2.0` is whole.

## Numbers

### abs(value)

The magnitude of the value.

### min(first, second, ...), max(first, second, ...)

The smallest and the greatest of the arguments. Two or more arguments.

### round(value, digits)

The value rounded to `digits` digits after the point, to the nearest such number; a value exactly halfway
between two of them goes to the one further from zero. `round(2.5)` is 3, `round(-2.5)` is -3,
`round(1.005, 2)` is 1.01, `round(0.125, 2)` is 0.13.

`digits` is 0 when left out. A negative `digits` rounds to the left of the point: `round(1250, -2)` is 1300
and `round(-49, -2)` is 0. `digits` must be whole and lie between minus `MAX_INTEGER_DIGITS` and
`MAX_FRACTION_DIGITS`, both included; anything else is E_DOMAIN.

Note that this is not the rounding of section 6.2, which arithmetic applies on its own and which settles
a tie differently.

The result can be out of range (`round(999999999999999.5)`): E_OVERFLOW.

### floor(value, digits), ceil(value, digits)

`floor` is the greatest number with `digits` digits after the point that is not greater than the value,
`ceil` the smallest one that is not less than the value. `floor(-2.5)` is -3, `ceil(-2.5)` is -2,
`floor(2.59, 1)` is 2.5, `ceil(1201, -2)` is 1300. `digits` as for `round`, with the same E_DOMAIN. The
result can be out of range: E_OVERFLOW.

### step(value, size)

The smallest whole multiple of `size` that is not less than the value: the weight a shipment is charged
for when weights are charged in steps. `step(2.1, 0.5)` is 2.5, `step(2.5, 0.5)` is 2.5, `step(0, 0.5)` is
0, `step(-2.1, 0.5)` is -2. The multiple is exact: the value is not divided, rounded and multiplied back,
so `step(3.0000000001, 3)` is 6.

`size` must be greater than zero, otherwise E_DOMAIN. The result can be out of range: E_OVERFLOW.

### sum(items)

The sum of the items; 0 for an empty list. The items are added exactly and only the complete sum is
checked against the range (E_OVERFLOW): a list whose items would leave the range on the way but whose sum
is in range has that sum.

### count(items)

The number of items of a list of any type.

## Text

Positions and lengths are counted in characters (section 7.1).

### len(text)

The number of characters. `len("")` is 0; a character outside the Basic Multilingual Plane, like an emoji
written as one code point, counts once.

### upper(text), lower(text)

The text with the 26 letters `a` to `z` replaced by `A` to `Z`, or the other way round. No other character
is changed: `upper("straße")` is `"STRAßE"`, `lower("ÀB")` is `"Àb"`. Sheets use these for codes, not for
prose, and the result must not depend on a locale or change the number of characters.

### trim(text)

The text without the spaces (U+0020) and tabs (U+0009) at its beginning and its end. Other characters,
line feeds and no-break spaces included, are kept.

### substr(text, start, length)

The part of the text that begins at the character at position `start`, the first character having position
1, and is `length` characters long. Without `length`, or when the text ends earlier, the part runs to the
end of the text; a `start` behind the end gives the empty text. `substr("ABCDE", 2, 3)` is `"BCD"`,
`substr("ABCDE", 4)` is `"DE"`, `substr("ABCDE", 4, 10)` is `"DE"`, `substr("ABCDE", 6)` is `""`.

`start` must be a whole number of at least 1 and `length` a whole number of at least 0; anything else is
E_DOMAIN.

### contains(text, part), starts(text, prefix)

Whether `part` occurs somewhere in the text as a run of consecutive characters, and whether the text
begins with `prefix`. Characters are compared as in section 7.1, so case matters. The empty text is
contained in every text and every text starts with it.

## Conversions

### str(value)

The value as text, exactly as `&` writes an operand (section 7.2): a number in the canonical notation, a
bool as `true` or `false`, a text unchanged.

### num(text)

The number written in the text. The text must be in the plain notation of section 6.6, all of it; anything
else is E_CONVERT. `num("12.50")` is 12.5, `num("-0")` is 0, and `num(" 1")`, `num("1e3")`, `num("1.")`,
`num("")` are errors.

### fmt(value, digits)

The value rounded like `round(value, digits)` and written with exactly `digits` digits after the point (no
point when `digits` is 0), otherwise in the canonical notation: `fmt(2.5, 2)` is `"2.50"`, `fmt(2.345, 2)`
is `"2.35"`, `fmt(1234.5, 0)` is `"1235"`, `fmt(-0.004, 2)` is `"0.00"`.

`digits` must be whole and lie between 0 and `MAX_FRACTION_DIGITS`, both included; anything else is
E_DOMAIN. When the rounded value is out of range the call fails like `round`: E_OVERFLOW.
