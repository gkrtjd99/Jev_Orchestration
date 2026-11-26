#!/usr/bin/env node
// Puts the hooks of a DISPOSABLE install into one arm's project copy as project-level hooks.
//   node project-hooks.mjs --work <dir> --home <disposable home below work> --project <project copy below work>
// This is the tool of the first experiment, unchanged: it names no folder of its own (everything comes from the
// command line), so it is run from here as it is. See ../routing-exp/project-hooks.mjs for what it checks.
import '../routing-exp/project-hooks.mjs';
