# depotfs

Where the depot keeps its files and how their paths are written: the export drop folders of the
carriers, the scan archive, the label spool, and the shares through which the Windows workstations
reach all of them.

Nothing in this subsystem opens, reads or writes a file. It works on paths as text, and it gives
the same answer wherever it runs: no function looks at the current directory of the process or at
its environment. Where a path has to be followed from somewhere, the caller says from where.

    import { dropFile, hostPath, locate, startOf } from './index.mjs';

    dropFile('/exports', 'DHL', '2024-03-07', 'out/manifest.csv');   // '/exports/dhl/2024/03/07/manifest.csv'
    locate('S:\\scans', ['2024', '..\\2025', 'a.tif'], 'windows');   // 'S:\\scans\\2025\\a.tif'
    startOf('//nas01/scans/2024');                                   // { kind: 'share', root: '//nas01/scans/', server: 'nas01', share: 'scans' }
    hostPath('\\\\NAS01\\scans\\2024\\a.tif', [{ share: '\\\\nas01\\scans', mount: '/mnt/scans' }]);   // '/mnt/scans/2024/a.tif'

## Two styles

A path is written either the POSIX way (job host, archive, spool) or the Windows way (packing
stations, front office). Functions that serve both take the style as an argument, `'posix'` or
`'windows'`; anything else is a `ValidationError` with the code `BAD_STYLE`. Functions that belong
to one side (drop folders, archive and spool on the POSIX side, shares on the Windows side) do not
take a style.

Windows paths come in every spelling: `S:\scans`, `S:/scans`, `S:scans` (relative to the current
directory of drive S), `\scans` (on the current drive), `\\nas01\scans\2024` (a share),
`\\?\C:\deep\tree` and `\\.\pipe\labels` (device paths). The functions treat them exactly as the
path functions of the platform do, including the cases where those are surprising; the tables that
hold these paths were filled by tools that use the same functions, and a path that is tidied
differently here would no longer be found there.

A path is *fully qualified* when it is rooted and, on Windows, names its drive or share. Functions
that follow or compare paths ask for fully qualified ones and refuse others (`BAD_BASE`).

## Public API

Callers import from `src/depotfs/index.mjs` and from nowhere else.

| file              | what it is for                                                                  |
|-------------------|---------------------------------------------------------------------------------|
| `style.mjs`       | the two styles, their separators, fully qualified paths                         |
| `tidy.mjs`        | the normal spelling of a path, joining, the long form for Windows               |
| `names.mjs`       | folder, file name, extension; paths with a changed name or extension            |
| `locate.mjs`      | following a path from a base, relative paths, staying inside a folder           |
| `dropfolders.mjs` | the export drop folders of the carriers                                         |
| `archive.mjs`     | locations in the scan archive                                                   |
| `spool.mjs`       | label jobs in the spool, search paths of the print tools                        |
| `shares.mjs`      | what a Windows path starts from, share paths, mapped drives                     |
| `convert.mjs`     | between share paths and the mount points of the job host                        |
| `links.mjs`       | `file:` links of paths and back                                                 |
| `patterns.mjs`    | shell-style patterns: selecting and routing files                               |
| `listing.mjs`     | lists of paths: grouped, counted, ordered, without repeats                      |

## Conventions

* What this subsystem itself refuses is a `ValidationError` (`src/util/errors.mjs`) with a `code`;
  each function documents its codes. Messages are for people and may change.
* An argument of the wrong type that reaches the platform's path functions is reported by them
  (a `TypeError` with the code `ERR_INVALID_ARG_TYPE`), and file links that the platform rejects
  are reported with the platform's error. Callers rely on telling these apart by name and code.
* Lists are never changed in place; records that are returned are plain objects.
