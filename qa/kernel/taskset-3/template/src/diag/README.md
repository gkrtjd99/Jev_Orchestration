# diag

Diagnostics of the back office: values, payloads and failures as the text that goes into support
tickets, audit lines, operator screens and the operations log.

Nothing here prints. Every function takes values and gives back text (or a list of texts); the
callers decide where it goes.

## Public API

Callers import from `src/diag/index.mjs` and from nowhere else. What that file exports is the
public API; the other files are free to be rearranged as long as it stays as it is.

| file            | what it is for                                                                 |
|-----------------|--------------------------------------------------------------------------------|
| `options.mjs`   | the rendering options, checked and completed                                   |
| `profiles.mjs`  | named sets of options: ticket, audit, screen, dump, wire                       |
| `render.mjs`    | any value as text; the hook a value can use to render itself                   |
| `message.mjs`   | messages from a template with placeholders; lines of the operations log        |
| `catalogue.mjs` | the wording of the notices, by code                                            |
| `audit.mjs`     | audit lines                                                                    |
| `failures.mjs`  | failures in full, their headlines, chains of causes                            |
| `ticket.mjs`    | the body and subject of a support ticket                                       |
| `screen.mjs`    | values and detail rows for panels of a fixed width                             |
| `table.mjs`     | lists of records as a table                                                    |
| `payload.mjs`   | previews, full dumps and wire forms of payloads                                |
| `changes.mjs`   | two versions of a value compared line by line                                  |
| `snapshot.mjs`  | stable, complete text of a value for regression cases                          |
| `plain.mjs`     | terminal output without control sequences                                      |

## Conventions

* The text of a value is the text the platform's inspector gives for it, and a message is filled
  in the way the platform's formatter fills it. That is deliberate and it is a contract: tickets
  are compared with earlier tickets, the archive job reads audit lines back, snapshot files are
  compared byte by byte, and the screens have fixed widths. A change of a quote character, of a
  line break or of the spacing in a list shows up somewhere as a difference.
* Options are always checked first (`renderOptions`); an unknown option or a value of the wrong
  kind is a `ValidationError` with code `BAD_OPTION` (`src/util/errors.mjs`). Each function
  documents its other codes. Messages of errors are for people and may change.
* Colours are never used, and getters are never called while rendering: a getter shows up as
  `[Getter]`.
* A value can render itself by having a method under `RENDER_HOOK`. The hook receives the number of
  levels left, the options in force and a function that renders a value with given options. With
  the option `customInspect: false` (the 'wire' profile) hooks are not used.
* Whatever a caller's own code throws while a value is rendered (a hook, a `toString`, a
  `valueOf`, a `toJSON`) is passed on unchanged.
