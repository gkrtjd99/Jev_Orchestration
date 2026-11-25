# Tariff sheets: language reference

Version 1. This document is normative: a sheet means what this document says it means, in every engine.

Companion documents and files, all of them part of the definition:

- [BUILTINS.md](BUILTINS.md): what each built-in function computes.
- [ERRORS.md](ERRORS.md): every error code, the place in the source it names, and which error is reported
  when a sheet or a request has more than one thing wrong.
- `../limits.mjs`: the numeric limits. This document uses the names of the constants and never their values.
- `../builtins.mjs`: the parameters and the result type of each built-in function.
- `../lexer.mjs`: the tokeniser. Section 2 summarises it; the tokeniser is the definition.

## 1. Overview

A tariff sheet describes how the charges of one product are calculated from a few inputs. The desk writes
sheets, the back office compiles them once and evaluates them for every request.

    sheet "Parcel domestic" precision 2

    input weight: number
    input zone: text
    input express: bool = false

    let chargeable = step(max(weight, 0.5), 0.5)
    let rate = band chargeable { upto 5: 1.90, upto 20: 1.45, above: 1.10 }

    require zone in ["A", "B", "C"] else "UNKNOWN_ZONE"

    charge freight = 4.20 + chargeable * rate
    charge fuel = freight * 12.5%
    charge priority = 7.5 when express

A sheet goes through four stages, in this order: it is split into tokens (section 2), the tokens are parsed
(sections 3 and 5), the parsed sheet is checked (sections 3 to 5), and a checked sheet can be evaluated any
number of times, each time with its own inputs (section 8). The first three stages together are called
compiling. Each stage runs over the whole sheet before the next one starts, and each stage stops at its
first error (ERRORS.md says which one is the first).

## 2. Tokens

The tokeniser turns the source into tokens and reports the lexical errors. In short:

- Lines end with a line feed or with carriage return and line feed. Every line break gives a `newline`
  token; the last token is always `end`.
- Spaces and tabs separate tokens and mean nothing else. A `#` starts a comment that runs to the end of the
  line.
- A word is made of the letters `a` to `z` and `A` to `Z`, digits and `_`, and does not start with a digit.
  The reserved words (`KEYWORDS` in the tokeniser) are keywords; every other word is a name. Names are case
  sensitive.
- A number literal is digits, optionally a point and more digits; `_` may stand between two digits
  (`1_250.50`). A `%` directly after the digits makes a percent literal, whose value is the hundredth part
  of what is written: `12.5%` is the number 0.125. There are no negative literals: `-3` is the operator `-`
  applied to `3`.
- A text literal stands between double quotes on one line. `\"`, `\\`, `\n`, `\t` and `\u{...}` (the
  hexadecimal number of a character) are the escapes.
- The symbols are `( ) [ ] { } , : = == != < <= > >= + - * / ^ &`.

Every token carries the line and the column of its first character, both counted from 1. The place an error
names is always the place of a token.

## 3. Sheets and statements

### 3.1 Grammar

Terminals in capitals are token kinds, words in quotes are keywords or symbols. `{ x }` is zero or more
times x, `[ x ]` is x or nothing.

    sheet       = { NEWLINE } header { separator statement } { NEWLINE } END
    separator   = NEWLINE { NEWLINE }
    header      = "sheet" TEXT [ "precision" NUMBER ]
    statement   = input | let | charge | require

    input       = "input" NAME ":" type [ "=" default ]
    type        = scalar-type | "list" "of" scalar-type
    scalar-type = "number" | "text" | "bool"
    default     = constant | "[" [ constant { "," constant } ] "]"
    constant    = [ "-" ] NUMBER | TEXT | "true" | "false"

    let         = "let" NAME "=" expr
    charge      = "charge" NAME "=" expr [ "when" expr ]
    require     = "require" expr "else" TEXT

The grammar of `expr` is in section 5.1.

### 3.2 Lines

A statement stands on one line: the newline after it ends it. The one exception is brackets. A newline
token is ignored when it comes after a `(`, `[` or `{` of the same statement that has not been closed yet,
so that a long expression can be broken inside parentheses, a list or the body of a band:

    let rate = band chargeable {
      upto 5: 1.90,
      upto 20: 1.45,
      above: 1.10
    }

