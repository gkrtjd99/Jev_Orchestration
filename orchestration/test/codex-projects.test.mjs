import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { trustedCodexProject } from '../src/codex-projects.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-projects-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const home = path.join(root, 'codex');
  const project = path.join(root, 'project');
  const nested = path.join(project, 'nested');
  const cwd = path.join(nested, 'work');
  await fs.mkdir(home);
  await fs.mkdir(cwd, { recursive: true });
  const config = text => fs.writeFile(path.join(home, 'config.toml'), text);
  const entry = (dir, level) => `[projects.${JSON.stringify(dir)}]\ntrust_level = ${JSON.stringify(level)}\n`;
  return { root, home, project, nested, cwd, config, entry };
}

test('selects nearest physical trusted project and reads updates dynamically', async t => {
  const f = await fixture(t);
  const link = path.join(f.root, 'alias');
  await fs.symlink(f.project, link);
  await f.config(`model = 'unrelated'\n${f.entry(link, 'trusted')}`);
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home }), await fs.realpath(f.project));
  await f.config(`${f.entry(link, 'trusted')}\n${f.entry(f.nested, 'trusted')}`);
  assert.equal(await trustedCodexProject(path.join(link, 'nested', 'work'), { codexHome: f.home }), await fs.realpath(f.nested));
  await f.config(`${f.entry(link, 'trusted')}\n${f.entry(f.nested, 'untrusted')}`);
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home }), null);
  await f.config(f.entry(f.nested, 'trusted'));
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home }), await fs.realpath(f.nested));
});

test('untrusted or unspecified trust shadows aliases and trusted ancestors', async t => {
  const f = await fixture(t);
  const link = path.join(f.root, 'alias');
  await fs.symlink(f.nested, link);
  await f.config(`${f.entry(f.project, 'trusted')}\n${f.entry(f.nested, 'trusted')}\n${f.entry(link, 'untrusted')}`);
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home }), null);
  await f.config(`${f.entry(f.project, 'trusted')}\n[projects.${JSON.stringify(f.nested)}]\nother = 'trusted'\n`);
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home }), null);
});

test('fails closed for missing, malformed, oversized and unavailable inputs', async t => {
  const f = await fixture(t);
  const opts = { codexHome: f.home };
  assert.equal(await trustedCodexProject(f.cwd, opts), null);
  await f.config(`${f.entry(f.project, 'trusted')}\nbroken = [\n`);
  assert.equal(await trustedCodexProject(f.cwd, opts), null);
  await f.config(`${f.entry(f.project, 'trusted')}\n#${'x'.repeat(1048576)}`);
  assert.equal(await trustedCodexProject(f.cwd, opts), null);
  await f.config(f.entry(f.project, 'trusted'));
  assert.equal(await trustedCodexProject(f.cwd, { ...opts, pythonPath: '/not/a/python' }), null);
  assert.equal(await trustedCodexProject(path.join(f.root, 'missing'), opts), null);
  assert.equal(await trustedCodexProject('relative', opts), null);
  assert.equal(await trustedCodexProject(f.root, opts), null);
});

test('uses TOML parsing for quoted paths and does not treat siblings as descendants', async t => {
  const f = await fixture(t);
  const quoted = path.join(f.root, 'project "quoted"');
  await fs.mkdir(quoted);
  await f.config(`unrelated = "secret"\n${f.entry(quoted, 'trusted')}`);
  assert.equal(await trustedCodexProject(quoted, { codexHome: f.home }), await fs.realpath(quoted));
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home }), null);
});

test('refuses a writable or redirected Codex trust file on Unix', { skip: process.platform === 'win32' }, async t => {
  const f = await fixture(t);
  const config = path.join(f.home, 'config.toml');
  const moved = path.join(f.home, 'redirected.toml');
  await f.config(f.entry(f.project, 'trusted'));
  await fs.chmod(config, 0o622);
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home }), null);
  await fs.chmod(config, 0o600);
  await fs.rename(config, moved);
  await fs.symlink(moved, config);
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home }), null);
});

test('fails closed when the parser exceeds its deadline', async t => {
  const f = await fixture(t);
  const parser = path.join(f.root, 'stalled-parser');
  await fs.writeFile(parser, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`, { mode: 0o700 });
  await f.config(f.entry(f.project, 'trusted'));
  assert.equal(await trustedCodexProject(f.cwd, { codexHome: f.home, pythonPath: parser, timeoutMs: 50 }), null);
});
