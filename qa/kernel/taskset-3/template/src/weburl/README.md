# weburl

Web addresses as the depot handles them: the links it stores on shipments and documents, the
endpoints carriers and customers register for notifications, the links it hands out for tracking,
and the addresses the carrier client follows when a portal redirects.

Everything here takes addresses as text and gives back text or plain, frozen records. No function
of this subsystem hands a parser object to its caller.

## Public API

Callers import from `src/weburl/index.mjs` and from nowhere else. What that file exports is the
public API; the other files are free to be rearranged as long as it stays as it is.

| file            | what it is for                                                                  |
|-----------------|---------------------------------------------------------------------------------|
| `address.mjs`   | an address in parsed form, validity, the normal spelling of an address          |
| `resolve.mjs`   | references relative to a base, redirect chains                                  |
| `origin.mjs`    | origins, same-origin checks, addresses that may carry secrets                   |
| `hosts.mjs`     | what kind of host an address has, private hosts, host patterns                  |
| `endpoint.mjs`  | the checks a notification endpoint has to pass before it is stored              |
| `query.mjs`     | reading query strings                                                           |
| `params.mjs`    | changing the query of an address                                                |
| `canonical.mjs` | one spelling per link, for comparing and de-duplicating                         |
| `rewrite.mjs`   | field-by-field changes and the gateway's rewrite rules                          |
| `files.mjs`     | `file:` links into the document store                                           |
| `request.mjs`   | what the carrier client needs to open a connection                              |
| `logging.mjs`   | addresses that are safe to write to a log                                       |
| `contact.mjs`   | `mailto:` and `tel:` links on contact cards                                     |
| `tracking.mjs`  | tracking links of the carrier portals                                           |
| `pagination.mjs`| page links of the list endpoints                                                |
| `signing.mjs`   | the text that is signed for a download link, and the signed link                |
| `allowlist.mjs` | where the carrier client may connect                                            |
| `display.mjs`   | short, readable forms of addresses for lists and labels                         |
| `links.mjs`     | the links on a portal page                                                      |
| `feeds.mjs`     | the WebSocket feed of a carrier API                                             |
| `proxy.mjs`     | which proxy an outbound request goes through                                    |
| `returns.mjs`   | return addresses carried in a query parameter                                   |
| `parse.mjs`     | internal: text into a parsed address, with the subsystem's error codes          |

## Conventions

* An address that cannot be parsed is a `ValidationError` (`src/util/errors.mjs`). The `code` says
  what was wrong; each function documents its codes. Messages are for people and may change.
* Parsing and serialising follow the URL Standard (https://url.spec.whatwg.org/), which is what
  browsers and the carriers' HTTP clients do. That matters: an endpoint that we check in one
  spelling and a client then requests in another is a hole. Whatever is stored or compared is
  therefore the address as the standard serialises it, never the text as it was typed.
* A field change that the standard ignores (a port on a `file:` address, a host on `mailto:`) is
  ignored here as well, silently. Rewrite rules rely on that.
* Query strings are `application/x-www-form-urlencoded`, again as the standard defines it.