Nothing else continues a line. A newline directly after an operator, after `=`, `then`, `else` or `when`
ends the statement like any other newline, and the statement is then incomplete (a syntax error at that
newline token).

Empty lines and lines that hold only a comment may stand anywhere, also before the header.

### 3.3 The header

`sheet` gives the sheet its name, any text. `precision` gives the number of decimals of the sheet's amounts
(section 8.4). Its number must have a whole value from 0 to `MAX_PRECISION`; without `precision` the sheet
has `DEFAULT_PRECISION` decimals.

### 3.4 Statements

- `input NAME: type` declares a value the caller supplies with every request. With `= default` the caller
  may leave it out. A default is a constant, or for a list type a list of constants, and must fit the
  declared type: a number constant for `number`, a text for `text`, `true` or `false` for `bool`, and for
  `list of T` a bracketed list in which every constant fits T (the empty list `[]` fits every list type).
  All inputs come before the first statement of another kind.
- `let NAME = expr` gives a name to the value of an expression of any type.
- `charge NAME = expr` adds a charge to the result. Its expression must be a number. With `when condition`
  the charge is only made when the condition, which must be a bool, is true.
- `require condition else TEXT` rejects the request when the condition, which must be a bool, is false. The
  text is the reason given to the caller.

Names. Inputs, lets and charges share one set of names: a name can be declared once in a sheet. A name can
be used in the statements after the one that declares it, never in its own statement or before it. Used in
an expression, the name of an input or a let has the type and the value of that input or let, and the name
of a charge is a number: the amount of the charge as it appears in the result, or 0 when the charge was not
made (section 8.4). Functions have their own set of names: a sheet may declare a name that is also the name
of a built-in function, and `max(max, 1)` then calls the function with the declared value.

### 3.5 Limits on the shape of a sheet

- A sheet has at most `MAX_STATEMENTS` statements. The header is not a statement.
- A statement has at most `MAX_STATEMENT_TOKENS` tokens, its keyword included. Newline tokens are not
  counted: the one that ends the statement is not part of it, and those inside brackets are ignored
  (section 3.2).
- A list, in an expression or as a default, has at most `MAX_LIST_ITEMS` items.
- Nesting. Four things open a level of nesting: a `(` (of a parenthesised expression or of the arguments of
  a call), a `[` (of a list), the `{` of a band, and an `if`. The level of a bracket ends at its closing
  bracket; the level of an `if` ends where its `else` expression ends. The level of such an opening token is
  one more than the number of levels that are open where it stands, so the outermost one has level 1. No
  opening token may have a level above `MAX_NESTING`.

## 4. Types

Every expression has exactly one type, known when the sheet is compiled:

| type | values |
|---|---|
| `number` | exact decimal numbers (section 6) |
| `text` | sequences of characters (section 7) |
| `bool` | `true` and `false` |
| `list of number`, `list of text`, `list of bool` | sequences of values of one scalar type |

`number`, `text` and `bool` are the scalar types. There are no lists of lists.

The literal `[]` has a type of its own, the empty list. It is accepted wherever a list of any item type is
required, and it can be given a name with `let`, which then has that type too. Where two types have to be
the same (the two branches of an `if`, the arms of a band), an empty list is the same as any list type and
the type of the whole is the other one.

Nothing is converted silently, with one exception: the operands of `&` (section 7.2). In particular a
number is never a bool and a text is never a number; `num` and `str` (BUILTINS.md) convert explicitly.

## 5. Expressions

### 5.1 Grammar

    expr        = "if" expr "then" expr "else" expr | or-expr
    or-expr     = and-expr { "or" and-expr }
    and-expr    = not-expr { "and" not-expr }
    not-expr    = [ "not" ] comparison
    comparison  = concat [ comp-op concat ]
    comp-op     = "==" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "not" "in"
    concat      = sum { "&" sum }
    sum         = product { ( "+" | "-" ) product }
    product     = unary { ( "*" | "/" | "div" | "mod" ) unary }
    unary       = [ "-" ] power
    power       = primary [ "^" [ "-" ] primary ]
    primary     = NUMBER | TEXT | "true" | "false" | NAME | call | "(" expr ")" | list | band
    call        = NAME "(" [ expr { "," expr } ] ")"
    list        = "[" [ expr { "," expr } ] "]"
    band        = "band" expr "{" arms "}"
    arms        = upto { "," upto } [ "," above ] | above
    upto        = "upto" [ "-" ] NUMBER ":" expr
    above       = "above" ":" expr

