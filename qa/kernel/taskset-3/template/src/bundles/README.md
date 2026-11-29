# bundles

Compressed files as the depot exchanges them with carriers, forwarders and customs: manifests,
declarations, status messages and the documents of a consignment. Four shapes are in use.

| shape     | what it is                                                              | who sends it                          |
|-----------|-------------------------------------------------------------------------|---------------------------------------|
| gzip file | one or more gzip members (RFC 1952)                                     | port authority archive, most carriers |
| record    | one payload in the zlib format (RFC 1950), optionally with a dictionary | EDI mailboxes, customs gateway        |
| frame     | a size and a bare deflate stream (RFC 1951)                             | the carrier link                      |
| container | several documents in one "HLB1" file, see `container.mjs`               | forwarding partners                   |

Everything here is synchronous and works on whole files in memory; bundles are at most a few
megabytes. Payloads go in as text (written as UTF-8) or bytes and come out as Buffers.

## Public API

Callers import from `src/bundles/index.mjs` and from nowhere else. What that file exports is the
public API; the other files are free to be rearranged as long as it stays as it is.

| file             | what it is for                                                              |
|------------------|-----------------------------------------------------------------------------|
| `checksums.mjs`  | CRC-32 and Adler-32 of payloads, receipt lines                              |
| `records.mjs`    | packing, unpacking, splitting and salvaging records                         |
| `dictionary.mjs` | preset dictionaries for records                                             |
| `gzipfile.mjs`   | writing and reading gzip files, listing their members                       |
| `manifest.mjs`   | text manifests as gzip files                                                |
| `frames.mjs`     | frames of the carrier link                                                  |
| `container.mjs`  | building, listing, reading and verifying containers                         |
| `sniff.mjs`      | telling the shapes apart, opening a gzip file or record without knowing which |
| `audit.mjs`      | the intake report                                                           |
| `options.mjs`    | internal: packing and unpacking options                                     |
| `gzipheader.mjs` | internal: gzip member headers                                               |
| `bytes.mjs`      | internal: byte helpers                                                      |

## Conventions

* Mistakes in the arguments this subsystem defines (options, entry lists, names) are a
  `ValidationError` (`src/util/errors.mjs`) with a `code`; each function documents its codes.
* Payloads are handed to the platform's compression library as they are, and its errors are passed
  on unchanged. Callers rely on their `code`: `Z_DATA_ERROR` for a damaged stream, `Z_BUF_ERROR`
  for one that ends too early, `Z_NEED_DICT` for a missing or wrong dictionary,
  `ERR_BUFFER_TOO_LARGE` when a `limit` is exceeded, `ERR_INVALID_ARG_TYPE` for a payload of a
  type the library does not take. The intake report and the container verification print them.
* Partners compress with whatever they have. Anything that is valid by the three RFCs has to be
  readable, whichever compressor wrote it.
* What this subsystem writes has to be readable by any decoder of the three RFCs. The header and
  trailer bytes of what it writes are compared byte by byte by some partners.
* A document goes into a container deflated only when that makes it smaller; level 0 and the
  strategies say what the compressor may do (see `options.mjs`), and partners with simple decoders
  count on them.
