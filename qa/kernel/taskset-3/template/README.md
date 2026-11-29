# harborline

Back office of a regional freight depot. Node ESM, no dependencies.

Each directory under `src/` is one subsystem with its own tests in `test/`. Subsystems do not import each
other; the only shared code is `src/util/`.

    npm test