A NAME directly followed by `(` is always a call.

### 5.2 Precedence

From the loosest binding to the tightest:

| level | operators | grouping |
|---|---|---|
| 1 | `if` ... `then` ... `else` ... | the `else` expression extends as far to the right as it can |
| 2 | `or` | left to right |
| 3 | `and` | left to right |
| 4 | `not` | prefix, at most one |
| 5 | `==` `!=` `<` `<=` `>` `>=` `in` `not in` | at most one per comparison |
| 6 | `&` | left to right |
| 7 | `+` `-` | left to right |
| 8 | `*` `/` `div` `mod` | left to right |
| 9 | `-` | prefix, at most one |
| 10 | `^` | at most one per power; the exponent may carry a `-` of its own |

Consequences worth spelling out:

- `-2 ^ 2` is `-(2 ^ 2)`, and `2 ^ -2` is `2 ^ (-2)`.
- `not a == b` is `not (a == b)`.
- `a - b - c` is `(a - b) - c` and `a / b / c` is `(a / b) / c`.
- `"n=" & 1 + 2` is `"n=" & (1 + 2)`, and `a & b == c & d` compares the two concatenations.
- Comparisons and powers do not chain: `a < b < c` and `a ^ b ^ c` are errors, not something with a
  grouping. Write `a < b and b < c`, `(a ^ b) ^ c`.
- An `if` is an `expr`, not an operand: it can stand wherever the grammar says `expr` (the whole of a
  statement's expression, inside parentheses, as an argument, an item, a branch of another `if`, an arm or
  the subject of a band), but `1 + if a then b else c` is a syntax error. Write `1 + (if a then b else c)`.
- Two prefix operators in a row (`- -a`, `not not a`) are syntax errors; use parentheses.

### 5.3 Operators

For each operator: the types it accepts, the type of the result, what it computes. Operands of other types
are a type error (ERRORS.md).

| operator | operands | result | meaning |
|---|---|---|---|
| `a or b` | bool, bool | bool | true when a is true, otherwise b (section 8.3) |
| `a and b` | bool, bool | bool | false when a is false, otherwise b (section 8.3) |
| `not a` | bool | bool | |
| `a == b`, `a != b` | two numbers, two texts or two bools | bool | equality (sections 6.5 and 7.1) |
| `a < b`, `a <= b`, `a > b`, `a >= b` | two numbers or two texts | bool | order (sections 6.5 and 7.1) |
| `a in b`, `a not in b` | a scalar and a list of that scalar type, or any scalar and an empty list | bool | whether some item of b equals a, by the equality of `==`; `not in` is the opposite |
| `a & b` | each a number, a text or a bool | text | concatenation (section 7.2) |
| `a + b`, `a - b`, `a * b`, `a / b` | number, number | number | section 6.3 |
| `a div b`, `a mod b` | number, number | number | section 6.3 |
| `-a` | number | number | |
| `a ^ b` | number, number | number | section 6.4 |

Lists cannot be compared with `==` or `!=`.

### 5.4 The other forms

- `if c then a else b`: c must be a bool, a and b must have the same type, which is the type of the whole.
- `[a, b, ...]`: every item must be a scalar, and all items must have the type of the first one. The type
  is the list of that type; `[]` is the empty list.
- `f(a, b, ...)`: f must be a built-in function, the number of arguments must be one it accepts, and each
  argument must have the type of its parameter (`../builtins.mjs`).
- `band s { upto L1: r1, upto L2: r2, ..., above: r }`: selects a result by where a number falls. The
  subject s must be a number. Each limit is a number literal, optionally with a `-` before it, and each
  limit must be greater than the limit before it. All results must have the same type, which is the type of
  the band. The value is the result of the first `upto` arm whose limit is greater than or equal to the
  subject; when there is none it is the result of the `above` arm; when there is no `above` arm either, the
  evaluation fails (E_NO_BAND).

## 6. Numbers

### 6.1 What a number is

A number is an exact decimal number with at most `MAX_FRACTION_DIGITS` digits after the point and a
magnitude below 10 to the power `MAX_INTEGER_DIGITS`. Binary floating point is never involved: `0.1 + 0.2`
is exactly `0.3`. There is one zero; it has no sign.

### 6.2 Results of operations

