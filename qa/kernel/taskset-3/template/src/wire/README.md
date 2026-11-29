# wire

The wire layer of the depot's device and partner links: the handheld scanners on the serial
concentrator, the dock controllers, the customs terminal and the carrier exchange. Everything that
turns text into bytes or bytes into text for one of these links lives here: text fields in the
encodings the partners use, binary number fields, fixed-width records, frames, and streams that
arrive in pieces.

Everything here takes bytes as a `Uint8Array` (or a list of byte values) and gives back plain data:
strings, numbers, bigints, plain `Uint8Array`s, arrays and plain records. No function of this
subsystem hands a `Buffer`, a decoder or any other platform object to its caller, and none changes
the bytes it is given.

## Public API

Callers import from `src/wire/index.mjs` and from nowhere else. What that file exports is the
public API; the other files are free to be rearranged as long as it stays as it is.

| file           | what it is for                                                                    |
|----------------|-----------------------------------------------------------------------------------|
| `values.mjs`   | byte values at the edge: normalising, the JSON form used in the job queue         |
| `text.mjs`     | text into bytes and back in a named encoding, byte lengths, writing into a field  |
| `fields.mjs`   | filling, allocating, fixed-width text fields                                      |
| `search.mjs`   | finding markers, splitting at separators                                          |
| `compare.mjs`  | comparing, sorting, joining, cutting, copying                                     |
| `numbers.mjs`  | binary number fields in both byte orders, byte order swaps                        |
| `armor.mjs`    | hexadecimal, base64, and the strict armor of the carrier portals                  |
| `charset.mjs`  | character sets by their standard labels, whole messages and messages in pieces    |
| `chunks.mjs`   | text streams that arrive in pieces, in any byte encoding                          |
| `framing.mjs`  | frames of the dock controller link                                                |
| `scanner.mjs`  | telegrams of the handheld scanners                                                |
| `carrier.mjs`  | messages of the carrier exchange                                                  |
| `record.mjs`   | fixed-layout records of the customs terminal                                      |
| `dump.mjs`     | bytes made readable for the link log                                              |
| `bytes.mjs`    | internal: bytes in, plain values out, shared argument checks                      |

## Conventions

* An argument the subsystem itself refuses is a `ValidationError` (`src/util/errors.mjs`) whose
  `code` says what was wrong; each function documents its codes. Messages are for people and may change.
* Everything else is the platform's behaviour, on purpose. Encodings, offsets, lengths, values and
  labels are passed on as the caller gave them, and what the platform does with them is what the
  function does: the same lenient reading of malformed text, the same coercions, the same errors
  (callers tell them apart by `name` and `code`, for example `RangeError` / `ERR_OUT_OF_RANGE`).
  Both ends of every link were written against Node, and partners have come to depend on the
  corners: a scanner that sends half a character, a carrier that pads base64 twice, firmware that
  writes -1 into an unsigned field and expects the error.
* There are two families of text conversion and they are not interchangeable. The byte encodings
  (`utf8`, `utf16le` / `ucs2`, `latin1` / `binary`, `ascii`, `hex`, `base64`, `base64url`) never fail
  on malformed input. The character sets of `charset.mjs` (`utf-8`, `utf-16le`, `windows-1252`,
  by any label of the Encoding Standard) follow that standard and can be made strict with `fatal`.
* Sizes a caller asks for are limited to `MAX_BYTES` (1 MiB).
