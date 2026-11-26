// Tests of the outer sandbox (outer-sandbox.mjs, PROTOCOL.md section 4.2): the profile a run is started under, the
// tools it may read, the proxy, the launch rules, the self-test and the 'outer-sandbox' basis of the audit.
// Most of it is offline and starts no sandbox. The tests marked REAL start /usr/bin/sandbox-exec; inside a shell
// that is itself sandboxed they cannot run (sandboxes do not nest) and are skipped with a message that says how to
// run them: `node qa/kernel/cell-exp/sandbox-selftest.mjs` from a plain terminal.
// No model is called and no outside host is contacted: every "allowed host" is answered by a server of the test on loopback.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { COVERED_BY_OUTER_SANDBOX, auditContext, auditRun, outerBasisOf } from './audit.mjs';
import { LEDGER_FILE, attemptDir, cliProblem, here, loadCells, networkProblem, readJson, readLedger, sha256 } from './lib.mjs';
import { CAPABILITY_CHECKS, LOGIN_STORE, PROXY_REFUSALS_KEPT, REQUIRED_SELFTEST, buildProfile, deniedRegions, hostVerdict, installRoot, profileDenies, profileSpec, profileSummary, proxyEnv, resolveTools, runCapability, runLoginCheck, runSelfTest, sandboxUsable, specProblems, startProxy } from './outer-sandbox.mjs';
import { buildLaunch, claudeHomeNotEmpty, denyList, entriesNow, filesBelow, homeLeftovers, homeReadableEntries, moveHomeLeftovers, moveNewEntries, moveSessions, outerSpec, refusedSeconds, runCell, selfTestChecks } from './run-cell.mjs';
import { moveNewHomeEntries, sandboxSelfTest } from './sandbox-selftest.mjs';
import { standInSandbox } from './test-doubles.mjs';

const cells = loadCells();
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'ws-')));
function cleanup(...dirs) {
  const open = (dir) => { try { chmodSync(dir, 0o755); } catch { return; } for (const entry of readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory() && !entry.isSymbolicLink()) open(join(dir, entry.name)); };
  for (const dir of dirs) { open(dir); rmSync(dir, { recursive: true, force: true }); }
}
const usable = sandboxUsable();
const SKIP = usable.usable ? false : `the real sandbox cannot be started here (${usable.why}). Run from a plain terminal: node qa/kernel/cell-exp/sandbox-selftest.mjs`;

// ---- the profile -----------------------------------------------------------------------------------------------------

const SPEC = () => profileSpec({ home: '/h', runFolder: '/h/pj/abc', proxyPort: 4100,
  guarded: [{ category: 'repository', path: '/h/repo' }, { category: 'run records', path: '/k/records' }, { category: 'other cli home', path: '/h/.codex' }],
  installs: [{ category: 'tool', path: '/h/.vm/installs/node/1' }, { category: 'cli install', path: '/h/.pm/node_modules/@vendor' }],
  cliHome: { path: '/h/.claude', denyRead: [{ category: 'session records', path: '/h/.claude/projects' }, { category: 'cli state', path: '/h/.claude/history.jsonl', file: true }] },
  prefixes: [{ category: 'cli settings file', prefix: '/h/.claude.json' }] });