Wherever this document or BUILTINS.md says an operation gives a number without saying more, the result is
made in two steps from the mathematically exact result:

1. Rounding. An exact result with more than `MAX_FRACTION_DIGITS` digits after the point is rounded to
   `MAX_FRACTION_DIGITS` digits, to the nearer of its two neighbours. When it lies exactly halfway between
   them it goes to the neighbour whose last digit is even. The rounding happens once, on the exact result
   of the operation, never on an intermediate value inside it.
2. Range. A result (after step 1) whose magnitude is not below 10 to the power `MAX_INTEGER_DIGITS` is not
   a number: the operation fails with E_OVERFLOW.

Only results are checked. A value that appears inside the calculation of one operation and is out of range
does not matter as long as the result of the operation is in range.

### 6.3 Arithmetic

- `a + b`, `a - b`, `a * b`: the sum, the difference, the product.
- `a / b`: the quotient. E_DIV_ZERO when b is zero.
- `a div b`: the whole number of times b goes into a: the greatest whole number that is not greater than
  the exact quotient a / b. `7 div 2` is 3, `-7 div 2` is -4, `7.5 div 0.5` is 15. E_DIV_ZERO when b is
  zero.
- `a mod b`: what is left over, `a - b * (a div b)`, computed exactly. It is zero or has the sign of b:
  `-7 mod 3` is 2, `7 mod -3` is -2, `7.5 mod 2` is 1.5. E_DIV_ZERO when b is zero. Its magnitude is always
  below that of b, so `mod` never overflows, whatever a div b would be.
- `-a`: the negation.

### 6.4 Power

`a ^ b` needs a whole exponent whose magnitude is at most `MAX_EXPONENT`; any other exponent is E_DOMAIN.

- For b >= 0 the result is a multiplied b times by itself, exactly, then treated as in section 6.2 (rounded
  once). `a ^ 0` is 1 for every a, zero included.
- For b < 0 the result is 1 divided by the exact value of `a ^ (-b)`, then treated as in section 6.2. When a
  is zero this is E_DIV_ZERO.

The conditions are examined in this order: the exponent (E_DOMAIN), a zero base with a negative exponent
(E_DIV_ZERO), the range of the result (E_OVERFLOW).

### 6.5 Equality and order

Numbers are compared by value: `2.50 == 2.5` is true.

### 6.6 Numbers as text

Two notations are used wherever a number is written or read as text.

The canonical notation is how a number is written: a `-` when the number is negative, the digits before
the point without leading zeros (a single `0` when there are none), and, only when the number is not whole,
a point and the digits after it without trailing zeros. `2.50` is written `2.5`, `-0.10` is `-0.1`, `3.00`
is `3`, zero is `0`. No exponent, no digit grouping.

The plain notation is how a number is read: an optional `-`, then 1 to `MAX_INTEGER_DIGITS` digits,
then optionally a point and 1 to `MAX_FRACTION_DIGITS` digits. Digits are `0` to `9`. Nothing else is
accepted: no spaces, no `+`, no `_`, no `%`, no exponent, and digits on both sides of a point. Leading and
trailing zeros are allowed and count as digits. `-0` and `-0.0` are zero.

## 7. Text

### 7.1 What a text is

A text is a sequence of characters, a character being one Unicode code point. Wherever a length or a
position in a text is counted, it is counted in characters, never in the units of some encoding. A text has
at most `MAX_TEXT_LENGTH` characters.

Two texts are equal when they have the same characters in the same order. Nothing is folded or normalised:
`"a" == "A"` is false. Texts are ordered character by character, each character by its code point: the
first position at which two texts differ decides, and a text that is the beginning of a longer one is the
smaller of the two.

### 7.2 Concatenation

`a & b` is the text of a followed by the text of b. An operand that is a number is written in the canonical
notation (section 6.6); a bool is written `true` or `false`; a text is taken as it is. A result of more than
`MAX_TEXT_LENGTH` characters fails with E_TEXT_LIMIT.

## 8. Evaluation

One evaluation takes the inputs of one request and gives a result or fails with one error. Evaluations do
not influence each other.

### 8.1 Inputs

The caller passes the inputs as an object with one property per input, named like the input. A property
that is absent or `undefined` means the input is left out: it then has its default, and an input without a
default is E_INPUT_MISSING. Every other value must be of the input's type in this form:

