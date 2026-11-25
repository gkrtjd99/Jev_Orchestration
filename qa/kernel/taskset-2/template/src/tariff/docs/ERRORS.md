# Tariff sheets: errors

Part of the language definition ([SPEC.md](SPEC.md)). Section numbers refer to SPEC.md.

## 1. What an error looks like

Every error of a sheet or of an evaluation is a `TariffError` (`../errors.mjs`) with

- `code`: one of the codes below. Callers tell errors apart by the code and by nothing else;
- `line`, `column`: the place of a token of the source, counted as the tokeniser counts them, or `null` for
  both when the error has no place in the source (the input errors);
- `input`: only on input errors, the name of the input or of the property concerned;
- `reason`: only on E_REQUIRE, the text of the `require` statement;
- a message for people, whose wording is not part of the definition.

The editor puts the cursor on `line` and `column` and the desks quote them in tickets, so the place of an
error is part of the definition just as its code is. Two terms are used for places:

- the *first token* of an expression is the first token of its text: the `(` of a parenthesised
  expression, the `-` or `not` of a prefix operator, the `if`, the `band`, the `[` of a list, the name of a
  call, and for an expression with a binary operator the first token of its left operand;
- the *operator token* of a binary or prefix operator is the token of the operator itself; for `not in` it
  is the `not`.

## 2. Which error is reported

A sheet is taken through the stages of section 1 one after the other, and every stage is finished for the
whole sheet before the next begins. So:

- a sheet with a lexical error anywhere reports that error, whatever else is wrong with it and wherever;
- a sheet without lexical errors but with a syntax error reports the syntax error, even when a line
  before it has something the checker would reject;
- only a sheet that parses is checked, and only a sheet that passes the checker can be evaluated. Compiling
  never reports an error of the input or evaluation stage.

Within a stage exactly one error is reported: the first, in the order that the stage's section below
defines.

## 3. Lexical errors

Reported by the tokeniser, the first one in the source.

| code | when | place |
|---|---|---|
| E_SOURCE_SIZE | the source is longer than `MAX_SOURCE_LENGTH` | line 1, column 1 |
| E_CHAR | a character that cannot begin a token | that character |
| E_NUMBER | a malformed number literal, or one with too many digits | the first digit |
| E_TEXT | a text literal that is not closed on its line or is too long | the opening quote |
| E_TEXT | an unknown escape, or a `\u{...}` that is not a character | the backslash |
| E_NAME | a word longer than `MAX_NAME_LENGTH` | its first character |

## 4. Syntax errors

The parser reads the tokens in source order (newline tokens inside brackets do not exist for it, section
3.2) and reports the first token at which something is wrong. For one token the questions are asked in this
order:

1. Can the token stand here at all? A token *can stand here* when some sheet that satisfies the grammar of
   sections 3.1 and 5.1 begins with the tokens read so far followed by this token. If not:
   - E_CHAIN when the token is one of `==` `!=` `<` `<=` `>` `>=` `in` and comes directly after a complete
     comparison (the second `<` of `a < b < c`, the `==` of `a in b == c`), or is `^` and comes directly
     after a complete power (the second `^` of `a ^ b ^ c` and of `a ^ -b ^ c`);
   - E_SYNTAX in every other case.
2. Does the token begin something that is over a limit of section 3.5?
   - E_LIMIT when it is the first token of a statement and the sheet already has `MAX_STATEMENTS`
     statements, or the first token of an item of a list that already has `MAX_LIST_ITEMS` items, or a
     token of a statement that already has `MAX_STATEMENT_TOKENS` tokens;
   - E_DEPTH when it is an opening token (`(`, `[`, `{` or `if`) whose level would be above `MAX_NESTING`.

   When both apply, E_LIMIT is reported.

The place is always the place of that token. Some cases, to fix the reading:

| source | error |
|---|---|
| `let x = 1 +` at the end of a line | E_SYNTAX at the newline token |
| `let x = (1 + 2` and then the end of the source | E_SYNTAX at the end token |
| `let x = 1 2` | E_SYNTAX at `2` |
| `let x = a not b` | E_SYNTAX at `b`: after an operand, `not` can stand (it may begin `not in`) |
| `let x = a < b not in c` | E_SYNTAX at the `not`: it is not one of the tokens of E_CHAIN |
| `let x = 1 + if a then 2 else 3` | E_SYNTAX at the `if` |
| `let x = - - 1` | E_SYNTAX at the second `-` |
| `let x = max(1, )` | E_SYNTAX at the `)` |
| `input a: number = 1 + 1` | E_SYNTAX at the `+`: a default is a constant |
| `let x = 2 ^ 3 ^ 2` | E_CHAIN at the second `^` |

A token that cannot stand where it is is never an E_LIMIT or an E_DEPTH: a stray `(` after a complete
expression is E_SYNTAX however deep it would be and however long the statement already is.

## 5. Static errors

### 5.1 The codes

