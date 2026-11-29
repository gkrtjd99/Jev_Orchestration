// Stand-ins the tests of this folder share. Not a test file and not used by any tool.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAPABILITY_CHECKS, REQUIRED_SELFTEST } from './outer-sandbox.mjs';

/**
 * A copy of `cells` in the shape WITHOUT the outer sandbox (lib.mjs cliProblem): each CLI in its own sandbox. That
 * shape is still accepted, and the 'enforced-read-restriction' basis of the audit exists only in it.
 */
export function ownSandboxCells(cells) {
  const c = structuredClone(cells);
  delete c.cli.outer; delete c.cli.claude.network; delete c.cli.codex.network; delete c.cli.codex.homeKeeps; delete c.cli.claude.homeWrites;
  c.cli.claude.bash = 'sandbox'; c.cli.claude.denyReadKeeps = ['shell-snapshots', 'session-env'];
  c.cli.codex.sandbox = 'workspace-write'; c.cli.codex.extraConfig = [];
  return c;
}

/** Where a test says the profile of a launch is: buildLaunch only needs the name. */
export const PROFILE = '/records/attempt/outer-sandbox.sb';

/**
 * `outerTest` for runCell: a wrapper that drops `-f <profile>` and starts the rest, a self-test that reports
 * every required category as passed and a capability check that reports every check as passed. A run started with it is marked (`testDouble`) and never gets the
 * outer-sandbox basis: the tests of the real sandbox are in outer-sandbox.test.mjs and sandbox-selftest.mjs.
 */
export function standInSandbox(dir) {
  mkdirSync(dir, { recursive: true });
  const wrapper = join(dir, 'stand-in-sandbox');
  writeFileSync(wrapper, '#!/bin/sh\n[ "$1" = "-f" ] || exit 64\nshift 2\nexec "$@"\n');
  chmodSync(wrapper, 0o755);
  const selfTest = async ({ profileSha256, checks }) => ({ passed: true, profileSha256, missing: [], error: null,
    checks: [...checks.map(({ name, category, expect }) => ({ name, category, expect, ok: true, got: 'stand-in' })), ...REQUIRED_SELFTEST.filter((category) => !checks.some((check) => check.category === category)).map((category) => ({ name: category, category, expect: 'refused', ok: true, got: 'stand-in' }))] });
  const capability = async () => ({ passed: true, checks: CAPABILITY_CHECKS.map(({ name, required }) => ({ name, required, ok: true, got: 'stand-in' })) });
  return { wrapper, selfTest, capability };
}