| type | accepted |
|---|---|
| `number` | a string in the plain notation (section 6.6), or a JavaScript number that is whole and has a magnitude below 10 to the power `MAX_INTEGER_DIGITS` |
| `text` | a string of at most `MAX_TEXT_LENGTH` characters without unpaired surrogates |
| `bool` | `true` or `false` |
| `list of T` | an array of at most `MAX_LIST_ITEMS` items, each acceptable for T |

Anything else, `null` included, is E_INPUT_TYPE. A property that is not the name of an input is
E_INPUT_UNKNOWN. All inputs are examined before anything is evaluated; ERRORS.md says which problem is
reported when there are several. Leaving out the argument altogether is the same as passing `{}`; an
argument that is not an object (or is `null` or an array) is E_INPUT_TYPE.

### 8.2 Statements

The statements are evaluated one after the other in the order of the source, every one of them, whether or
not anything uses its value:

- `let`: the expression is evaluated and the name stands for its value from then on.
- `require`: the condition is evaluated; when it is false the evaluation fails with E_REQUIRE.
- `charge`: section 8.4.

The first error ends the evaluation; nothing after it is evaluated.

### 8.3 Expressions

Operands are evaluated from left to right, and an operator is applied after its operands have been
evaluated; the arguments of a call and the items of a list likewise, left to right, all of them, before the
function is applied. The exceptions are the forms that choose:

- `a and b` evaluates a; when it is false the result is false and b is not evaluated.
- `a or b` evaluates a; when it is true the result is true and b is not evaluated.
- `if c then a else b` evaluates c and then only the branch it selects.
- `band` evaluates the subject once, then only the result of the arm it selects (limits are literals and
  have nothing to evaluate).

What is not evaluated cannot fail.

### 8.4 Charges and amounts

An amount is a number with exactly the sheet's precision in decimals. Rounding to an amount is commercial
rounding: to the nearest amount, and a value exactly halfway between two amounts goes to the one further
from zero (at precision 2, `0.125` becomes `0.13` and `-0.125` becomes `-0.13`).

A `charge` statement is evaluated like this:

1. With a `when`, the condition is evaluated first. When it is false the charge is not made: its expression
   is not evaluated, the result has no entry for it, and its name stands for 0 from then on.
2. Otherwise the expression is evaluated and rounded to an amount. The name of the charge stands for that
   amount from then on. An amount whose magnitude is not below 10 to the power `MAX_INTEGER_DIGITS` is
   E_OVERFLOW.

The total of a sheet is the sum of the amounts of the charges that were made, that is, of the rounded
amounts. It is not rounded again and it has no upper limit. A sheet without charges, or with none made, has
the total zero.

### 8.5 The result

The sheet of section 1, evaluated with `{ weight: "5", zone: "A" }`, gives

    {
      sheet: "Parcel domestic",
      charges: [ { name: "freight", amount: "13.70" }, { name: "fuel", amount: "1.71" } ],
      total: "15.41",
      values: { chargeable: "5", rate: "1.9" }
    }

- `sheet`: the name from the header.
- `charges`: the charges that were made, in the order of their statements. `amount` is a string: the amount
  with exactly the sheet's precision in decimals (no point at precision 0), a `-` before a negative amount,
  never before a zero one.
- `total`: the total, written like an amount.
- `values`: one property per `let`, in external form.

The external form of a value is: for a number, a string in the canonical notation (section 6.6); for a
text, the string; for a bool, `true` or `false`; for a list, an array of the external forms of its items.

## 9. Using the language from JavaScript

`compile(source)` takes the source of a sheet and returns the compiled sheet, or throws the first error of
the sheet (a `TariffError`). Compiling never evaluates anything: an expression that can only fail, like
`1 / 0`, compiles, and fails when it is evaluated.

A compiled sheet is an object with

- `name`: the name from the header;
- `precision`: the number of decimals of its amounts, a JavaScript number;
- `inputs`: an array with one entry per input in the order of their statements,
  `{ name, type, required }`, where `type` is the type as written in this document (`"number"`,
  `"list of text"`, ...) and `required` says whether the input has no default; an input with a default
  also has `default`, the default in external form (section 8.5);
- `evaluate(inputs)`: evaluates the sheet for one request and returns the result of section 8.5, or throws
  the error of the evaluation (a `TariffError`). It can be called any number of times; every call returns a
  result of its own and leaves the object it was given as it was.
