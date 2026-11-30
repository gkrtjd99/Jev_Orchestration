# Manifest format, version 3

This is the description partners receive with their upload account. `importManifest(input, options)` in
`importer.mjs` implements it. When a partner asks "what happens if ...", the answer is on this page.

## 1. Text

- A manifest is text. `input` is a string, or bytes (`Uint8Array`) that hold UTF-8. Bytes that are not valid
  UTF-8 are refused (`INVALID_ENCODING`).
- A byte order mark (U+FEFF) at the very beginning is not part of the manifest.
- Lines end with LF or with CRLF. Lines are numbered from 1 the way a text editor numbers them: every line
  counts, also blank lines and the lines inside a quoted field. A CRLF is one line end wherever it stands.
- A line that is empty or holds only spaces and tabs is skipped, unless it lies inside a quoted field.

## 2. Records and fields

- Every other line is a record. A record continues on the next line only inside a quoted field. The line
  of a record is the number of the line on which it starts.
- Fields are separated by the delimiter: `options.delimiter`, which is `','` (the default) or `';'`. Any
  other delimiter is refused (`INVALID_DELIMITER`).
- A field is quoted when its first character, not counting spaces and tabs in front of it, is a double
  quote. A quoted field runs to the next double quote that is not doubled. Inside it delimiters and line
  ends are data and are kept as written, and two double quotes stand for one.
- Between the closing quote and the delimiter or the end of the line only spaces and tabs may stand.
  Anything else makes the file unreadable (`BAD_QUOTING`), and so does a quoted field that is still open
  where the input ends (`UNTERMINATED_QUOTE`).
- In a field that is not quoted a double quote is an ordinary character (`24" monitor`), and the spaces and
  tabs at both ends of the field do not belong to it.
- A field without characters is empty.

## 3. Header

- The first record is the header. A manifest without any record is refused (`EMPTY_MANIFEST`).
- Header names are matched without regard to case, with full-width forms read as in section 5, and with the
  spaces, hyphens and underscores in them ignored: `Shipment ID`, `shipment-id` and `SHIPMENT_ID` name the
  same column.
- The columns, in their fixed order, with the other names they go by:

  | column           | also                      |          |
  |------------------|---------------------------|----------|
  | `shipment_id`    | `id`, `shipment`          | required |
  | `consignee`      | `consignee_name`, `receiver` | required |
  | `weight`         | `gross_weight`            | required |
  | `pieces`         | `pcs`, `quantity`         |          |
  | `declared_value` | `value`                   |          |
  | `ready_date`     | `ready`, `pickup_date`    |          |
  | `notes`          | `remarks`                 |          |

- Header cells are read from left to right. Two cells that name the same column make the file unreadable
  (`DUPLICATE_COLUMN`); after that, a required column that is not there does (`MISSING_COLUMN`). Cells that
  name no column are ignored together with everything below them.

## 4. Rows

- A record with fewer fields than the header has cells is read as if the missing fields were empty. A
  column that the header does not have is read as empty in every record.
- A record with more fields than the header has cells is rejected with the single error `TOO_MANY_FIELDS`
  (field `null`) and none of its fields are looked at; unless every extra field is empty, in which case
  the extra fields are dropped and the record is read normally.
- `shipment_id`, required. Surrounding white space is ignored and letters are upper-cased. What remains
  must be 3 to 20 characters out of `A`-`Z`, `0`-`9` and the hyphen (`INVALID_ID`). The upper-cased text is
  the stored id.
- `consignee`, required. Stored in Unicode normalisation form C, with every run of white space (line ends
  included) turned into one space and nothing at the ends.
- `weight`, required. A number, optionally followed by a unit, with or without white space between them
  and around them. The number is digits with an optional decimal part (`12`, `12.5`, `0.25`); no sign, no
  exponent, no thousands separator, and digits on both sides of the point. The units are `kg` (also when no
  unit is written), `g`, `t` and `lb`, in either case. One kg is 1 000 g, one t is 1 000 000 g and one lb
  is 453.59237 g. The stored weight is whole grams, rounded half up, and it is computed exactly from the
  digits as written, however many there are. A stored weight below 1 g or above 40 000 000 g is rejected,
  and so is everything that does not read as a weight (`INVALID_WEIGHT`).
- `pieces`, optional, 1 when empty. Digits only, surrounding white space ignored, from 1 to 9999
  (`INVALID_PIECES`).
- `declared_value`, optional, `null` when empty. Surrounding white space ignored; up to 13 digits,
  optionally a point and one or two more digits (`INVALID_VALUE`). Stored exactly, in cents.
- `ready_date`, optional, `null` when empty. Surrounding white space ignored; `YYYY-MM-DD`, and the day
  must exist in the calendar (`INVALID_DATE`). Stored as that text.
- `notes`, optional, the empty string when empty. Stored in normalisation form C and otherwise as written.
- A field that is empty or holds white space only counts as not filled in: `MISSING_VALUE` for a required
  column, the value named above for `pieces`, `declared_value` and `ready_date`.
- Every field of a record is checked. A record with at least one error is rejected, and its errors are
  listed in the order of the table in section 3.

## 5. Full-width forms

East Asian input methods produce full-width variants of the ASCII characters (U+FF01 to U+FF5E) and the
ideographic space (U+3000). In header names and in the columns `shipment_id`, `weight`, `pieces`,
`declared_value` and `ready_date` they mean what the ASCII characters mean, and the stored value holds the
ASCII characters. In `consignee` and `notes` full-width forms are kept the way they were written. They
never act as a delimiter or as a quote.

## 6. Duplicates

- A shipment id may be accepted once per manifest. Ids are compared in their stored form.
- The first record that is accepted with an id owns it. A later record with the same id gets
  `DUPLICATE_ID`. A record that was rejected, for whatever reason, does not own its id.
- `options.knownIds` lists the ids (stored form) that are already in the system. A record with one of
  them gets `ALREADY_IMPORTED`.
- Both checks are made for every record whose `shipment_id` is valid, whatever the state of its other
  fields. The error is reported for the field `shipment_id`, next to the record's other errors.

## 7. Result

`importManifest` returns `{ shipments, errors, summary }`.

- `shipments`: the accepted records in the order of the file, each
  `{ line, id, consignee, weightGrams, pieces, valueCents, readyDate, notes }`.
- `errors`: `{ line, field, code }` in the order of the file; `field` is the column name from section 3.
- `summary`: `{ records, imported, rejected, totalWeightGrams, totalPieces, totalValueCents }`. `records`
  counts the records below the header; the totals cover the accepted records.

## 8. Unreadable files

A file that cannot be read at all is refused with a `ValidationError` whose `code` is one of
`INVALID_ENCODING`, `INVALID_DELIMITER`, `EMPTY_MANIFEST`, `DUPLICATE_COLUMN`, `MISSING_COLUMN`,
`BAD_QUOTING`, `UNTERMINATED_QUOTE`. The last two carry `line`, the line of the record in which the
quoting went wrong. Nothing is imported from such a file.