| code | when | place |
|---|---|---|
| E_PRECISION | the number after `precision` is not a whole number from 0 to `MAX_PRECISION` | that number |
| E_ORDER | an `input` statement after a statement of another kind | the `input` keyword |
| E_DUPLICATE | an input, let or charge declares a name that an earlier statement declared | the name in the later statement |
| E_UNDEFINED | a name is used that no earlier statement declared | that name |
| E_UNKNOWN_FUNCTION | a call of something that is not a built-in function | the name of the call |
| E_ARITY | a call with a number of arguments the function does not accept | the name of the call |
| E_BAND_ORDER | a band limit that is not greater than the limit before it | the first token of that limit (its `-` when it has one) |
| E_TYPE | see below | see below |

E_TYPE, by what is wrong:

| what | place |
|---|---|
| an operand of a binary or prefix operator has a type the operator does not accept, or the two operands do not go together (section 5.3) | the operator token |
| an argument does not have the type of its parameter | the first token of that argument |
| the condition of an `if` is not a bool | the first token of the condition |
| the branches of an `if` do not have the same type | the first token of the `else` expression |
| an item of a list is a list, or does not have the type of the first item | the first token of that item |
| the subject of a band is not a number | the first token of the subject |
| the result of an arm of a band does not have the type of the results before it | the first token of that result |
| the expression of a `charge` is not a number | the first token of the expression |
| the condition of a `when` or of a `require` is not a bool | the first token of the condition |
| the default of an input does not fit the declared type (section 3.4) | the first token of the default |

### 5.2 The order

The checker reports the first error in this order.

1. The header (E_PRECISION).
2. The statements, in source order. For each statement, in this order:
   1. E_ORDER;
   2. E_DUPLICATE;
   3. what the statement contains:
      - `input`: the default (E_TYPE);
      - `let`: its expression is checked;
      - `charge`: its expression is checked, then it must be a number (E_TYPE); then the condition, if
        there is one, is checked, then it must be a bool (E_TYPE);
      - `require`: its condition is checked, then it must be a bool (E_TYPE).

   The name a statement declares exists for the statements after it, so a statement that uses its own name
   is E_UNDEFINED (unless an earlier statement declared the name, which is E_DUPLICATE in step 2).

An expression is checked from the inside out: first each of its parts is checked completely, in the order
in which the parts are written, then the expression itself. The parts of an expression are its operands,
its arguments, its items, the condition and the two branches of an `if`, the subject of a band and the
results of its arms. The checks of the expression itself, in their order:

- a name: E_UNDEFINED;
- an operator: E_TYPE;
- an `if`: the condition (E_TYPE), then the branches (E_TYPE);
- a list: the items from left to right (E_TYPE at the first one that is wrong);
- a call: E_UNKNOWN_FUNCTION, then E_ARITY, then the arguments from left to right (E_TYPE at the first one
  that is wrong);
- a band: the subject (E_TYPE), then the limits from left to right (E_BAND_ORDER at the first one that is
  wrong), then the results from left to right (E_TYPE at the first one that is wrong).

For example, `nope(1 + "a")` is E_TYPE at the `+`, because the argument is checked before the call;
`true + missing` is E_UNDEFINED at `missing`, because both operands are checked before the operator; and
`if 1 then missing else 2` is E_UNDEFINED as well.

## 6. Input errors

Reported by an evaluation before anything is evaluated. They have no place in the source: `line` and
`column` are `null`.

| code | when | `input` |
|---|---|---|
| E_INPUT_TYPE | the argument is not an object | not present |
| E_INPUT_MISSING | an input without a default is left out | the name of the input |
| E_INPUT_TYPE | the value given for an input is not acceptable for its type (section 8.1) | the name of the input |
| E_INPUT_UNKNOWN | a property of the argument is not the name of an input | the name of the property |

The order: the argument itself; then the inputs in the order of their statements, where the first input
that is missing or unacceptable is reported; and only when every input is in order, the first property, in
the order of `Object.keys`, that is not the name of an input.

## 7. Evaluation errors

The first error that occurs when the sheet is evaluated in the order of sections 8.2 to 8.4.

| code | when | place |
|---|---|---|
| E_DIV_ZERO | `/`, `div` or `mod` with a right operand of zero | the operator token |
| E_DIV_ZERO | `^` with a base of zero and a negative exponent | the `^` |
| E_DOMAIN | `^` with an exponent that is not whole or is beyond `MAX_EXPONENT` | the `^` |
| E_DOMAIN | an argument outside what the function accepts (BUILTINS.md) | the name of the call |
| E_OVERFLOW | the result of an operator is out of range (section 6.2) | the operator token |
| E_OVERFLOW | the result of a function is out of range | the name of the call |
| E_OVERFLOW | the amount of a charge is out of range (section 8.4) | the name of the charge in its statement |
| E_CONVERT | `num` of a text that is not a number | the name of the call |
| E_TEXT_LIMIT | the result of `&` is too long (section 7.2) | the `&` |
| E_NO_BAND | no arm of a band applies (section 5.4) | the `band` keyword |
| E_REQUIRE | the condition of a `require` is false | the `require` keyword |

An operator fails after both of its operands have been evaluated, a function after all of its arguments
have been: in `(1 / 0) + num("x")` the division fails and `num` is never called, and in
`num("x") + (1 / 0)` it is the other way round.