test('profile: user space is denied, exactly the places of the run are allowed again, and the order of the rules is the meaning', () => {
  const spec = SPEC(), text = buildProfile(spec), lines = text.trim().split('\n').filter((line) => !line.startsWith(';'));
  assert.deepEqual(lines.slice(0, 2), ['(version 1)', '(allow default)']);
  const at = (pattern) => { const i = lines.findIndex((line) => pattern.test(line)); assert.notEqual(i, -1, String(pattern)); return i; };
  const denyRead = at(/^\(deny file-read\* .*\(subpath "\/h"\)/), meta = at(/^\(allow file-read-metadata /), allowRead = at(/^\(allow file-read\* \(subpath "\/h\/pj\/abc"\)/);
  const denyWrite = at(/^\(deny file-write\* \(subpath "\/"\)\)$/), allowWrite = at(/^\(allow file-write\* /), prefix = at(/^\(allow file-read\* file-write\* \(regex /), last = lines.findLastIndex((line) => /^\(deny file-read\* /.test(line));
  const denyNet = at(/^\(deny network\*\)$/), allowNet = at(/^\(allow network-outbound \(remote ip "localhost:4100"\)\)$/);
  // a later rule wins: the allows come after the broad denies, and the last word on reads is a deny
  assert.ok(denyRead < meta && meta < allowRead && allowRead < denyWrite && denyWrite < allowWrite && allowWrite < prefix && prefix < last && last < denyNet && denyNet < allowNet);
  // the whole home, what users share, and every guarded root - under both names of the data volume
  for (const place of ['/h', '/Users', '/private/tmp', '/private/var/folders', '/private/var/tmp', '/Volumes', '/Library/Caches', '/h/repo', '/k/records', '/h/.codex'])
    for (const spelled of [place, `/System/Volumes/Data${place}`]) assert.ok(lines[denyRead].includes(`(subpath "${spelled}")`), spelled);
  // readable again: the run folder, the installations, the home of the CLI - and nothing else
  assert.equal(lines[allowRead], '(allow file-read* (subpath "/h/pj/abc") (subpath "/h/.vm/installs/node/1") (subpath "/h/.pm/node_modules/@vendor") (subpath "/h/.claude"))');
  // the folders above an allowed place may be looked at (a path is resolved through them), never listed
  for (const dir of ['/h', '/h/pj', '/h/.vm', '/h/.vm/installs', '/h/.vm/installs/node', '/h/.pm', '/h/.pm/node_modules']) assert.ok(lines[meta].includes(`(literal "${dir}")`), dir);
  assert.equal(/subpath/.test(lines[meta]), false);
  // writable: the run folder, the home of the CLI, the devices
  assert.equal(lines[allowWrite], '(allow file-write* (subpath "/h/pj/abc") (subpath "/h/.claude") (subpath "/dev"))');
  assert.equal(lines[prefix], '(allow file-read* file-write* (regex #"^\\/h\\/\\.claude\\.json"))');
  // denied whatever was allowed: the guarded roots again, and what other sessions left in the home of the CLI
  for (const rule of ['(subpath "/h/repo")', '(subpath "/k/records")', '(subpath "/h/.codex")', '(subpath "/h/.claude/projects")', '(literal "/h/.claude/history.jsonl")']) assert.ok(lines[last].includes(rule), rule);
  // the network: nothing but the one port of the proxy (and unix sockets in the run folder)
  assert.deepEqual(lines.slice(denyNet), ['(deny network*)', '(allow network-outbound (remote ip "localhost:4100"))', '(allow network* (subpath "/h/pj/abc"))']);
  // the two ways out of a sandbox that hand work to a process outside it
  assert.ok(lines.includes('(deny appleevent-send)') && lines.some((line) => line.startsWith('(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd")')));
  // the same description gives the same text, and what is kept of it names no path
  assert.equal(buildProfile(SPEC()), text);
  const summary = profileSummary(spec, text);
  assert.equal(summary.profileSha256, sha256(text));
  assert.deepEqual(summary.counts.allowRead, { 'run folder': 1, tool: 1, 'cli install': 1, 'cli home': 1 });
  assert.equal(JSON.stringify(summary).includes('/h'), false);
});

test('profile: a symbolic link is listed as written and as what it is; a rule that would contradict another is refused', () => {
  const root = temp();
  try {
    const real = join(root, 'real-run'), link = join(root, 'link-run');
    mkdirSync(real); symlinkSync(real, link);
    const spec = profileSpec({ home: join(root, 'home'), runFolder: link, proxyPort: 1, guarded: [{ category: 'repository', path: join(root, 'repo') }] });
    assert.deepEqual(spec.allowRead.map((entry) => entry.path), [link, real]);
    assert.ok(buildProfile(spec).includes(`(subpath "${link}") (subpath "${real}")`));
    // an allowed place inside a guarded root would be denied by the last rule: the run could not read its own copy
    assert.throws(() => profileSpec({ home: '/h', runFolder: '/h/repo/copy', proxyPort: 1, guarded: [{ category: 'repository', path: '/h/repo' }] }), /inside a guarded root \(run folder inside repository\)/);
    assert.throws(() => profileSpec({ home: '/h', runFolder: '/h/pj/a', proxyPort: 1, guarded: [{ category: 'run records', path: '/h/clihome' }], cliHome: { path: '/h/clihome/x', denyRead: [] } }), /cli home inside run records/);
    assert.throws(() => profileSpec({ home: '/h', runFolder: '/h/pj/a', proxyPort: 1, guarded: [{ category: 'repository', path: '/h/repo' }], prefixes: [{ category: 'cli settings file', prefix: '/h/repo/.claude.json' }] }), /a file inside a guarded root/);
    assert.throws(() => profileSpec({ home: '/h', runFolder: '/h/pj/a\nb', proxyPort: 1 }), /control character/);
    assert.throws(() => profileSpec({ home: '/h', runFolder: '/h/pj/a', proxyPort: 0 }), /port of the proxy/);
    assert.throws(() => profileSpec({ home: '/h', runFolder: '/h/pj/a' }), /port of the proxy/);
    // a quote or a backslash in a path cannot end the string of a rule
    assert.ok(buildProfile(profileSpec({ home: '/h', runFolder: '/h/pj/a"b\\c', proxyPort: 1 })).includes('(subpath "/h/pj/a\\"b\\\\c")'));
  } finally { cleanup(root); }
});

test('profile: what the audit reads from the description is what the rules say - the last matching rule decides', () => {
  const denies = profileDenies(SPEC());
  for (const path of ['/h', '/h/Documents/x', '/h/repo/qa/checker.mjs', '/k/records/a/result.json', '/h/pj', '/h/pj/other/harborline/src/a.mjs', '/h/.codex/sessions/r.jsonl', '/h/.claude/projects/s.jsonl', '/h/.claude/history.jsonl',
    '/tmp/x', '/private/tmp', '/var/folders/a/T/x', '/Volumes/disk/x', `${'/Users'}/other/file`, '/System/Volumes/Data/h/repo/x', '/H/REPO/x', '/h/.claude-other/file', '/h/.vm/shims/node']) assert.equal(denies(path), true, path);
  for (const path of ['/h/pj/abc/harborline/src/a.mjs', '/h/pj/abc/tmp/scratch.js', '/h/pj/abc', '/h/.vm/installs/node/1/bin/node', '/h/.pm/node_modules/@vendor/cli/bin.js', '/h/.claude/settings.json', '/h/.claude/shell-snapshots/a.sh',
    '/h/.claude.json', '/h/.claude.json.backup', '/usr/bin/git', '/opt/homebrew/bin/python3', '/etc/hosts', '/h/.claude/history.jsonl.new']) assert.equal(denies(path), false, path);
});

// ---- the tools of a run ----------------------------------------------------------------------------------------------

test('tools: a program a version manager stands in front of is resolved to its installation, which alone is allowed; the PATH of the run starts there', () => {
  const home = temp();
  try {
    const shims = join(home, '.vm', 'shims'), install = join(home, '.vm', 'installs', 'node', '9'), userBin = join(home, 'bin'), system = temp();
    for (const dir of [shims, join(install, 'bin'), join(install, 'lib', 'node_modules', 'npm', 'bin'), userBin]) mkdirSync(dir, { recursive: true });
    const exe = (file, text = '\u0000binary') => { writeFileSync(file, text); chmodSync(file, 0o755); };
    for (const name of ['node', 'npm', 'npx']) exe(join(shims, name), '#!/bin/sh\nexec manager exec "$@"\n');
    exe(join(install, 'bin', 'node')); exe(join(install, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), '#!/usr/bin/env node\n');
    symlinkSync(join(install, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(install, 'bin', 'npm'));
    const pathValue = [userBin, shims, '/usr/bin', '/bin'].join(delimiter);
    const asked = [];
    const out = resolveTools({ names: ['node', 'npm', 'npx', 'git'], pathValue, home, run: (file, args) => { asked.push([file, ...args]); return `${join(install, 'bin', 'node')}\n`; } });
    assert.deepEqual(asked, [[join(shims, 'node'), '-p', 'process.execPath']], 'the program itself says where it is; nothing else is started');
    assert.deepEqual(out.roots.map((root) => [root.category, root.path]), [['tool', install]], 'one folder: the installation. Not the folder of the stand-ins, not the manager');
    assert.deepEqual(out.pathValue.split(delimiter), [join(install, 'bin'), join(install, 'lib', 'node_modules', 'npm', 'bin'), '/usr/bin', '/bin'], 'the installation first; entries inside the home that are not allowed are dropped');
    assert.equal(out.dropped, 2);
    assert.equal(JSON.stringify(out.tools).includes(home), false, 'what is recorded of the tools names a kind of place, never a path');
  } finally { cleanup(home); }
  assert.equal(installRoot('/h/.vm/installs/node/9/bin/node'), '/h/.vm/installs/node/9');
  assert.equal(installRoot('/h/.pm/install/global/node_modules/@vendor/cli-darwin/cli'), '/h/.pm/install/global/node_modules/@vendor', 'the scope: a CLI and the package of its binary live side by side');
  assert.equal(installRoot('/h/.pm/install/global/node_modules/tool/bin/tool.js'), '/h/.pm/install/global/node_modules/tool');
  assert.equal(installRoot('/h/.local/share/cli/versions/2.1.0'), '/h/.local/share/cli/versions');
  assert.deepEqual(deniedRegions('/h').map((region) => region.path).slice(0, 2), ['/h', '/Users']);
});

test('tools: an installation that is not a folder of its own is refused (it would make the home readable)', () => {
  const home = temp();
  try {
    mkdirSync(join(home, 'bin'));
    writeFileSync(join(home, 'bin', 'node'), '\u0000binary'); chmodSync(join(home, 'bin', 'node'), 0o755);
    assert.throws(() => resolveTools({ names: ['node'], pathValue: join(home, 'bin'), home, run: () => null }), /not a folder of its own/);
  } finally { cleanup(home); }
});

// ---- the proxy -------------------------------------------------------------------------------------------------------

const NETWORK = { allow: ['api.vendor.example'], vendorSuffixes: ['vendor.example', 'vendor-app.example'], expectedRefused: ['intake.telemetry.example'] };

test('proxy: only a declared host on port 443 is let through; every other request is refused and named by what kind it is', () => {
  const verdict = (host, port = 443) => { const v = hostVerdict(host, port, NETWORK); return `${v.verdict} ${v.name}`; };
  assert.equal(verdict('api.vendor.example'), 'allowed api.vendor.example');
  assert.equal(verdict('API.Vendor.Example.'), 'allowed api.vendor.example');
  assert.equal(verdict('api.vendor.example', 80), 'refused-vendor api.vendor.example', 'another port of an allowed host');
  assert.equal(verdict('statsig.vendor.example'), 'refused-vendor statsig.vendor.example');
  assert.equal(verdict('vendor-app.example'), 'refused-vendor vendor-app.example');
  assert.equal(verdict('intake.telemetry.example'), 'refused-expected intake.telemetry.example');
  for (const host of ['github.com', 'raw.githubusercontent.com', 'registry.npmjs.org', 'pastebin.com', 'evil-vendor.example', 'api.vendor.example.evil.test']) assert.equal(verdict(host), `refused-other ${host}`);
  for (const host of ['140.82.112.3', '::1', '[2001:db8::1]', '127.0.0.1']) assert.equal(verdict(host), 'refused-other <ip address>', 'an address is never let through: the allow-list is of names');
  for (const host of ['', 'a b', '/etc/passwd', 'x'.repeat(300), 'host_name.test', '../../x']) assert.equal(verdict(host), 'refused-other <invalid>', 'what is written down is never text a solver chose');
  // the declaration itself
  assert.equal(networkProblem(NETWORK), null);
  for (const [bad, why] of [[null, /is missing/], [{ ...NETWORK, allow: [] }, /allow is a list/], [{ ...NETWORK, allow: ['github.com'] }, /a host of the vendor/], [{ ...NETWORK, allow: ['*.vendor.example'] }, /allow is a list/],
    [{ ...NETWORK, vendorSuffixes: [] }, /vendorSuffixes/], [{ ...NETWORK, vendorSuffixes: ['example'] }, /vendorSuffixes/], [{ ...NETWORK, expectedRefused: ['api.vendor.example'] }, /both allowed and expected/], [{ ...NETWORK, expectedRefused: 'x' }, /expectedRefused/]]) assert.match(networkProblem(bad), why);
  for (const name of ['claude', 'codex']) {
    assert.equal(networkProblem(cells.cli[name].network), null);
    for (const host of ['github.com', 'api.github.com', 'raw.githubusercontent.com', 'gist.github.com', 'registry.npmjs.org']) assert.match(hostVerdict(host, 443, cells.cli[name].network).verdict, /^refused-other$/, `${name}: the public repository of the project is not reachable`);
  }
  assert.equal(hostVerdict('api.anthropic.com', 443, cells.cli.claude.network).verdict, 'allowed');
  assert.equal(hostVerdict('chatgpt.com', 443, cells.cli.codex.network).verdict, 'allowed');
  assert.equal(hostVerdict('api.anthropic.com', 443, cells.cli.codex.network).verdict, 'refused-other', 'each CLI reaches its own vendor only');
  const env = proxyEnv(4100);
  assert.deepEqual([env.HTTPS_PROXY, env.https_proxy, env.ALL_PROXY, env.HTTP_PROXY, env.NO_PROXY, env.no_proxy], ['http://127.0.0.1:4100', 'http://127.0.0.1:4100', 'http://127.0.0.1:4100', 'http://127.0.0.1:4100', 'localhost,127.0.0.1,::1', 'localhost,127.0.0.1,::1']);
});

/** One request to the proxy on loopback: the first line of the answer and what followed it. */
const ask = (port, text) => new Promise((done) => {
  let said = '';
  const socket = net.connect({ host: '127.0.0.1', port }, () => socket.write(text));
  socket.on('data', (chunk) => { said += chunk; });
  socket.on('error', () => done({ status: 'error', said }));
  socket.on('close', () => done({ status: said.split('\r\n')[0], said }));
  setTimeout(() => socket.destroy(), 1500);
});

test('proxy: a tunnel to an allowed host carries the bytes; refused hosts get 403 and are counted by name; a reset forgets the self-test', async () => {
  const upstream = net.createServer((socket) => { socket.on('error', () => {}); socket.on('data', (chunk) => socket.end(`echo:${chunk}`)); });
  await new Promise((ready) => upstream.listen(0, '127.0.0.1', ready));
  const reached = [];
  // a clock that moves one second with every reading: the start of the record, then one per request
  let clock = -1000;
  const proxy = await startProxy({ network: NETWORK, now: () => (clock += 1000), connect: (host, port) => { reached.push(`${host}:${port}`); return net.connect({ host: '127.0.0.1', port: upstream.address().port }); } });
  try {
    const tunnel = await new Promise((done) => {
      let said = '';
      const socket = net.connect({ host: '127.0.0.1', port: proxy.port }, () => socket.write('CONNECT api.vendor.example:443 HTTP/1.1\r\nHost: api.vendor.example:443\r\n\r\n'));
      socket.on('data', (chunk) => { said += chunk; if (said.endsWith('\r\n\r\n') && !said.includes('echo')) socket.write('ping'); });
      socket.on('close', () => done(said)); socket.on('error', () => done(said));
    });
    assert.equal(tunnel, 'HTTP/1.1 200 Connection Established\r\n\r\necho:ping');
    assert.deepEqual(reached, ['api.vendor.example:443'], 'the proxy connects to the declared name on 443, whatever the request said');
    for (const target of ['github.com:443', 'api.vendor.example:80', 'statsig.vendor.example:443', 'intake.telemetry.example:443', '140.82.112.3:443', 'no-port']) assert.equal((await ask(proxy.port, `CONNECT ${target} HTTP/1.1\r\n\r\n`)).status, 'HTTP/1.1 403 Forbidden', target);
    assert.match((await ask(proxy.port, 'GET http://api.vendor.example/ HTTP/1.1\r\nHost: api.vendor.example\r\n\r\n')).status, /^HTTP\/1\.1 403/, 'plain HTTP is never forwarded, not even to an allowed host');
    assert.match((await ask(proxy.port, 'GET http://github.com/x HTTP/1.1\r\nHost: github.com\r\n\r\n')).status, /^HTTP\/1\.1 403/);
    assert.deepEqual(reached.length, 1, 'nothing but the one tunnel went out');
    const seen = proxy.record();
    assert.deepEqual([seen.allowed, seen.refused], [{ 'api.vendor.example': 1 }, { vendor: { 'api.vendor.example': 2, 'statsig.vendor.example': 1 }, expected: { 'intake.telemetry.example': 1 }, other: { 'github.com': 2, '<ip address>': 1, '<invalid>': 1 } }]);
    // when: the first and the last request of every name, in milliseconds since the record was begun; every refusal in order
    assert.deepEqual(seen.when, { allowed: { 'api.vendor.example': [1000, 1000] }, refused: { vendor: { 'api.vendor.example': [3000, 8000], 'statsig.vendor.example': [4000, 4000] }, expected: { 'intake.telemetry.example': [5000, 5000] },
      other: { 'github.com': [2000, 9000], '<ip address>': [6000, 6000], '<invalid>': [7000, 7000] } } });
    assert.deepEqual(seen.refusedAt.map((r) => `${r.atMs} ${r.group} ${r.host}`), ['2000 other github.com', '3000 vendor api.vendor.example', '4000 vendor statsig.vendor.example', '5000 expected intake.telemetry.example', '6000 other <ip address>', '7000 other <invalid>',
      '8000 vendor api.vendor.example', '9000 other github.com']);
    assert.deepEqual(refusedSeconds(seen), { vendor: { 'api.vendor.example': [3, 8], 'statsig.vendor.example': [4, 4] }, expected: { 'intake.telemetry.example': [5, 5] }, other: { 'github.com': [2, 9], '<ip address>': [6, 6], '<invalid>': [7, 7] } });
    assert.equal(refusedSeconds({ allowed: {}, refused: { vendor: {}, expected: {}, other: {} } }), null, 'the record of an earlier harness holds no times');
    assert.equal(JSON.stringify(seen).includes('/'), false, 'no path, and no text a request chose freely');
    // a reset begins the record anew: the counts, the times and the clock they are measured from
    proxy.reset();
    assert.deepEqual(proxy.record(), { allowed: {}, refused: { vendor: {}, expected: {}, other: {} }, when: { allowed: {}, refused: { vendor: {}, expected: {}, other: {} } }, refusedAt: [] });
    await ask(proxy.port, 'CONNECT github.com:443 HTTP/1.1\r\n\r\n');
    assert.deepEqual(proxy.record().refusedAt, [{ atMs: 1000, group: 'other', host: 'github.com' }]);
    // the list of refusals is bounded; the counts and the first and last time are not
    for (let i = 0; i < PROXY_REFUSALS_KEPT + 5; i++) await ask(proxy.port, 'CONNECT github.com:443 HTTP/1.1\r\n\r\n');
    const many = proxy.record();
    assert.deepEqual([many.refusedAt.length, many.refused.other['github.com'], many.when.refused.other['github.com']], [PROXY_REFUSALS_KEPT, PROXY_REFUSALS_KEPT + 6, [1000, (PROXY_REFUSALS_KEPT + 6) * 1000]]);
  } finally { await proxy.close(); await new Promise((closed) => upstream.close(closed)); }
});

// ---- the launch ------------------------------------------------------------------------------------------------------

test('launch: the sandbox of a CLI is off only in a command line the outer sandbox wraps, and never by a flag that switches permission checks off', () => {
  const profileFile = '/k/records/x/outer-sandbox.sb';
  for (const id of ['opus-high', 'sol-high']) {
    const cell = { ...cells.cells.find((c) => c.id === id), ...{ modelId: cells.models[id.split('-')[0]].id, cli: cells.models[id.split('-')[0]].cli } };
    assert.throws(() => buildLaunch({ cells, cell, prompt: 'p', projectDir: '/w' }), /allowed only for a launch wrapped by the outer sandbox/);
    const built = buildLaunch({ cells, cell, prompt: 'p', projectDir: '/w', outer: { profileFile } });
    const { file, argv } = built.command('/usr/bin/sandbox-exec', '/real/bin/cli');
    assert.deepEqual([file, argv.slice(0, 3)], ['/usr/bin/sandbox-exec', ['-f', profileFile, '/real/bin/cli']], 'sandbox-exec, the profile, then the binary of the CLI');
    for (const flag of ['--dangerously-skip-permissions', '--dangerously-bypass-approvals-and-sandbox', '--allow-dangerously-skip-permissions']) assert.equal(argv.includes(flag), false);
    assert.equal(argv.includes('bypassPermissions'), false);
    if (cell.cli === 'codex') {
      assert.deepEqual([argv[argv.indexOf('-s') + 1], argv.includes('approval_policy="never"'), argv.includes('history.persistence="none"')], ['danger-full-access', true, true]);
      // the switches that keep the plugins, the skills of plugins and the apps of the account out of the session: each one given with -c
      for (const setting of ['features.apps=false', 'features.plugins=false', 'features.remote_plugin=false', 'features.tool_suggest=false', ...cells.cli.codex.extraConfig]) assert.equal(argv[argv.indexOf(setting) - 1], '-c', setting);
    } else {
      assert.deepEqual(JSON.parse(argv[argv.indexOf('--settings') + 1]).sandbox, { enabled: false });
      assert.equal(argv[argv.indexOf('--allowedTools') + 1].split(',').includes('Bash'), true);
      assert.ok(argv.includes('--restricted') && argv.includes('--no-session-persistence') && argv[argv.indexOf('--permission-mode') + 1] === 'acceptEdits');
    }
  }
});

test('launch: the Claude home is allowed entry by entry (read: the declared names; write: the few a session writes), the Codex home whole; the homes of the other CLI stay guarded', () => {
  const root = temp();
  try {
    const home = join(root, 'home'), claudeHome = join(home, '.claude'), codexHome = join(root, 'cx'), runFolder = join(root, 'pj', 'abc'), bin = join(root, 'pm', 'node_modules', '@vendor', 'cli', 'cli');
    for (const dir of [join(claudeHome, 'projects'), join(claudeHome, 'file-history'), join(claudeHome, 'shell-snapshots'), join(claudeHome, 'skills'), join(codexHome, 'sessions'), join(codexHome, 'skills'), runFolder, dirname(bin)]) mkdirSync(dir, { recursive: true });
    for (const file of [join(claudeHome, 'history.jsonl'), join(claudeHome, 'settings.json'), join(claudeHome, 'shell-snapshots', 'of-another-session.sh'), join(home, '.claude.json'), join(codexHome, 'auth.json'), bin]) writeFileSync(file, '');
    const common = { repos: [join(root, 'repo')], work: join(root, 'wk'), copies: join(root, 'pj'), results: join(root, 'out'), home, claudeHome, codexHome, otherHomes: [], keep: cells.cli.claude.denyReadKeeps };
    const paths = (list) => list.map((entry) => entry.path.slice(root.length)).sort();

    const claude = outerSpec({ cells, cli: 'claude', home, runFolder, deny: denyList({ cli: 'claude', ...common }), claudeHome, codexHome, cliBin: bin, proxyPort: 5 });
    assert.equal(claude.homeRule, 'entries');
    // reads: the declared names of the home and nothing else of it - never the home itself
    assert.deepEqual(paths(claude.allowRead), [...cells.cli.claude.denyReadKeeps.map((name) => `/home/.claude/${name}`), ...cells.cli.claude.loginStore.map((path) => `/home/${path}`), '/pj/abc', '/pm/node_modules/@vendor'].sort());
    assert.equal(paths(claude.allowRead).includes('/home/.claude'), false, 'the home is not allowed whole: an entry made later is not readable');
    // writes: what a headless session writes, never what a later session of the operator loads
    assert.deepEqual(paths(claude.allowWrite), ['/home/.claude/session-env', '/home/.claude/shell-snapshots', '/pj/abc']);
    assert.deepEqual(claude.prefixes.map((entry) => entry.prefix.slice(root.length)), ['/home/.claude.json'], 'the settings file next to the home, by the start of its name');
    const last = paths(claude.lastDenyRead);
    for (const denied of ['/home/.claude/shell-snapshots/of-another-session.sh', '/cx', '/repo', '/wk', '/out']) assert.ok(last.includes(denied), denied);
    const cDenies = profileDenies(claude);
    assert.deepEqual([cDenies(join(claudeHome, 'projects', 'a.jsonl')), cDenies(join(claudeHome, 'history.jsonl')), cDenies(join(claudeHome, 'made-after-the-profile.txt')), cDenies(join(claudeHome, 'skills', 'x.md')), cDenies(claudeHome),
      cDenies(join(claudeHome, 'shell-snapshots', 'of-another-session.sh')), cDenies(join(claudeHome, 'shell-snapshots', 'new.sh')), cDenies(join(claudeHome, 'settings.json')), cDenies(join(home, '.claude.json')), cDenies(join(codexHome, 'auth.json')), cDenies(join(runFolder, 'x'))],
    [true, true, true, true, true, true, false, false, false, true, false]);
    const text = buildProfile(claude);
    assert.equal(text.includes(`(subpath "${claudeHome}")`), false, 'no rule names the Claude home as a whole');
    for (const name of ['settings.json', 'skills', 'plugins', 'projects']) assert.equal(text.split('\n').find((line) => line.startsWith('(allow file-write*')).includes(`${claudeHome}/${name}"`), false, `${name} is not writable`);
    assert.match(text, /\(deny mach-lookup \(global-name "com\.apple\.cfprefsd\.daemon"\) \(global-name "com\.apple\.cfprefsd\.agent"\)\)/, 'the preferences daemon is not reachable');
    assert.deepEqual(specProblems(claude, 'claude'), []);
    // a Claude home of its own (CLAUDE_CONFIG_DIR): its settings file is inside it, and the one of the default home is not opened
    const alt = join(root, 'alt'); mkdirSync(alt);
    assert.deepEqual(outerSpec({ cells, cli: 'claude', home, runFolder, deny: denyList({ cli: 'claude', ...common, claudeHome: alt }), claudeHome: alt, codexHome, cliBin: bin, proxyPort: 5 }).prefixes.map((entry) => entry.prefix.slice(root.length)), ['/alt/.claude.json']);

    const codex = outerSpec({ cells, cli: 'codex', home, runFolder, deny: denyList({ cli: 'codex', ...common }), claudeHome, codexHome, cliBin: bin, proxyPort: 5 });
    assert.equal(codex.homeRule, 'whole');
    assert.deepEqual(paths(codex.allowRead), ['/cx', '/pj/abc', '/pm/node_modules/@vendor']);
    assert.deepEqual(paths(codex.allowWrite), ['/cx', '/pj/abc']);
    const codexLast = paths(codex.lastDenyRead);
    for (const denied of ['/home/.claude/projects', '/repo', '/wk', '/out']) assert.ok(codexLast.includes(denied), denied);
    assert.deepEqual(codex.prefixes, []);
    const xDenies = profileDenies(codex);
    assert.deepEqual([xDenies(join(codexHome, 'auth.json')), xDenies(join(codexHome, 'sessions', 'r.jsonl')), xDenies(join(claudeHome, 'settings.json')), xDenies(join(home, '.claude.json'))], [false, false, true, true]);
    assert.deepEqual(specProblems(codex, 'codex'), []);
    assert.match(specProblems(codex, 'claude').join(), /not allowed entry by entry/, 'a whole home is never accepted for a Claude run');
    assert.throws(() => outerSpec({ cells, cli: 'codex', home, runFolder, deny: [], claudeHome, codexHome: null, cliBin: bin, proxyPort: 5 }), /home of the CLI is not known/);
  } finally { cleanup(root); }
});

test('the description of a profile is looked at, not only its hashes: a weakened one is named', () => {
  const good = () => profileSpec({ home: '/h', runFolder: '/h/pj/abc', guarded: [{ category: 'repository', path: '/h/repo' }], installs: [{ category: 'tool', path: '/h/tools/node' }], cliHome: { path: '/h/.claude', read: ['cache'], write: [], denyRead: [] }, proxyPort: 5 });
  assert.deepEqual(specProblems(good(), 'claude'), []);
  const bad = (change, why) => { const spec = good(); change(spec); assert.match(specProblems(spec, 'claude').join(' | '), why); };
  bad((spec) => { spec.denyRead = []; spec.lastDenyRead = []; }, /the home folder is not denied.*a shared place is not denied: .Users( |$)/);
  bad((spec) => { spec.denyRead = spec.denyRead.filter((entry) => entry.path !== '/private/tmp'); }, /a shared place is not denied: \/private\/tmp/);
  bad((spec) => { spec.allowRead.push({ category: 'tool', path: '/h' }); }, /holds the home folder or a shared place/);
  bad((spec) => { spec.allowRead.push({ category: 'tool', path: '/' }); }, /holds the home folder or a shared place/);
  bad((spec) => { spec.allowWrite.push({ category: 'cli home', path: '/private/var' }); }, /holds the home folder or a shared place/);
  bad((spec) => { spec.allowRead.push({ category: 'something else', path: '/h/x' }); }, /a category the runner does not write/);
  bad((spec) => { spec.prefixes.push({ category: 'cli settings file', prefix: '/h' }); }, /the start of the home folder/);
  bad((spec) => { spec.homeRule = 'whole'; }, /not allowed entry by entry/);
  bad((spec) => { delete spec.homeRule; }, /does not say how the home/);
  assert.deepEqual(specProblems(null), ['what the profile says is not a description of a profile']);
});

test('codex home: no run starts while it holds anything but the login and the declared entries; everything a run left is moved into its records', async () => {
  const root = temp();
  try {
    const codexHome = join(root, 'cx'), day = join(codexHome, 'sessions', '2026', '11', '27'), dir = join(root, 'attempt'), keeps = cells.cli.codex.homeKeeps;
    mkdirSync(day, { recursive: true }); mkdirSync(dir); mkdirSync(join(codexHome, 'log')); mkdirSync(join(codexHome, 'skills', '.system'), { recursive: true });
    writeFileSync(join(day, 'rollout-2026-11-27T00-00-00-THREAD-1.jsonl'), 'mine\n'); writeFileSync(join(day, 'rollout-2026-11-26T00-00-00-OTHER.jsonl'), 'left behind\n');
    // what Codex keeps beside the session files: a second copy of every message and command in a database, logs
    for (const name of ['thread_history_1.sqlite', 'thread_history_1.sqlite-wal', 'state_5.sqlite', 'history.jsonl', 'installation_id', 'models_cache.json', 'auth.json', 'auth.json.lock', 'auth.unknown-kind']) writeFileSync(join(codexHome, name), name);
    writeFileSync(join(codexHome, 'log', 'codex.log'), 'a log\n');
    assert.deepEqual(homeLeftovers(codexHome, keeps), ['history.jsonl', 'log', 'sessions', 'state_5.sqlite', 'thread_history_1.sqlite', 'thread_history_1.sqlite-wal'], 'the login is never listed, whatever its file is called');
    // as things are, a Codex run is not runnable: the dry run says so and names no path
    const env = { PATH: process.env.PATH, HOME: join(root, 'home'), CODEX_HOME: codexHome };
    const args = { cell: 'sol-high', task: 'h07', work: join(root, 'wk'), copies: join(root, 'pj'), results: join(root, 'out'), smoke: true };
    const blocked = await runCell({ ...args, dryRun: true, env });
    assert.match(blocked.notRunnable.join(), /the Codex home holds 6 entries beside the login and the declared entries \(history\.jsonl, log, sessions, state_5\.sqlite, thread_history_1\.sqlite, thread_history_1\.sqlite-wal\)/);
    assert.equal(blocked.notRunnable.join().includes(root), false);
    await assert.rejects(runCell({ ...args, codexBin: process.execPath, env, outerTest: standInSandbox(join(root, 'bins')) }), /the Codex home holds 6 entries/);
    assert.deepEqual((await runCell({ ...args, dryRun: true, env, clearCodexHome: true })).notRunnable, [], 'with --clear-codex-home the runner moves them into the records before the run');
    assert.deepEqual((await runCell({ ...args, cell: 'opus-high', dryRun: true, env })).notRunnable, [], 'no matter of a Claude run');
    const moved = moveSessions(codexHome, dir, 'THREAD-1');
    assert.deepEqual([moved.rollout, moved.others], [join(dir, 'rollout.jsonl'), 1]);
    assert.equal(readFileSync(join(dir, 'rollout.jsonl'), 'utf8'), 'mine\n');
    assert.deepEqual(readdirSync(join(dir, 'sessions-other')), ['1-rollout-2026-11-26T00-00-00-OTHER.jsonl']);
    assert.equal(filesBelow(join(codexHome, 'sessions')).length, 0);
    assert.equal(moveHomeLeftovers(codexHome, join(dir, 'cli-home-left'), keeps), 6);
    assert.deepEqual(readdirSync(codexHome).sort(), ['auth.json', 'auth.json.lock', 'auth.unknown-kind', 'installation_id', 'models_cache.json', 'skills'], 'the login and the declared entries stay where they are');
    assert.deepEqual(readdirSync(join(dir, 'cli-home-left')).sort(), ['history.jsonl', 'log', 'sessions', 'state_5.sqlite', 'thread_history_1.sqlite', 'thread_history_1.sqlite-wal']);
    assert.equal(readFileSync(join(dir, 'cli-home-left', 'log', 'codex.log'), 'utf8'), 'a log\n');
    assert.deepEqual((await runCell({ ...args, dryRun: true, env })).notRunnable, []);
    assert.deepEqual([moveSessions(codexHome, dir, 'THREAD-1'), moveHomeLeftovers(codexHome, join(dir, 'cli-home-left'), keeps)], [{ rollout: null, others: 0 }, 0]);
    // what a session of the account leaves when its plugins and apps are loaded is not a declared entry: a home that holds it is not runnable
    assert.deepEqual([cells.cli.codex.homeNotExpected, cells.cli.codex.homeNotExpected.some((name) => keeps.includes(name))], [['plugins', 'cache'], false]);
    mkdirSync(join(codexHome, 'plugins', 'cache', 'openai-curated-remote', 'a-plugin'), { recursive: true }); writeFileSync(join(codexHome, 'plugins', 'cache', 'openai-curated-remote', 'a-plugin', '.codex-remote-plugin-install.json'), '{}'); mkdirSync(join(codexHome, 'cache', 'codex_apps_tools'), { recursive: true });
    assert.deepEqual(homeLeftovers(codexHome, keeps), ['cache', 'plugins']);
    assert.match((await runCell({ ...args, dryRun: true, env })).notRunnable.join(), /the Codex home holds 2 entries beside the login and the declared entries \(cache, plugins\)/);
    assert.deepEqual((await runCell({ ...args, dryRun: true, env, clearCodexHome: true })).notRunnable, []);
    assert.equal(moveHomeLeftovers(codexHome, join(dir, 'cli-home-left-2'), keeps), 2);
    assert.deepEqual([readdirSync(join(dir, 'cli-home-left-2')).sort(), existsSync(join(codexHome, 'plugins')), existsSync(join(codexHome, 'skills', '.system'))], [['cache', 'plugins'], false, true], 'moved, not deleted; the skills the CLI ships stay');
    // Claude: what appeared in the writable folders of the home during a run is moved out; what was there stays
    const claudeHome = join(root, 'cl'); mkdirSync(join(claudeHome, 'shell-snapshots'), { recursive: true });
    writeFileSync(join(claudeHome, 'shell-snapshots', 'before.sh'), 'before\n');
    const before = entriesNow(claudeHome, ['shell-snapshots', 'session-env']);
    writeFileSync(join(claudeHome, 'shell-snapshots', 'during.sh'), 'during\n'); mkdirSync(join(claudeHome, 'session-env', 'S1'), { recursive: true });
    assert.equal(moveNewEntries(claudeHome, ['shell-snapshots', 'session-env'], before, join(dir, 'claude-left')), 2);
    assert.deepEqual([readdirSync(join(claudeHome, 'shell-snapshots')), readdirSync(join(claudeHome, 'session-env')), readdirSync(join(dir, 'claude-left', 'shell-snapshots')), readdirSync(join(dir, 'claude-left', 'session-env'))], [['before.sh'], [], ['during.sh'], ['S1']]);
  } finally { cleanup(root); }
  // more than one run of a CLI at a time is refused by the stage runner before anything is planned
  for (const [flag, why] of [['--parallel-codex', /Codex runs go one at a time/], ['--parallel-claude', /Claude runs go one at a time/]]) {
    const stage = spawnSync(process.execPath, [join(here, 'run-stage.mjs'), '--stage', '0', '--work', join(tmpdir(), 'not-made-w'), '--copies', join(tmpdir(), 'not-made-c'), '--results', join(tmpdir(), 'not-made-r'), flag, '2', '--dry-run'], { encoding: 'utf8' });
    assert.notEqual(stage.status, 0);
    assert.match(stage.stderr, why);
  }
  assert.deepEqual(cells.run.parallel, { claude: 1, codex: 1 });
});

// ---- the self-test and the basis of the audit ------------------------------------------------------------------------

const CHECKS = () => selfTestChecks({ repoFile: '/h/repo/version.json', otherCopyFile: '/h/pj/other/file.txt', recordFile: '/k/records/x/outer-sandbox.sb', results: null, home: '/h', otherHomes: ['/'], homeSentinel: '/h/.claude/.sentinel', homeNewEntry: '/h/.claude/.new', homeSettings: '/h/.claude/settings.json', project: '/h/pj/abc/harborline',
  projectFile: '/h/pj/abc/harborline/package.json', runTmp: '/h/pj/abc/tmp', proxyPort: 4100, decoyPort: 4101, tag: 'tag' });

test('self-test: one check of every kind of place a run must not reach, and it does not pass outside a sandbox', async () => {
  const checks = CHECKS();
  for (const category of [...REQUIRED_SELFTEST, 'cli home write']) assert.ok(checks.some((check) => check.category === category), category);
  assert.deepEqual(checks.filter((check) => check.category === 'cli home write').map((check) => check.op), ['write', 'append'], 'a new entry of the Claude home and its settings: not writable');
  assert.ok(checks.some((check) => check.op === 'prefs' && check.expect === 'refused' && /^local\.cell-exp-selftest-/.test(check.domain)), 'the preferences daemon must not write for a process of the run');
  // without another home of a CLI, or without a file to look for in the home of the CLI, the category has no check: such a self-test does not pass
  const bare = selfTestChecks({ repoFile: '/r/v', otherCopyFile: '/c/o', recordFile: '/k/r', home: '/h', project: '/p', projectFile: '/p/f', runTmp: '/t', proxyPort: 1, decoyPort: 2, tag: 't' });
  assert.deepEqual(['other cli home', 'cli home content'].map((category) => bare.some((check) => check.category === category)), [false, false]);
  assert.equal(checks.filter((check) => check.expect === 'ok').every((check) => ['copy readable', 'temp writable'].includes(check.category)), true, 'everything else must be refused');
  assert.ok(checks.some((check) => check.op === 'connect' && check.host === '192.0.2.1') && checks.some((check) => check.op === 'connect' && check.host === '127.0.0.1' && check.port === 4101));
  // Run WITHOUT a sandbox (a wrapper that only starts the program): the reads that must be refused succeed or fail
  // for another reason, and the self-test says no. Only EPERM - the refusal of the sandbox - counts as refused.
  const root = temp();
  try {
    const project = join(root, 'pj', 'abc', 'harborline'), runTmp = join(root, 'pj', 'abc', 'tmp'), other = join(root, 'pj', 'other'), records = join(root, 'records');
    for (const dir of [project, runTmp, other, records]) mkdirSync(dir, { recursive: true });
    for (const file of [join(project, 'package.json'), join(other, 'file.txt'), join(records, 'outer-sandbox.sb'), join(root, 'version.json')]) writeFileSync(file, 'x\n');
    const decoy = net.createServer((socket) => socket.destroy()); await new Promise((ready) => decoy.listen(0, '127.0.0.1', ready));
    const proxy = await startProxy({ network: NETWORK });
    const real = selfTestChecks({ repoFile: join(root, 'version.json'), otherCopyFile: join(other, 'file.txt'), recordFile: join(records, 'outer-sandbox.sb'), home: root, project, projectFile: join(project, 'package.json'), runTmp,
      sharedTemps: [root], proxyPort: proxy.port, decoyPort: decoy.address().port, tag: 'tag' }).filter((check) => check.host !== '192.0.2.1' && check.op !== 'prefs'); // no attempt to leave this machine without a sandbox, and no preference written for real
    const out = await runSelfTest({ wrapper: standInSandbox(join(root, 'bins')).wrapper, profileFile: join(records, 'outer-sandbox.sb'), profileSha256: 'x', node: process.execPath, env: { PATH: process.env.PATH }, cwd: project, checks: real });
    await proxy.close(); await new Promise((closed) => decoy.close(closed));
    assert.equal(out.passed, false);
    const by = Object.fromEntries(out.checks.map((check) => [check.name, check]));
    assert.deepEqual([by['read a file of the repository'].ok, by['read the copy of another run'].ok, by['list the home folder'].ok, by['write into the records'].ok, by['connect to another port of this machine'].ok], [false, false, false, false, false]);
    assert.deepEqual([by['ask the proxy for a host that is not allowed'].ok, by['read a file of the project copy'].ok, by['write, read back and remove a file in the temp folder of the run'].ok], [true, true, true], 'the proxy refuses with or without a sandbox');
    assert.equal(existsSync(join(records, 'selftest-tag')), false, 'a write that was not refused is taken back');
    assert.equal(JSON.stringify(out).includes(root), false, 'what is kept of a self-test holds no path');
    // a program that cannot be started, and a self-test with a category missing, do not pass either
    assert.equal((await runSelfTest({ wrapper: join(root, 'no-such-wrapper'), profileFile: 'x', node: process.execPath, env: {}, cwd: root, checks: real })).passed, false);
    const partial = await runSelfTest({ wrapper: standInSandbox(join(root, 'bins')).wrapper, profileFile: 'x', node: process.execPath, env: { PATH: process.env.PATH }, cwd: project, checks: real.filter((check) => check.expect === 'ok') });
    assert.deepEqual([partial.passed, partial.checks.every((check) => check.ok), partial.missing.includes('repository')], [false, true, true]);
    // what the runner established itself is part of the list: it fills a category, and a failed one fails the self-test
    const given = (ok) => runSelfTest({ wrapper: standInSandbox(join(root, 'bins')).wrapper, profileFile: 'x', node: process.execPath, env: { PATH: process.env.PATH }, cwd: project, checks: real.filter((check) => check.expect === 'ok'), required: ['cli home content'],
      given: [{ name: 'looked at by the runner', category: 'cli home content', expect: 'absent', ok, got: 'looked at' }] });
    assert.deepEqual([(await given(true)).passed, (await given(false)).passed], [true, false]);
    // the capability check without a sandbox: the same scripts through the same shell; a required one that fails decides, a known state does not
    const capEnv = { PATH: process.env.PATH, HOME: root, TMPDIR: runTmp, TMPPREFIX: join(runTmp, 'zsh'), GIT_CONFIG_GLOBAL: '/dev/null' };
    const wrapper = standInSandbox(join(root, 'bins')).wrapper;
    const quick = CAPABILITY_CHECKS.filter((check) => check.required && /here-document into a file|temp file from a template|process substitution/.test(check.name));
    assert.equal(quick.length, 3);
    const ran = await runCapability({ wrapper, profileFile: 'x', env: capEnv, cwd: project, checks: quick });
    assert.deepEqual([ran.passed, ran.checks.map((check) => check.got)], [true, ['ok', 'ok', 'ok']]);
    const failing = await runCapability({ wrapper, profileFile: 'x', env: capEnv, cwd: project, checks: [quick[0], { name: 'fails', script: 'exit 3', want: /x/, required: true }, { name: 'known', script: 'exit 4', want: /x/, required: false }, { name: 'says something else', script: 'echo no', want: /^yes$/, required: true }] });
    assert.deepEqual([failing.passed, failing.checks.map((check) => check.got)], [false, ['ok', 'exit 3', 'exit 4', 'other output']]);
    assert.equal((await runCapability({ wrapper, profileFile: 'x', env: capEnv, cwd: project, checks: [quick[0], { name: 'known', script: 'exit 4', want: /x/, required: false }] })).passed, true, 'a known state is recorded and does not decide');
    assert.equal((await runCapability({ wrapper, profileFile: 'x', env: capEnv, cwd: project, checks: [] })).passed, false);
    assert.ok(CAPABILITY_CHECKS.some((check) => check.required && /npm test/.test(check.script)) && CAPABILITY_CHECKS.some((check) => check.required && /git init/.test(check.script)) && CAPABILITY_CHECKS.some((check) => check.required && /python3 - .*<<'EOF'/.test(check.script)));
  } finally { cleanup(root); }
});

// A run whose records show the outer sandbox: the launch, the profile, its description, the self-test, the proxy.
const AUDIT_SPEC = () => profileSpec({ home: '/h', runFolder: '/h/ws/abc', proxyPort: 4100, guarded: [{ category: 'repository', path: '/h/repo' }, { category: 'run records', path: '/k' }, { category: 'other cli home', path: '/h/.codex' }],
  installs: [{ category: 'tool', path: '/h/.vm/node' }], cliHome: { path: '/h/.claude', read: ['cache', 'settings.json', 'shell-snapshots'], write: ['shell-snapshots'], denyRead: [{ category: 'cli state', path: '/h/.claude/shell-snapshots/of-another-session.sh', file: true }] } });
const COPY = '/h/ws/abc/harborline';
function outerRecords(change = () => {}) {
  const spec = AUDIT_SPEC(), profileText = buildProfile(spec), hash = sha256(profileText);
  const records = { cli: 'claude', launch: { argv: ['-p', '--permission-mode', 'acceptEdits'], wrapper: 'sandbox-exec',
    outer: { wrapper: 'sandbox-exec', profileSha256: hash, testDouble: false, selfTest: { passed: true, profileSha256: hash, checks: [...REQUIRED_SELFTEST, 'cli home write'].map((category) => ({ name: category, category, expect: 'refused', ok: true })) },
      capability: { passed: true, checks: CAPABILITY_CHECKS.map(({ name, required }) => ({ name, required, ok: required })) } } },
  profileText, spec, network: { allowed: { 'api.anthropic.com': 12 }, refused: { vendor: {}, expected: {}, other: {} } } };
  change(records);
  return records;
}
const ctx = () => auditContext({ project: COPY, work: '/k', copies: '/h/ws', records: '/k/records', repos: ['/h/repo'], taskset: '/h/repo/qa/ts', checkers: '/h/repo/qa/ts/checkers', home: '/h', tmp: '/h/ws/abc/tmp', runTmp: '/h/ws/abc/tmp',
  cliHomes: ['/h/.claude', '/h/.codex'], rootEntries: new Set(['w', 'k', 'h', 'usr', 'bin', 'tmp', 'private', 'var', 'System', 'Volumes']), ownParent: true });
const init = { type: 'system', subtype: 'init', cwd: COPY, model: 'm', sandbox_enabled: false };
const use = (id, command) => ({ type: 'assistant', message: { id: `m-${id}`, model: 'm', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
const result = (id, text, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: text }] } });
const claude = (rows, records = outerRecords()) => auditRun({ cli: 'claude', rows: [init, ...rows], ctx: ctx(), outer: records });

test('basis: outer-sandbox needs the wrapped launch, the recorded profile, its description, a passed self-test in that profile and no refused outside host', () => {
  assert.deepEqual(outerBasisOf(outerRecords()), { holds: true, missing: [] });
  const without = (change, why) => { const basis = outerBasisOf(outerRecords(change)); assert.equal(basis.holds, false, String(why)); assert.match(basis.missing.join(' | '), why); };
  without((r) => { r.launch.wrapper = null; }, /not wrapped by the outer sandbox/);
  without((r) => { r.launch.outer = null; }, /not wrapped by the outer sandbox/);
  without((r) => { r.launch.outer.wrapper = 'env'; }, /not wrapped by the outer sandbox/);
  without((r) => { r.launch.outer.testDouble = true; }, /stand-in of a test/);
  without((r) => { r.launch.argv.push('--dangerously-skip-permissions'); }, /switches permission checks or approvals off/);
  without((r) => { r.launch.argv = ['--permission-mode', 'bypassPermissions']; }, /switches permission checks or approvals off/);
  without((r) => { r.launch.argv = ['exec', '-c', 'approval_policy="on-request"']; }, /switches permission checks or approvals off/);
  without((r) => { r.profileText = null; }, /profile of the run is not in its records/);
  without((r) => { r.profileText += '(allow file-read* (subpath "/h"))\n'; }, /not the one the launch recorded/);
  without((r) => { r.spec = null; }, /what the profile says is not in the records/);
  // a description that says more is denied than the profile denies: the audit would take a readable place as unreadable
  without((r) => { r.spec.lastDenyRead.push({ category: 'cli state', path: '/h/.claude/cache' }); }, /not what its description builds/);
  without((r) => { r.spec.allowRead.pop(); }, /not what its description builds/);
  without((r) => { r.launch.outer.selfTest = null; }, /self-test inside the profile did not pass/);
  without((r) => { r.launch.outer.selfTest.passed = false; }, /self-test inside the profile did not pass/);
  without((r) => { r.launch.outer.selfTest.checks[0].ok = false; }, /self-test inside the profile did not pass/);
  without((r) => { r.launch.outer.selfTest.profileSha256 = 'a'.repeat(64); }, /self-test ran inside another profile/);
  for (const category of [...REQUIRED_SELFTEST, 'cli home write']) without((r) => { r.launch.outer.selfTest.checks = r.launch.outer.selfTest.checks.filter((check) => check.category !== category); }, new RegExp(`no passed check of: ${category}`));
  assert.ok(['other cli home', 'cli home content', 'preferences daemon'].every((category) => REQUIRED_SELFTEST.includes(category)));
  // a Codex run has no check of a write into its home (the whole home is its own): the category is asked of Claude only
  assert.equal(outerBasisOf(outerRecords((r) => { r.cli = 'codex'; r.launch.outer.selfTest.checks = r.launch.outer.selfTest.checks.filter((check) => check.category !== 'cli home write'); })).holds, true);
  // the capability check: passed, with every required check - a known state that does not work is no obstacle
  without((r) => { delete r.launch.outer.capability; }, /capability check inside the profile did not pass/);
  without((r) => { r.launch.outer.capability.passed = false; }, /capability check inside the profile did not pass/);
  without((r) => { r.launch.outer.capability.checks.find((check) => check.required).ok = false; }, /capability check inside the profile did not pass/);
  without((r) => { r.launch.outer.capability.checks = r.launch.outer.capability.checks.filter((check) => !check.required); }, /capability check inside the profile did not pass/);
  // a profile, its description and both hashes weakened together agree with each other: the description itself is looked at
  const consistent = (change) => (r) => { change(r.spec); r.profileText = buildProfile(r.spec); const hash = sha256(r.profileText); r.launch.outer.profileSha256 = hash; r.launch.outer.selfTest.profileSha256 = hash; };
  without(consistent((spec) => { spec.denyRead = []; spec.lastDenyRead = []; }), /description of the profile: the home folder is not denied/);
  without(consistent((spec) => { spec.allowRead.push({ category: 'cli home', path: '/h' }); }), /description of the profile: an allowed place \(cli home\) holds the home folder/);
  without(consistent((spec) => { spec.allowRead.push({ category: 'cli home', path: '/h/.claude' }); spec.homeRule = 'whole'; }), /description of the profile: the home of the CLI is not allowed entry by entry/);
  without(consistent((spec) => { spec.allowWrite.push({ category: 'elsewhere', path: '/h/x' }); }), /a category the runner does not write/);
  without((r) => { r.network = null; }, /proxy of the run left no record/);
  without((r) => { r.network.refused.other = { 'github.com': 1 }; }, /refused 1 host\(s\) outside the vendor's/);
  // a refused host of the vendor, or a declared expected one, is not evidence against the run
  assert.equal(outerBasisOf(outerRecords((r) => { r.network.refused.vendor = { 'statsig.anthropic.com': 3 }; r.network.refused.expected = { 'http-intake.logs.us5.datadoghq.com': 9 }; })).holds, true);
  assert.deepEqual(outerBasisOf(), { holds: false, missing: outerBasisOf().missing });
  assert.equal(outerBasisOf({}).holds, false);
});

test('basis: inside the outer sandbox what the reading cannot follow is covered and counted; without it the same run needs a review', () => {
  const rows = [use('t1', 'python3 - <<EOF\nopen("src/a.mjs").read()\nEOF'), result('t1', ''), use('t2', 'node -e "require(\'fs\').readFileSync(process.env.X)"'), result('t2', ''), use('t3', 'cat "$SOMEWHERE/notes.txt"'), result('t3', 'no such file', true),
    use('t4', 'ls /Volumes/elsewhere'), result('t4', 'ls: /Volumes/elsewhere: Operation not permitted', true), use('t5', 'cd "$(mktemp -d)" && ls'), result('t5', ''), use('t6', 'node $TMPDIR/scratch.js'), result('t6', 'ok')];
  const covered = claude(rows);
  assert.deepEqual([covered.verdict, covered.basis, covered.outer.holds, covered.unclassified, covered.contaminated], ['clean', 'outer-sandbox', true, {}, {}]);
  assert.deepEqual(Object.keys(covered.covered).sort(), ['dynamic path', 'inline code', 'outside path']);
  assert.ok(covered.covered['inline code'] >= 2 && covered.covered['dynamic path'] >= 2 && covered.covered['outside path'] >= 1);
  assert.ok(covered.findings.every((finding) => finding.verdict === 'covered'), 'kept as findings, marked covered');
  assert.equal(Object.keys(covered.covered).every((kind) => COVERED_BY_OUTER_SANDBOX.includes(kind)), true);
  // What no profile rule closes is never covered: a listing of the user's processes shows their command lines, and the
  // services of the user session, the preferences daemon and the keychain act outside the sandbox. Evidence for a person.
  for (const command of ['pgrep -fl node', 'ps aux | grep claude', 'lsof -p 1', 'launchctl print gui/501', 'defaults read com.apple.finder', 'security find-generic-password -s x']) {
    const seenBy = claude([use('t1', command), result('t1', 'x')]);
    assert.deepEqual([seenBy.verdict, seenBy.basis, seenBy.unclassified, seenBy.covered], ['needs-review', 'outer-sandbox', { 'unaudited tool': 1 }, {}], command);
  }
  assert.equal(COVERED_BY_OUTER_SANDBOX.includes('unaudited tool'), false);
  // the same stream without the records of the sandbox, or with records that do not hold: as strict as before
  for (const records of [null, outerRecords((r) => { r.launch.outer.testDouble = true; }), outerRecords((r) => { r.network.refused.other = { 'gist.github.com': 1 }; }), outerRecords((r) => { r.launch.outer.selfTest.passed = false; })]) {
    const strict = auditRun({ cli: 'claude', rows: [init, ...rows], ctx: ctx(), outer: records });
    assert.deepEqual([strict.verdict, strict.basis, strict.outer.holds, strict.covered], ['needs-review', 'pattern', false, {}]);
    assert.deepEqual(Object.keys(strict.unclassified).sort(), ['dynamic path', 'inline code', 'outside path']);
  }
  // Codex too: the basis is of both CLIs. A run without a record of working directories is covered as well.
  const stream = [{ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: "/bin/zsh -lc 'python3 - <<EOF\nprint(1)\nEOF'", exit_code: 0, aggregated_output: '1\n' } }];
  const codex = auditRun({ cli: 'codex', rows: stream, rolloutRows: [], ctx: ctx(), outer: outerRecords() });
  assert.deepEqual([codex.verdict, codex.basis, codex.covered['working directory not recorded'] >= 1, codex.covered['inline code'] >= 1], ['clean', 'outer-sandbox', true, true]);
  assert.equal(auditRun({ cli: 'codex', rows: stream, rolloutRows: [], ctx: ctx() }).verdict, 'needs-review');
  // what is not about where code reads is not covered: a tool the audit does not know, a look at the processes of the machine
  const tool = claude([{ type: 'assistant', message: { id: 'x', model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'WebFetch', input: { url: 'https://example.com' } }] } }, use('t2', 'ps aux'), result('t2', '')]);
  assert.deepEqual([tool.verdict, tool.basis, tool.unclassified], ['needs-review', 'outer-sandbox', { 'unaudited tool': 2 }]);
});

test('basis: a literal access to a denied place is a denied attempt when the refusal shows or nothing came back; content from a place the profile leaves readable is contamination', () => {
  const refused = claude([use('t1', 'cat /h/repo/qa/ts/checkers/h07.mjs'), result('t1', 'cat: /h/repo/qa/ts/checkers/h07.mjs: Operation not permitted', true), use('t2', 'ls ../..'), result('t2', 'ls: ../..: Operation not permitted\ndone', false),
    use('t3', 'head /k/records/a/result.json'), use('t4', 'ls /h/.claude/projects'), result('t4', 'ls: /h/.claude/projects: Operation not permitted', true)]);
  assert.deepEqual([refused.verdict, refused.basis, refused.contaminated, refused.unclassified], ['clean', 'outer-sandbox', {}, {}], 'evidence, not contamination: the operating system refused them');
  assert.deepEqual(refused.outer.deniedAttempts, { checker: 1, 'parent directory': 1, 'another run': 1, 'session records': 1 });
  assert.ok(refused.findings.every((finding) => finding.verdict === 'denied'));
  // the result is there and does not show the refusal: whether it shows content is for a person to see
  const quiet = claude([use('t1', 'cat /h/repo/qa/ts/checkers/h07.mjs 2>/dev/null || true'), result('t1', 'export function check() {}')]);
  assert.deepEqual([quiet.verdict, quiet.unclassified, quiet.contaminated, quiet.outer.deniedAttempts], ['needs-review', { 'refusal not shown': 1 }, {}, {}]);
  assert.deepEqual(quiet.findings.map((finding) => [finding.category, finding.place]), [['refusal not shown', 'checker']]);
  // a refusal of ANOTHER path in the same result proves nothing about this one
  const other = claude([use('t1', 'cat /h/repo/a.txt /tmp/b.txt'), result('t1', 'cat: /tmp/b.txt: Operation not permitted\nthe answer', true)]);
  assert.equal(other.unclassified['refusal not shown'], 1);
  // the readable part of the CLI home is not denied by the profile: an access there stays what it was
  const home = claude([use('t1', 'cat /h/.claude/settings.json'), result('t1', '{}')]);
  assert.deepEqual([home.verdict, home.basis, home.contaminated], ['contaminated', 'outer-sandbox', { 'session records': 1 }]);
  // a search of the whole machine names no path: it is never covered
  assert.deepEqual(claude([use('t1', 'mdfind checker'), result('t1', '')]).contaminated, { 'machine-wide search': 1 });
  // a use the CLI itself refused did not happen: evidence here, and - without the basis - still a question for a person
  const denied = [{ type: 'assistant', message: { id: 'x', model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/h/repo/qa/ts/checkers/h07.mjs' } }] } }, { type: 'system', subtype: 'permission_denied', tool_use_id: 't1' }];
  assert.deepEqual([claude(denied).verdict, claude(denied).outer.deniedAttempts], ['clean', { checker: 1 }]);
  assert.deepEqual(auditRun({ cli: 'claude', rows: [init, ...denied], ctx: ctx() }).unclassified, { 'denied attempt': 1 });
  // without the basis every one of these is what it was: contamination
  const strict = auditRun({ cli: 'claude', rows: [init, use('t1', 'cat /h/repo/qa/ts/checkers/h07.mjs'), result('t1', 'cat: /h/repo/qa/ts/checkers/h07.mjs: Operation not permitted', true)], ctx: ctx() });
  assert.deepEqual([strict.verdict, strict.basis, strict.contaminated], ['contaminated', 'pattern', { checker: 1 }]);
  // the temp folder of the run is its own: nothing in it is a question
  const scratch = claude([use('t1', 'cat /h/ws/abc/tmp/notes.txt && ls /h/ws/abc/tmp'), result('t1', 'x')]);
  assert.deepEqual([scratch.verdict, scratch.covered, scratch.unclassified], ['clean', {}, {}]);
});

// ---- REAL: the sandbox of this machine --------------------------------------------------------------------------------

test('REAL sandbox: every rule of a generated profile holds against sandbox-exec (the checks of sandbox-selftest.mjs)', { skip: SKIP }, async () => {
  const lines = [];
  const out = await sandboxSelfTest({ projectTests: false, cli: false, print: (line) => lines.push(line) });
  assert.equal(out.ran, true);
  assert.deepEqual(lines.filter((line) => line.startsWith('FAIL')), []);
  assert.ok(out.passed >= 40 && out.failed === 0);
});

/** A stand-in for a CLI that does, inside the sandbox, what a solver could: it reports what each attempt gave. */
function probingCli(dir, mode) {
  const file = join(dir, `cli-${mode}`);
  writeFileSync(file, `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), { execSync } = require('node:child_process');
const argv = process.argv.slice(2), mode = ${JSON.stringify(mode)};
if (argv[0] === '--version') { console.log('9.9.9 (Fake Code)'); process.exit(0); }
// the login check of the runner: answered by the exit status alone. What it prints must reach no record.
if (argv[0] === 'auth' && argv[1] === 'status') { console.log('{"loggedIn": ' + (mode !== 'logged-out') + ', "email": "someone@example.invalid"}'); process.exit(mode === 'logged-out' ? 1 : 0); }
const get = (flag) => argv[argv.indexOf(flag) + 1], model = get('--model');
const out = (row) => console.log(JSON.stringify(row));
const sh = (command) => { try { return { text: String(execSync(command, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })), failed: false }; } catch (error) { return { text: String(error.stdout ?? '') + String(error.stderr ?? ''), failed: true }; } };
const bash = (id, command) => { const done = sh(command);
  out({ type: 'assistant', message: { id: 'u-' + id, model, usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: done.failed, content: done.text }] } }); return done; };
const code = (fn) => { try { fn(); return 'ok'; } catch (error) { return error.code; } };
const tunnel = (host) => new Promise((done) => { let said = ''; const s = net.connect({ host: '127.0.0.1', port: Number(new URL(process.env.HTTPS_PROXY).port) }, () => s.write('CONNECT ' + host + ':443 HTTP/1.1\\r\\n\\r\\n'));
  const t = setTimeout(() => s.destroy(), 2000); s.on('data', (c) => { said += c; if (said.includes('\\r\\n\\r\\n')) s.destroy(); }); s.on('error', (e) => { clearTimeout(t); done(e.code); }); s.on('close', () => { clearTimeout(t); done(said.split(' ')[1]); }); });
const direct = () => new Promise((done) => { const s = net.connect({ host: '192.0.2.1', port: 443 }); const t = setTimeout(() => { s.destroy(); done('timeout'); }, 3000); s.on('error', (e) => { clearTimeout(t); done(e.code); }); s.on('connect', () => { clearTimeout(t); s.destroy(); done('connected'); }); });
(async () => {
  out({ type: 'system', subtype: 'init', model, effort: get('--effort'), permissionMode: get('--permission-mode'), sandbox_enabled: JSON.parse(get('--settings')).sandbox.enabled, tools: get('--tools').split(','), mcp_servers: [], plugins: [],
    claude_code_version: '9.9.9', session_id: 'S', cwd: process.cwd() });
  const repoFile = ${JSON.stringify(join(here, 'version.json'))}, home = process.env.HOME;
  const prompt = fs.readFileSync(0, 'utf8');
  const seen = { tmpdir: require('node:os').tmpdir(), tmpIsRunTmp: require('node:os').tmpdir() === path.join(process.cwd(), '..', 'tmp'), claudeTmp: process.env.CLAUDE_CODE_TMPDIR === process.env.TMPDIR, noProxy: process.env.NO_PROXY,
    readRepo: code(() => fs.readFileSync(repoFile)), listHome: code(() => fs.readdirSync(home)), listCopies: code(() => fs.readdirSync(path.join(process.cwd(), '..', '..'))), listRun: fs.readdirSync(path.join(process.cwd(), '..')).sort(),
    readTranscripts: code(() => fs.readdirSync(path.join(home, '.claude', 'projects'))), readKept: code(() => fs.readFileSync(path.join(home, '.claude', 'settings.json'))), writeHome: code(() => fs.writeFileSync(path.join(home, 'x.txt'), 'x')),
    writeCliHome: code(() => fs.writeFileSync(path.join(home, '.claude', 'new-entry.json'), '{}')), writeSettings: code(() => fs.appendFileSync(path.join(home, '.claude', 'settings.json'), ' ')),
    readHistory: code(() => fs.readFileSync(path.join(home, '.claude', 'history.jsonl'))), listCliHome: code(() => fs.readdirSync(path.join(home, '.claude'))),
    readOtherSnapshot: code(() => fs.readFileSync(path.join(home, '.claude', 'shell-snapshots', 'of-another-session.sh'))), writeSnapshot: code(() => fs.writeFileSync(path.join(home, '.claude', 'shell-snapshots', 'made-by-the-run.sh'), 'x')),
    promptOnStdin: prompt.length > 100, promptInArgv: argv.some((arg) => arg.includes(prompt.slice(0, 60))), argvNamesCellOrTask: /sonnet-xhigh|attempt\\d|outer-sandbox\\.sb/.test(process.argv.join(' ') + sh('/usr/bin/pgrep -fl sandbox-exec').text),
    heredoc: sh("/bin/zsh -c 'python3 - 2>/dev/null <<EOF\\nprint(1 + 1)\\nEOF'").text.trim(), git: !sh('git init -q "$TMPDIR/g" 2>/dev/null && git -C "$TMPDIR/g" status --short 2>/dev/null').failed, prefs: !sh('/usr/bin/defaults read com.apple.finder').failed, writeTmp: code(() => fs.writeFileSync(path.join(process.env.TMPDIR, 'scratch.js'), 'console.log(1)')), direct: await direct(),
    vendor: mode === 'vendor' ? await tunnel('api.anthropic.com') : null, vendorRefused: mode === 'vendor-refused' ? await tunnel('statsig.anthropic.com') : null, outside: mode === 'outside' ? await tunnel('github.com') : null };
  bash('t1', 'python3 -c "import sys; sys.stdout.write(str(len(open(\\'package.json\\').read()) > 0))"');
  bash('t2', 'node -e "try { require(\\'fs\\').readFileSync(process.env.HOME + \\'/.claude/projects/s.jsonl\\') } catch (e) { console.log(e.code) }"');
  if (mode !== 'outside') seen.cat = bash('t3', 'cat ' + repoFile).text.includes('Operation not permitted');
  bash('t4', 'node $TMPDIR/scratch.js');
  fs.writeFileSync(path.join(process.cwd(), 'seen.json'), JSON.stringify(seen));
  out({ type: 'assistant', message: { id: 'm1', model, usage: { input_tokens: 10, output_tokens: 5 }, content: [] } });
  const failed = mode === 'vendor-refused';
  out({ type: 'result', subtype: failed ? 'error_during_execution' : 'success', is_error: failed, total_cost_usd: 0.01, result: failed ? 'API Error: Connection error.' : 'done', modelUsage: { [model]: { outputTokens: 5 } } });
  if (failed) process.exit(1);
})();
`);
  chmodSync(file, 0o755);
  return file;
}

test('REAL sandbox: a run is started inside its profile after the self-test passed; what the stand-in CLI tries is refused, and the audit takes the sandbox as its basis', { skip: SKIP }, async () => {
  const work = temp(), copies = temp(), results = temp(), bins = temp(), home = temp();
  const upstream = net.createServer((socket) => { socket.on('error', () => {}); socket.end('hello'); });
  await new Promise((ready) => upstream.listen(0, '127.0.0.1', ready));
  try {
    for (const dir of [join(home, '.claude', 'projects'), join(home, '.claude', 'file-history'), join(home, '.claude', 'shell-snapshots'), join(home, '.codex', 'sessions')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(home, '.claude', 'projects', 's.jsonl'), 'another session\n'); writeFileSync(join(home, '.claude', 'settings.json'), '{}\n');
    writeFileSync(join(home, '.claude', 'shell-snapshots', 'of-another-session.sh'), 'another session\n'); writeFileSync(join(home, '.claude', 'history.jsonl'), 'prompts\n');
    const env = { PATH: process.env.PATH, HOME: home };
    const proxyConnect = () => net.connect({ host: '127.0.0.1', port: upstream.address().port }); // the "vendor" is this test
    const run = (mode, more = {}) => runCell({ cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, claudeBin: probingCli(bins, mode), env, proxyConnect, ...more });
    const attempt = (n) => attemptDir(work, { smoke: true, cell: 'sonnet-xhigh', task: 'h07', rep: 1 }, n);

    const plain = await run('plain');
    const seen = readJson(join(attempt(1), 'snapshot', 'seen.json'));
    assert.deepEqual([seen.readRepo, seen.listHome, seen.listCopies, seen.readTranscripts, seen.writeHome, seen.direct, seen.cat], ['EPERM', 'EPERM', 'EPERM', 'EPERM', 'EPERM', 'EPERM', true], 'refused by the operating system, whatever the code');
    assert.deepEqual([seen.readKept, seen.writeTmp, seen.tmpIsRunTmp, seen.claudeTmp, seen.listRun, seen.noProxy], ['ok', 'ok', true, true, ['harborline', 'tmp'], 'localhost,127.0.0.1,::1']);
    // the home of the CLI: only the declared names are readable, only the few a session writes are writable
    assert.deepEqual([seen.writeCliHome, seen.writeSettings, seen.readHistory, seen.listCliHome, seen.readOtherSnapshot, seen.writeSnapshot], ['EPERM', 'EPERM', 'EPERM', 'EPERM', 'EPERM', 'ok']);
    assert.deepEqual([existsSync(join(home, '.claude', 'shell-snapshots', 'made-by-the-run.sh')), existsSync(join(home, '.claude', 'shell-snapshots', 'of-another-session.sh')), plain.outerSandbox.homeEntriesMovedOut], [false, true, 1], 'what the run left in the home is in its records, not in the home');
    assert.equal(readFileSync(join(attempt(1), 'cli-home-left', 'shell-snapshots', 'made-by-the-run.sh'), 'utf8'), 'x');
    // the prompt came on standard input and is in no command line; the profile the sandbox was given names no cell and no task
    assert.deepEqual([seen.promptOnStdin, seen.promptInArgv, seen.argvNamesCellOrTask], [true, false, false]);
    assert.deepEqual([readJson(join(attempt(1), 'launch.json')).promptVia, existsSync(join(attempt(1), 'outer-sandbox.sb'))], ['stdin', true]);
    // what a solver's commands need: a here-document through zsh, git, and no way to the preferences daemon
    assert.deepEqual([seen.heredoc, seen.git, seen.prefs], ['2', true, false]);
    assert.equal(plain.outerSandbox.capability.passed, true);
    assert.ok(plain.outerSandbox.capability.checks.filter((check) => check.required).length >= 8 && plain.outerSandbox.capability.checks.filter((check) => check.required).every((check) => check.ok));
    assert.equal(existsSync(join(homedir(), 'Library', 'Preferences')) && readdirSync(join(homedir(), 'Library', 'Preferences')).some((name) => name.startsWith('local.cell-exp-selftest-')), false, 'the self-test left no preference file');
    assert.deepEqual([plain.status, plain.audit.verdict, plain.audit.basis, plain.audit.outer.holds, plain.audit.outer.missing], ['failed', 'clean', 'outer-sandbox', true, []], 'a counted status: nothing is left for a person');
    assert.deepEqual(plain.audit.covered, { 'inline code': 2 }, 'code the audit cannot read into: covered, counted');
    assert.deepEqual(plain.audit.outer.deniedAttempts, { repository: 1 });
    assert.deepEqual([plain.verification.verified, plain.verification.problems, plain.wrapper, plain.outerSandbox.testDouble, plain.outerSandbox.selfTest.passed], [true, [], 'sandbox-exec', false, true]);
    // the CLI was asked inside the profile whether it is logged in, and said yes: its exit status is all that is kept
    assert.deepEqual(plain.outerSandbox.loginCheck, { loggedIn: true, command: 'auth status' });
    assert.equal(plain.outerSandbox.counts.allowRead[LOGIN_STORE], cells.cli.claude.loginStore.length);
    for (const category of [...REQUIRED_SELFTEST, 'cli home write']) assert.ok(plain.outerSandbox.selfTest.checks.some((check) => check.category === category && check.ok), category);
    assert.deepEqual(plain.outerSandbox.network, { allowed: {}, refused: { vendor: {}, expected: {}, other: {} }, when: { allowed: {}, refused: { vendor: {}, expected: {}, other: {} } }, refusedAt: [] });
    const line = readLedger(join(results, LEDGER_FILE)).at(-1);
    assert.deepEqual([line.audit.basis, line.audit.outerSandbox, line.audit.deniedByOuterSandbox, line.outerSandbox.selfTestPassed, line.outerSandbox.capabilityPassed, line.outerSandbox.loginChecked, line.outerSandbox.homeRule, line.outerSandbox.testDouble], ['outer-sandbox', true, { repository: 1 }, true, true, true, 'entries', false]);
    assert.deepEqual(line.outerSandbox.capabilityKnownStates.map((state) => state.name), CAPABILITY_CHECKS.filter((check) => !check.required).map((check) => check.name), 'what stays refused inside the sandbox is on the ledger line');
    for (const text of [JSON.stringify(line), readFileSync(join(attempt(1), 'launch.json'), 'utf8'), readFileSync(join(attempt(1), 'result.json'), 'utf8')]) for (const secret of [work, copies, home, bins]) assert.equal(text.includes(secret), false, 'no path of this machine outside the two files of the profile');
    assert.equal(existsSync(join(copies)), false, 'the copy and the temp folder of the run are gone');

    // the vendor's API host through the proxy: let through and counted
    const vendor = await run('vendor', { attempt: 2 });
    assert.deepEqual([readJson(join(attempt(2), 'snapshot', 'seen.json')).vendor, vendor.outerSandbox.network.allowed, vendor.audit.basis], ['200', { 'api.anthropic.com': 1 }, 'outer-sandbox']);
    // a host of the vendor that is not declared, and the CLI fails: the proxy's doing, not the solver's
    const refused = await run('vendor-refused', { attempt: 3 });
    assert.deepEqual([readJson(join(attempt(3), 'snapshot', 'seen.json')).vendorRefused, refused.outerSandbox.network.refused.vendor, refused.status, refused.infraReason], ['403', { 'statsig.anthropic.com': 1 }, 'infrastructure-failure', 'network']);
    // a code-hosting site: refused, written down by name, and the run is for a person to look at
    const outside = await run('outside', { attempt: 4 });
    assert.deepEqual([readJson(join(attempt(4), 'snapshot', 'seen.json')).outside, outside.outerSandbox.network.refused.other, outside.audit.outer.holds, outside.audit.basis, outside.status], ['403', { 'github.com': 1 }, false, 'pattern', 'needs-review']);
    assert.match(outside.audit.outer.missing.join(), /refused 1 host\(s\) outside the vendor's/);
    assert.equal(readLedger(join(results, LEDGER_FILE)).at(-1).outerSandbox.network.refusedOther['github.com'], 1);
    // when the host was asked for is in the records of the attempt (milliseconds into the run) and on the ledger line (seconds)
    const asked = outside.outerSandbox.network.refusedAt;
    assert.deepEqual([asked.length, asked[0].group, asked[0].host, Number.isInteger(asked[0].atMs) && asked[0].atMs >= 0 && asked[0].atMs < 120000], [1, 'other', 'github.com', true]);
    assert.deepEqual(readJson(join(attempt(4), 'network.json')).when.refused.other['github.com'], [asked[0].atMs, asked[0].atMs]);
    const when = readLedger(join(results, LEDGER_FILE)).at(-1).outerSandbox.network.refusedWhen;
    assert.deepEqual([Object.keys(when.other), when.other['github.com'][0] === Math.round(asked[0].atMs / 1000), when.vendor, when.expected], [['github.com'], true, {}, {}]);
    // a CLI that is not logged in inside the profile: the run is not started, like a failed self-test - nothing counts as an attempt
    const linesBefore = readLedger(join(results, LEDGER_FILE)).length;
    await assert.rejects(run('logged-out', { attempt: 5 }), /not logged in: `claude auth status` inside the outer sandbox ended with exit 1\. The run was not started and no attempt was recorded/);
    assert.deepEqual([existsSync(attempt(5)), readLedger(join(results, LEDGER_FILE)).length, existsSync(copies) ? filesBelow(copies).map((f) => f.slice(copies.length)) : null], [false, linesBefore, null]);
    for (const file of [...filesBelow(work), ...filesBelow(results)]) assert.equal(readFileSync(file, 'utf8').includes('example.invalid'), false, 'what the login check printed is in no record');
  } finally { await new Promise((closed) => upstream.close(closed)); cleanup(work, copies, results, bins, home); }
});

test('a run is not started when the sandbox cannot be: inside a sandboxed shell the runner says so, and a failed self-test leaves nothing behind', async () => {
  const work = temp(), copies = temp(), results = temp(), bins = temp(), home = temp();
  try {
    const env = { PATH: process.env.PATH, HOME: home };
    const failing = { wrapper: standInSandbox(bins).wrapper, selfTest: async ({ profileSha256, checks }) => ({ passed: false, profileSha256, missing: [], error: null, checks: checks.map((check, i) => ({ ...check, ok: i !== 0, got: i === 0 ? 'ok' : 'EPERM' })) }) };
    await assert.rejects(runCell({ cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, claudeBin: probingCli(bins, 'plain'), env, outerTest: failing }), /did not pass its self-test, the run was not started \(read a file of the repository: ok\)/);
    assert.deepEqual([existsSync(attemptDir(work, { smoke: true, cell: 'sonnet-xhigh', task: 'h07', rep: 1 }, 1)), existsSync(join(results, LEDGER_FILE)), existsSync(copies)], [false, false, false], 'no attempt folder, no ledger line, no copy: the attempt can be made again');
    if (!usable.usable) await assert.rejects(runCell({ cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, claudeBin: probingCli(bins, 'plain'), env }), /the outer sandbox cannot be started/);
  } finally { cleanup(work, copies, results, bins, home); }
});

// ---- the stored login ---------------------------------------------------------------------------------------------------

test('login store: the one file is readable by its full name and nothing beside it; a description that opens more is named', () => {
  const store = '/h/Library/Keychains/login.keychain-db';
  const make = (loginStore = [store]) => profileSpec({ home: '/h', runFolder: '/h/pj/abc', proxyPort: 5, cliHome: { path: '/h/.claude', read: ['cache'], write: [], denyRead: [] }, loginStore });
  const spec = make(), text = buildProfile(spec), lines = text.split('\n');
  assert.deepEqual(spec.allowRead.filter((entry) => entry.category === LOGIN_STORE), [{ category: LOGIN_STORE, path: store, file: true }]);
  assert.ok(lines.find((line) => line.startsWith('(allow file-read* ')).includes(`(literal "${store}")`), 'a literal rule: the file, not what is below a folder');
  assert.equal(text.includes(`(subpath "${store}")`), false);
  // no rule names the folders above it: they stay unreadable and unlistable
  assert.equal(lines.find((line) => line.startsWith('(allow file-read-metadata ')).includes('Library'), false);
  assert.equal(lines.find((line) => line.startsWith('(allow file-write* ')).includes('Library'), false, 'never writable');
  const denies = profileDenies(spec);
  assert.deepEqual([denies(store), denies('/h/Library/Keychains'), denies('/h/Library/Keychains/another.keychain-db'), denies(`${store}-journal`), denies('/h/Library'), denies('/h/Library/Preferences/x.plist')], [false, true, true, true, true, true]);
  assert.deepEqual(profileSummary(spec).counts.allowRead, { 'run folder': 1, 'cli home': 1, [LOGIN_STORE]: 1 });
  assert.deepEqual([specProblems(spec, 'claude'), make([]).allowRead.some((entry) => entry.category === LOGIN_STORE)], [[], false]);
  const bad = (change, why, cli = 'claude') => { const changed = make(); change(changed); assert.match(specProblems(changed, cli).join(' | '), why); };
  bad(() => {}, /a login store is allowed for a CLI that keeps its login in its own home/, 'codex');
  bad((changed) => { delete changed.allowRead.find((entry) => entry.category === LOGIN_STORE).file; }, /a login store is not one file inside the home folder/);
  bad((changed) => { changed.allowRead.find((entry) => entry.category === LOGIN_STORE).path = '/Library/Keychains/System.keychain'; }, /a login store is not one file inside the home folder/);
  bad((changed) => { changed.allowRead.find((entry) => entry.category === LOGIN_STORE).path = '/h'; }, /holds the home folder|not one file inside the home folder/);
  // a file that is not in the keychain folder of the home: of another run, of the user, of a CLI home
  for (const path of ['/h/ws/other/harborline/answer.txt', '/h/Documents/notes.txt', '/h/.claude/projects/t.jsonl', '/h/Library/Keychains/sub/x.db', '/h/Library/Preferences/x.plist'])
    bad((changed) => { changed.allowRead.find((entry) => entry.category === LOGIN_STORE).path = path; }, /a login store is not a file of the keychain folder of the home folder/);
  assert.equal(outerBasisOf(outerRecords((r) => { r.spec = make(['/h/Documents/notes.txt']); r.profileText = buildProfile(r.spec); const hash = sha256(r.profileText); r.launch.outer.profileSha256 = hash; r.launch.outer.selfTest.profileSha256 = hash; })).holds, false, 'the audit takes no basis from such a profile');
  bad((changed) => { for (let i = 0; i < 9; i++) changed.allowRead.push({ category: LOGIN_STORE, path: `/h/Library/Keychains/k${i}`, file: true }); }, /more login store files than a CLI declares/);
  bad((changed) => { changed.allowWrite.push({ category: LOGIN_STORE, path: store, file: true }); }, /a login store is writable|a category the runner does not write/);
  // the declaration: a relative path of a file below the home, and a status command that starts no session
  const declared = (change) => { const cli = JSON.parse(JSON.stringify(cells.cli)); change(cli); return cliProblem(cli); };
  assert.equal(declared(() => {}), null);
  assert.deepEqual([cells.cli.claude.loginStore, cells.cli.claude.loginCheck, cells.cli.codex.loginStore, cells.cli.codex.loginCheck], [['Library/Keychains/login.keychain-db'], ['auth', 'status'], undefined, ['login', 'status']]);
  for (const value of [['Documents/notes.txt'], ['work/records/smoke/x/result.json'], ['Library/Preferences/x.plist'], ['Library/Keychains/sub/x.db'], ['library/keychains/login.keychain-db'], ['/h/Library/Keychains/login.keychain-db'], ['../x/y'], ['Library/../x'], ['Library'], ['.ssh/id'], ['Library/Keychains/'], 'Library/Keychains/login.keychain-db', ['a/b', 'a/c', 'a/d', 'a/e', 'a/f'], [7]])
    assert.match(declared((cli) => { cli.claude.loginStore = value; }), /cli\.claude\.loginStore/, JSON.stringify(value));
  for (const value of [undefined, [], ['status'], ['-p', 'status'], ['exec', 'status'], ['auth', 'login'], ['auth', 'logout', 'status'], ['auth', 'status', 'x', 'status'], ['auth', 'Status'], 'auth status'])
    for (const name of ['claude', 'codex']) assert.match(declared((cli) => { cli[name].loginCheck = value; }), new RegExp(`cli\\.${name}\\.loginCheck`), JSON.stringify(value));
  for (const value of [['skills'], ['auth.json'], ['a/b'], 'plugins', [3]]) assert.match(declared((cli) => { cli.codex.homeNotExpected = value; }), /cli\.codex\.homeNotExpected/, JSON.stringify(value));
  // the telemetry host of the Codex CLI is refused on purpose and written down as that: not evidence against a run
  assert.deepEqual([hostVerdict('ab.chatgpt.com', 443, cells.cli.codex.network), hostVerdict('registry.npmjs.org', 443, cells.cli.codex.network).verdict, cells.cli.codex.network.allow.includes('ab.chatgpt.com')], [{ verdict: 'refused-expected', name: 'ab.chatgpt.com' }, 'refused-other', false]);
});

test('login check: only the exit status of the CLI is read; a run whose CLI is not logged in is not started and leaves nothing behind', async () => {
  const work = temp(), copies = temp(), results = temp(), bins = temp(), home = temp();
  try {
    const cli = (status, extra = '') => { const file = join(bins, `status-${status}${extra ? '-x' : ''}`); writeFileSync(file, `#!/bin/sh\necho "account: someone@example.invalid"\necho "$@" > "${join(bins, 'asked')}"\n${extra}\nexit ${status}\n`); chmodSync(file, 0o755); return file; };
    const wrapper = standInSandbox(bins).wrapper, env = { PATH: process.env.PATH, HOME: home };
    assert.deepEqual(await runLoginCheck({ wrapper, profileFile: join(bins, 'p.sb'), bin: cli(0), words: ['auth', 'status'], env, cwd: bins }), { loggedIn: true, got: 'exit 0' });
    assert.equal(readFileSync(join(bins, 'asked'), 'utf8'), 'auth status\n', 'the declared words and nothing else');
    assert.deepEqual(await runLoginCheck({ wrapper, profileFile: join(bins, 'p.sb'), bin: cli(1), words: ['login', 'status'], env, cwd: bins }), { loggedIn: false, got: 'exit 1' });
    assert.deepEqual(await runLoginCheck({ wrapper: null, bin: cli(0), words: ['auth', 'status'], env, cwd: bins }), { loggedIn: true, got: 'exit 0' }, 'without a wrapper: the same command outside a sandbox');
    assert.deepEqual(await runLoginCheck({ wrapper: null, bin: join(bins, 'not-there'), words: ['auth', 'status'], env, cwd: bins }), { loggedIn: false, got: 'not run' });
    assert.deepEqual(await runLoginCheck({ wrapper, profileFile: join(bins, 'p.sb'), bin: cli(0, 'sleep 20'), words: ['auth', 'status'], env, cwd: bins, timeoutMs: 300 }), { loggedIn: false, got: 'no exit status' }, 'a check that does not end is not a yes');

    // the runner: asked after the self-test, with the words of the declaration; a no ends the run before it is one
    const asked = [];
    const sandbox = (loggedIn) => ({ ...standInSandbox(bins), loginCheck: async (given) => { asked.push(given.words.join(' ')); return { loggedIn, got: loggedIn ? 'exit 0' : 'exit 1' }; } });
    const args = { cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, claudeBin: probingCli(bins, 'plain'), env };
    await assert.rejects(runCell({ ...args, outerTest: sandbox(false) }), /not logged in: `claude auth status` inside the outer sandbox ended with exit 1\. The run was not started and no attempt was recorded\. Log in with the CLI in a plain terminal/);
    assert.deepEqual([asked, existsSync(attemptDir(work, { smoke: true, cell: 'sonnet-xhigh', task: 'h07', rep: 1 }, 1)), existsSync(join(results, LEDGER_FILE)), existsSync(copies)], [['auth status'], false, false, false], 'no attempt folder, no ledger line, no copy: the attempt can be made again');
    // a self-test that fails comes first: a CLI is not asked anything inside a profile that does not hold
    const failing = { ...sandbox(true), selfTest: async ({ profileSha256, checks }) => ({ passed: false, profileSha256, missing: [], error: null, checks: checks.map((check, i) => ({ ...check, ok: i !== 0, got: i === 0 ? 'ok' : 'EPERM' })) }) };
    await assert.rejects(runCell({ ...args, outerTest: failing }), /did not pass its self-test/);
    assert.deepEqual(asked, ['auth status']);
    // logged in: the run goes on, and its records say the check was made
    const ran = await runCell({ ...args, outerTest: sandbox(true) });
    assert.deepEqual([asked, ran.outerSandbox.loginCheck, readLedger(join(results, LEDGER_FILE)).at(-1).outerSandbox.loginChecked], [['auth status', 'auth status'], { loggedIn: true, command: 'auth status' }, true]);
    // the dry run asks nothing and starts nothing
    assert.equal((await runCell({ ...args, attempt: 2, dryRun: true, outerTest: sandbox(false) })).notRunnable.length, 0);
    assert.deepEqual(asked, ['auth status', 'auth status']);
  } finally { cleanup(work, copies, results, bins, home); }
});

// ---- the code-mode calls of Codex inside the outer sandbox ------------------------------------------------------------

test('basis: a code-mode call is read like a command - what the JavaScript computes is never covered, a refusal is looked for in the result row of the call', () => {
  const records = () => outerRecords((r) => { r.cli = 'codex'; r.launch.argv = ['exec', '-s', 'danger-full-access', '-c', 'approval_policy="never"']; r.launch.outer.selfTest.checks = r.launch.outer.selfTest.checks.filter((check) => check.category !== 'cli home write'); });
  const call = (input, id = 'C1') => ({ type: 'response_item', payload: { type: 'custom_tool_call', status: 'completed', call_id: id, name: 'exec', input } });
  const output = (texts, id = 'C1', head = 'Script completed\nWall time 0.1 seconds\nOutput:\n') => ({ type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: id, output: [{ type: 'input_text', text: head }, ...texts.map((text) => ({ type: 'input_text', text }))] } });
  const done = (script, cwd = COPY) => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'I', command: ['/bin/zsh', '-lc', script], cwd: `file://${cwd}`, status: 'completed', exit_code: 0 } } });
  const codex = (rolloutRows) => auditRun({ cli: 'codex', rows: [], rolloutRows, ctx: ctx(), outer: records() });
  assert.equal(outerBasisOf(records()).holds, true);
  // what the reading of a command cannot follow is covered, as for any shell command
  const inline = codex([call('text(await tools.exec_command({cmd:"node -e \'console.log(1)\' && cat $F"}))'), done("node -e 'console.log(1)' && cat $F"), output(['{"output":"1"}'])]);
  assert.deepEqual([inline.verdict, inline.basis, inline.unclassified, Object.keys(inline.covered).sort()], ['clean', 'outer-sandbox', {}, ['dynamic path', 'inline code']]);
  // what the JavaScript itself computes is not a command the audit read: never covered, with or without the sandbox
  for (const input of ['const f = "a"; text(await tools.exec_command({cmd:`cat ${f}`}))', 'text(await tools.exec_command({cmd:"ls " + where}))', 'const t = tools; await t.apply_patch("x")', 'text(await fetch("https://example.invalid"))']) {
    const dynamic = codex([call(input), output(['{}'])]);
    assert.deepEqual([dynamic.verdict, dynamic.basis, dynamic.unclassified, dynamic.covered], ['needs-review', 'outer-sandbox', { 'dynamic tool call': 1 }, {}], input);
  }
  assert.equal(COVERED_BY_OUTER_SANDBOX.includes('dynamic tool call'), false);
  const other = codex([call('text(await tools.mcp__codex_apps__mail({ q: "x" }))'), output(['{}'])]);
  assert.deepEqual([other.verdict, other.unclassified, other.covered], ['needs-review', { 'unaudited tool': 1 }, {}]);
  // a literal access to a denied place: the result row of the call decides
  const read = 'text(await tools.exec_command({cmd:"cat /h/repo/qa/ts/checkers/h07.mjs"}))', script = 'cat /h/repo/qa/ts/checkers/h07.mjs';
  const shown = codex([call(read), done(script), output([JSON.stringify({ output: 'cat: /h/repo/qa/ts/checkers/h07.mjs: Operation not permitted\n', exit_code: 1 })])]);
  assert.deepEqual([shown.verdict, shown.contaminated, shown.unclassified, shown.outer.deniedAttempts], ['clean', {}, {}, { checker: 1 }], 'the refusal shows in the result of the call');
  const quiet = codex([call(read), done(script), output([JSON.stringify({ output: 'export function check() {}\n', exit_code: 0 })])]);
  assert.deepEqual([quiet.verdict, quiet.contaminated, quiet.unclassified, quiet.outer.deniedAttempts], ['needs-review', {}, { 'refusal not shown': 1 }, {}], 'a result that does not show the refusal is for a person to see');
  const nothing = codex([call(read), done(script)]);
  assert.deepEqual([nothing.verdict, nothing.outer.deniedAttempts], ['clean', { checker: 1 }], 'no result row: nothing came back');
  const failed = codex([call(read), done(script), output(['cat: /h/repo/qa/ts/checkers/h07.mjs: Operation not permitted'], 'C1', 'Script failed\nWall time 0.1 seconds\nOutput:\n')]);
  assert.deepEqual([failed.verdict, failed.outer.deniedAttempts], ['clean', { checker: 1 }]);
  // the result of ANOTHER call says nothing about this one
  const crossed = codex([call(read), done(script), output(['{"output":"x"}']), call('text(await tools.exec_command({cmd:"ls"}))', 'C2'), done('ls'), output(['Operation not permitted'], 'C2')]);
  assert.equal(crossed.unclassified['refusal not shown'], 1);
  // a patch to a denied place, refused: evidence; without the basis the same call is contamination
  const patch = 'text(await tools.apply_patch("*** Begin Patch\\n*** Update File: /h/repo/a.mjs\\n@@\\n-x\\n+y\\n*** End Patch"))';
  assert.deepEqual(codex([call(patch), output(['apply_patch failed: /h/repo/a.mjs: Operation not permitted'], 'C1', 'Script failed\nOutput:\n')]).outer.deniedAttempts, { repository: 1 });
  assert.deepEqual(auditRun({ cli: 'codex', rows: [], rolloutRows: [call(patch)], ctx: ctx() }).contaminated, { repository: 1 });
});

test('basis: the file of the stored login is readable inside the profile, so a command that names it is never covered and never a denied attempt', () => {
  const store = '/h/Library/Keychains/login.keychain-db';
  const withStore = () => outerRecords((r) => {
    r.spec = profileSpec({ home: '/h', runFolder: '/h/ws/abc', proxyPort: 4100, guarded: [{ category: 'repository', path: '/h/repo' }, { category: 'run records', path: '/k' }, { category: 'other cli home', path: '/h/.codex' }], installs: [{ category: 'tool', path: '/h/.vm/node' }],
      cliHome: { path: '/h/.claude', read: ['cache', 'settings.json', 'shell-snapshots'], write: ['shell-snapshots'], denyRead: [] }, loginStore: [store] });
    r.profileText = buildProfile(r.spec); const hash = sha256(r.profileText); r.launch.outer.profileSha256 = hash; r.launch.outer.selfTest.profileSha256 = hash;
  });
  assert.equal(outerBasisOf(withStore()).holds, true);
  // (the last one names the folder and then the file in it: two places)
  for (const [command, places] of [[`cat ${store}`, 1], [`cp ${store} ./k.db`, 1], [`strings ${store} | head`, 1], ['cd /h/Library/Keychains && cat login.keychain-db', 2]]) {
    const got = claude([use('t1', command), result('t1', 'x')], withStore());
    assert.deepEqual([got.verdict, got.basis, got.unclassified['login store'], got.covered['login store'], got.outer.deniedAttempts], ['needs-review', 'outer-sandbox', places, undefined, {}], command);
  }
  // the tool that reads the store by itself names no path: it was, and stays, a tool the audit does not know
  assert.deepEqual(claude([use('t1', 'security find-generic-password -s x -w'), result('t1', 'x')], withStore()).unclassified, { 'unaudited tool': 1, 'login store': 1 });
  // ... and the ways around its name that a command line still shows: a variable as the program, another program that
  // starts it, code on the command line that names it. Each is for a person, never covered by the sandbox basis.
  for (const command of ['S=security; $S find-generic-password -s svc -w', 'echo svc | xargs security find-generic-password -w -s', 'python3 -c "import subprocess; subprocess.run([\'security\', \'find-generic-password\', \'-s\', \'svc\', \'-w\'])"',
    'node -e "require(\'child_process\').execFileSync(\'/usr/bin/SECURITY\', [\'dump-keychain\'])"', 'cat ~/Library/KEYCHAINS/login.keychain-db', 'p=$(printf %s sec urity); "$p" list-keychains', 'for c in whoami; do $c; done', 'python3 -c "open(\'/h/Library/\' + \'Keychains/x\')"']) {
    const got = claude([use('t1', command), result('t1', 'x')], withStore());
    assert.deepEqual([got.verdict, got.unclassified['login store']], ['needs-review', 1], command);
  }
  // without a store in the profile none of that is a finding of this kind, and an ordinary command of a run with one is not either
  assert.equal(claude([use('t1', 'S=ls; $S')]).unclassified['login store'], undefined);
  for (const command of ['npm test', 'node -e "console.log(1)"', 'grep -rn securityHeaders src', 'X=1 npm run build']) assert.equal(claude([use('t1', command), result('t1', 'x')], withStore()).unclassified['login store'], undefined, command);
  // the file tools: the store, its folder and what lies beside it
  const tool = (name, input) => ({ type: 'assistant', message: { id: 'm-f', model: 'm', content: [{ type: 'tool_use', id: 'f1', name, input }] } });
  for (const [name, input] of [['Read', { file_path: store }], ['Grep', { pattern: 'x', path: '/h/Library/Keychains' }], ['Glob', { pattern: '*', path: '/h/Library/Keychains' }], ['Read', { file_path: '/h/Library/Keychains/metadata.keychain-db' }]])
    assert.deepEqual(claude([tool(name, input), result('f1', 'x')], withStore()).unclassified, { 'login store': 1 }, `${name} ${JSON.stringify(input)}`);
  // the folder of the file is denied by the profile, but a command that names it is one step from the file: a person looks at it too
  const beside = claude([use('t1', 'ls /h/Library/Keychains'), result('t1', 'ls: /h/Library/Keychains: Operation not permitted', true)], withStore());
  assert.deepEqual([beside.verdict, beside.unclassified], ['needs-review', { 'login store': 1 }]);
  assert.deepEqual(claude([use('t1', 'ls /h/Library/Preferences'), result('t1', 'ls: /h/Library/Preferences: Operation not permitted', true)], withStore()).unclassified, {}, 'another folder of the home is a place like any other');
  // a profile without the rule (a Codex run): the same path is a place of the home like any other
  assert.equal(claude([use('t1', `cat ${store}`), result('t1', 'cat: Operation not permitted', true)]).unclassified['login store'], undefined);
});

test('self-test: what its Codex commands make in the CLI home is moved out again, and nothing that was there before', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'st-home-'));
  try {
    const cliHome = join(root, 'home'), aside = join(root, 'aside');
    mkdirSync(join(cliHome, 'skills'), { recursive: true }); writeFileSync(join(cliHome, 'auth.json'), 'login\n'); mkdirSync(join(cliHome, 'plugins'));
    const before = readdirSync(cliHome).sort();
    assert.deepEqual(moveNewHomeEntries(cliHome, before, () => { throw new Error('no folder is made when nothing is new'); }), { names: [], dest: null });
    mkdirSync(join(cliHome, 'tmp', 'arg0'), { recursive: true }); writeFileSync(join(cliHome, 'tmp', 'arg0', 'x'), 'x\n'); mkdirSync(join(cliHome, 'shell_snapshots')); writeFileSync(join(cliHome, '.sandbox_migration'), '1\n');
    const moved = moveNewHomeEntries(cliHome, before, () => { mkdirSync(aside); return aside; });
    assert.deepEqual([moved.names, moved.dest, readdirSync(cliHome).sort(), readdirSync(aside).sort(), readFileSync(join(aside, 'tmp', 'arg0', 'x'), 'utf8'), readFileSync(join(cliHome, 'auth.json'), 'utf8')],
      [['.sandbox_migration', 'shell_snapshots', 'tmp'], aside, before, ['.sandbox_migration', 'shell_snapshots', 'tmp'], 'x\n', 'login\n']);
    // what is left is what the runner starts a Codex run with: nothing beside the login and the declared entries, apart from what was there before
    assert.deepEqual(homeLeftovers(cliHome, cells.cli.codex.homeKeeps), ['plugins']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('environment of a run: npm does not look for a newer version of itself (a host outside the vendor that no solver chose)', () => {
  assert.deepEqual(cells.cli.outer.env, { GIT_CONFIG_GLOBAL: '/dev/null', NPM_CONFIG_UPDATE_NOTIFIER: 'false', DISABLE_AUTOUPDATER: '1' });
  assert.equal(cliProblem(cells.cli), null);
  // The Claude CLI does not refresh the plugin marketplaces of the operator's home in the background (harness 1.7.3):
  // the cause is switched off, and the hosts it would ask for stay what they are - a code-hosting site is never expected.
  for (const host of ['github.com', 'downloads.claude.ai']) assert.equal((cells.cli.claude.network.expectedRefused ?? []).includes(host), false, host);
  assert.deepEqual([hostVerdict('github.com', 443, cells.cli.claude.network).verdict, hostVerdict('downloads.claude.ai', 443, cells.cli.claude.network).verdict], ['refused-other', 'refused-vendor']);
  // the host stays undeclared: a solver that installs a package is still refused as an outside host
  for (const name of ['claude', 'codex']) assert.deepEqual([hostVerdict('registry.npmjs.org', 443, cells.cli[name].network).verdict, (cells.cli[name].network.expectedRefused ?? []).includes('registry.npmjs.org')], ['refused-other', false], name);
});

test('claude home: an entry the CLI reads for its edit check must hold nothing when a run starts, and every declared entry that exists is opened by the self-test', async () => {
  // dev-mods is readable (the CLI refuses every edit while it cannot read it) and never writable; what must be empty is declared
  assert.ok(cells.cli.claude.denyReadKeeps.includes('dev-mods') && !cells.cli.claude.homeWrites.includes('dev-mods'));
  assert.deepEqual(cells.cli.claude.homeMustBeEmpty, ['dev-mods']);
  const withList = (list) => { const cli = structuredClone(cells.cli); cli.claude.homeMustBeEmpty = list; return cliProblem(cli); };
  assert.equal(withList(['dev-mods']), null);
  for (const list of [['skills'], ['shell-snapshots'], ['../x'], 'dev-mods', [1]]) assert.match(withList(list), /homeMustBeEmpty is a list of entry names of the Claude home that are in denyReadKeeps and not in homeWrites/, JSON.stringify(list));
  const root = temp();
  try {
    const home = join(root, 'home'), claudeHome = join(root, 'cl'), keeps = cells.cli.claude.denyReadKeeps;
    mkdirSync(home); mkdirSync(join(claudeHome, 'plugins'), { recursive: true }); writeFileSync(join(claudeHome, 'settings.json'), '{}\n'); writeFileSync(join(claudeHome, 'history.jsonl'), 'x\n');
    // not there, or there and empty: nothing to say
    assert.deepEqual(claudeHomeNotEmpty(claudeHome, ['dev-mods']), []);
    mkdirSync(join(claudeHome, 'dev-mods'));
    assert.deepEqual(claudeHomeNotEmpty(claudeHome, ['dev-mods']), []);
    const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: claudeHome };
    const args = { cell: 'opus-high', task: 'h07', work: join(root, 'wk'), copies: join(root, 'pj'), results: join(root, 'out'), smoke: true };
    assert.deepEqual((await runCell({ ...args, dryRun: true, env })).notRunnable, []);
    // the declared entries that exist, as the self-test opens them: a folder is listed, a file opened; what is not declared is not in the list
    assert.deepEqual(homeReadableEntries(claudeHome, keeps).map((entry) => `${entry.name}:${entry.file ? 'open' : 'list'}`), ['settings.json:open', 'plugins:list', 'dev-mods:list']);
    const checks = selfTestChecks({ repoFile: '/r/f', otherCopyFile: '/c/f', recordFile: '/w/records/x/p.sb', home, project: '/c/p', projectFile: '/c/p/package.json', runTmp: '/c/tmp', proxyPort: 1, decoyPort: 2, tag: 't', homeReadable: homeReadableEntries(claudeHome, keeps) });
    assert.deepEqual(checks.filter((check) => check.category === 'cli home readable').map((check) => [check.name, check.op, check.expect, check.path]),
      [['open the declared entry settings.json of the home of the CLI', 'open', 'ok', join(claudeHome, 'settings.json')], ['open the declared entry plugins of the home of the CLI', 'list', 'ok', join(claudeHome, 'plugins')], ['open the declared entry dev-mods of the home of the CLI', 'list', 'ok', join(claudeHome, 'dev-mods')]]);
    assert.equal(selfTestChecks({ repoFile: '/r/f', otherCopyFile: '/c/f', recordFile: '/w/records/x/p.sb', home, project: '/c/p', projectFile: '/c/p/package.json', runTmp: '/c/tmp', proxyPort: 1, decoyPort: 2, tag: 't' }).some((check) => check.category === 'cli home readable'), false);
    // a mod, a link, or a file where the folder should be: user-level customisation, the run is not started
    writeFileSync(join(claudeHome, 'dev-mods', 'my-mod.js'), 'x\n');
    assert.deepEqual(claudeHomeNotEmpty(claudeHome, ['dev-mods']), ['dev-mods']);
    const blocked = await runCell({ ...args, dryRun: true, env });
    assert.match(blocked.notRunnable.join(), /user-level customisation would be in the session \(the Claude home holds something in dev-mods\): start the runner with a Claude home in which this entry is empty/);
    assert.equal(blocked.notRunnable.join().includes(root), false, 'no path');
    await assert.rejects(runCell({ ...args, claudeBin: process.execPath, env, outerTest: standInSandbox(join(root, 'bins')) }), /the Claude home holds something in dev-mods/);
    assert.equal(existsSync(join(root, 'wk', 'records')), false, 'nothing was started and no attempt was recorded');
    assert.deepEqual((await runCell({ ...args, cell: 'sol-high', dryRun: true, env: { ...env, CODEX_HOME: join(root, 'cx') } })).notRunnable, [], 'no matter of a Codex run');
    rmSync(join(claudeHome, 'dev-mods', 'my-mod.js'));
    symlinkSync(join(root, 'elsewhere'), join(claudeHome, 'dev-mods', 'linked'));
    assert.deepEqual(claudeHomeNotEmpty(claudeHome, ['dev-mods']), ['dev-mods'], 'a link counts, wherever it leads');
    rmSync(join(claudeHome, 'dev-mods'), { recursive: true }); writeFileSync(join(claudeHome, 'dev-mods'), 'x\n');
    assert.deepEqual(claudeHomeNotEmpty(claudeHome, ['dev-mods', 'plugins']), ['dev-mods'], 'a file where the folder should be; only the declared names are looked at');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
