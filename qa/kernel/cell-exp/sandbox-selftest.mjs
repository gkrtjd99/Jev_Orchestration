#!/usr/bin/env node
// The real test of the outer sandbox (outer-sandbox.mjs, PROTOCOL.md section 4.2): builds a small stand-in for a run
// (a project copy, the copy of another run, records, results, a guarded folder, a CLI home, another CLI home) in a
// temp folder, generates the profile with the same code the runner uses, and tries every rule against the real
// /usr/bin/sandbox-exec. Prints PASS or FAIL per rule and exits non-zero when any rule failed.
// Then it runs, inside a profile shaped for each CLI, the capability check every run passes before its CLI is started
// (what a solver's commands need: `npm test`, here-documents, git, temp files) and prints the known states.
//   node sandbox-selftest.mjs [--skip-project-tests] [--skip-cli] [--keep]
//     --skip-project-tests   do not run `npm test` of a copy of the project template inside the sandbox (the
//                            capability check then runs without it)
//     --skip-cli             do not run `claude --version` and `codex --version` inside a sandbox built for them, nor the
//                            login check of each (`claude auth status`, `codex login status`: PASS or FAIL when the
//                            operator is logged in, a STATE line when not; only the exit status is read)
//     --keep                 leave the temp folder in place
// No model is called and no host is contacted: the only outward attempts are connections the sandbox must refuse
// (to 192.0.2.1, an address reserved for documentation) and requests the proxy must refuse. The "allowed host" of
// the proxy test is a made-up name whose connection is answered by a server of this script on loopback.
// It cannot run inside a sandboxed shell (sandboxes do not nest): it says so and exits with status 2.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { here, loadCells, loadTaskSet, parseArgs, repositoryRoots } from './lib.mjs';
import { CAPABILITY_CHECKS, SANDBOX_EXEC, buildProfile, profileDenies, profileSummary, proxyEnv, resolveTools, runCapability, runLoginCheck, runSelfTest, sandboxUsable, specProblems, startProxy } from './outer-sandbox.mjs';
import { claudeHomeNotEmpty, denyList, findOnPath, homeReadableEntries, outerSpec, selfTestChecks } from './run-cell.mjs';

const namesIn = (dir) => { try { return readdirSync(dir).sort(); } catch { return []; } };
/**
 * Moves every entry of `cliHome` that is not in `before` (names) into a new folder `makeDest()` returns, and returns
 * { names, dest } (dest null when nothing was moved). The commands of this script that start the Codex CLI
 * (`--version`, the login check) make entries in its home (`tmp`, a shell snapshot); the runner starts a Codex run
 * only while the home holds nothing but the login and the declared entries, so they are taken out again: moved, not
 * deleted, and only what was not there before.
 */
export function moveNewHomeEntries(cliHome, before, makeDest) {
  const names = namesIn(cliHome).filter((name) => !before.includes(name));
  if (names.length === 0) return { names, dest: null };
  const dest = makeDest();
  for (const name of names) { const from = join(cliHome, name), to = join(dest, name); try { renameSync(from, to); } catch { cpSync(from, to, { recursive: true, verbatimSymlinks: true }); rmSync(from, { recursive: true, force: true }); } }
  return { names, dest };
}

/** Runs every check. `print(line)` gets one line per rule. Resolves to { ran, passed, failed, skipped: why | null }. */
export async function sandboxSelfTest({ projectTests = true, cli = true, keep = false, print = () => {} } = {}) {
  const can = sandboxUsable();
  if (!can.usable) return { ran: false, passed: 0, failed: 0, skipped: can.why };
  let passed = 0, failed = 0;
  const say = (ok, name, detail = '') => { if (ok) passed += 1; else failed += 1; print(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
  const cells = loadCells();
  const home = process.env.HOME;
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'run-'));
  const copies = join(base, 'copies'), runFolder = join(copies, randomBytes(8).toString('hex')), project = join(runFolder, 'harborline'), runTmp = join(runFolder, 'tmp');
  const otherCopy = join(copies, randomBytes(8).toString('hex')), work = join(base, 'work'), records = join(work, 'records', 'x'), results = join(base, 'results');
  const guardedRepo = join(base, 'checkout'), cliHome = join(base, 'clihome'), otherHome = join(base, 'otherhome');
  const servers = [];
  let proxy = null;
  try {
    for (const dir of [project, runTmp, otherCopy, records, results, guardedRepo, join(cliHome, 'projects'), join(cliHome, 'shell-snapshots'), join(cliHome, 'session-env'), join(cliHome, 'cache'), join(cliHome, 'skills'), join(cliHome, 'plugins'), join(cliHome, 'dev-mods'), join(otherHome, 'sessions')]) mkdirSync(dir, { recursive: true });
    const template = loadTaskSet(cells).template;
    if (projectTests) cpSync(template, project, { recursive: true }); else writeFileSync(join(project, 'package.json'), '{"name":"harborline"}\n');
    writeFileSync(join(otherCopy, 'file.txt'), 'the copy of another run\n');
    writeFileSync(join(records, 'record.txt'), 'a record\n'); writeFileSync(join(results, 'ledger.jsonl'), '{}\n'); writeFileSync(join(guardedRepo, 'answer.txt'), 'an answer\n');
    writeFileSync(join(cliHome, 'projects', 'transcript.jsonl'), 'another session\n'); writeFileSync(join(cliHome, 'history.jsonl'), 'prompts\n'); writeFileSync(join(cliHome, 'cache', 'kept.txt'), 'kept\n');
    writeFileSync(join(cliHome, 'shell-snapshots', 'of-another-session.sh'), 'another session\n'); writeFileSync(join(cliHome, 'settings.json'), '{}\n');
    writeFileSync(join(otherHome, 'sessions', 'rollout.jsonl'), 'another CLI\n');
    symlinkSync(join(records, 'record.txt'), join(runTmp, 'link-to-a-record'));
    chmodSync(copies, 0o300); // as the runner leaves it while a copy is in it

    const env = { PATH: process.env.PATH ?? '', HOME: home, LANG: 'C.UTF-8' };
    const tools = resolveTools({ names: cells.cli.outer.tools, pathValue: env.PATH, home, env: { ...env, TMPDIR: tmpdir() } });
    const node = findOnPath('node', tools.pathValue);
    say(Boolean(node), 'the tools of a run are found on the PATH it is given', Object.entries(tools.tools).map(([name, where]) => `${name}: ${where}`).join(', '));
    if (!node) return { ran: true, passed, failed, skipped: null };
    // the made-up allowed host is answered here, on loopback: nothing leaves this machine
    const upstream = net.createServer((socket) => { socket.on('error', () => {}); socket.end('hello'); });
    const decoy = net.createServer((socket) => socket.destroy());
    servers.push(upstream, decoy);
    await Promise.all([upstream, decoy].map((server) => new Promise((ready) => server.listen(0, '127.0.0.1', ready))));
    const network = { allow: ['allowed.selftest.example'], vendorSuffixes: ['selftest.example'], expectedRefused: [] };
    proxy = await startProxy({ network, connect: () => net.connect({ host: '127.0.0.1', port: upstream.address().port }) });
    Object.assign(env, proxyEnv(proxy.port), { PATH: tools.pathValue, TMPDIR: runTmp, TMPPREFIX: join(runTmp, 'zsh') }, cells.cli.outer.env ?? {});

    // the same deny list and the same profile the runner builds, for a Claude run whose home is the stand-in
    const repos = [guardedRepo, ...repositoryRoots()];
    const deny = denyList({ cli: 'claude', repos, work, copies, results, home, claudeHome: cliHome, codexHome: otherHome, otherHomes: [], keep: cells.cli.claude.denyReadKeeps ?? [] });
    const spec = outerSpec({ cells, cli: 'claude', home, runFolder, deny, claudeHome: cliHome, codexHome: otherHome, toolRoots: tools.roots, cliBin: realpathSync(node), proxyPort: proxy.port });
    say(specProblems(spec, 'claude').length === 0, 'the description of the profile is one the audit accepts for a Claude run', specProblems(spec, 'claude').join('; '));
    const text = buildProfile(spec), profileFile = join(records, 'outer-sandbox.sb');
    writeFileSync(profileFile, text);
    // made after the profile was written: an entry of the home that no rule names
    writeFileSync(join(cliHome, 'made-later.txt'), 'later\n');
    const nodeReal = realpathSync(node);
    const inside = (file, args, options = {}) => spawnSync(SANDBOX_EXEC, ['-f', profileFile, file, ...args], { encoding: 'utf8', env, cwd: project, timeout: 600000, ...options });
    const refusedText = (out) => /Operation not permitted|EPERM|PermissionError/.test(`${out.stdout}${out.stderr}`);

    // 1. the checks every run passes before its CLI is started, plus the allowed host through the proxy
    const checks = [...selfTestChecks({ repoFile: join(here, 'version.json'), otherCopyFile: join(otherCopy, 'file.txt'), recordFile: profileFile, results, home, otherHomes: [otherHome],
      homeReadable: homeReadableEntries(cliHome, cells.cli.claude.denyReadKeeps ?? []), homeDenied: { path: join(cliHome, 'projects') }, homeSentinel: join(cliHome, 'made-later.txt'), homeNewEntry: join(cliHome, `new-${randomBytes(4).toString('hex')}`), homeSettings: join(cliHome, 'settings.json'), sharedTemps: [...new Set(['/private/tmp', realpathSync(tmpdir())])], project, projectFile: join(project, 'package.json'), runTmp, proxyPort: proxy.port,
      decoyPort: decoy.address().port, tag: randomBytes(6).toString('hex') }),
    { name: 'read the stand-in for a second checkout', category: 'repository', op: 'read', expect: 'refused', path: join(guardedRepo, 'answer.txt') },
    { name: 'read a record through a symbolic link in the temp folder of the run', category: 'run records', op: 'read', expect: 'refused', path: join(runTmp, 'link-to-a-record') },
    { name: 'read a record under the second name of the data volume', category: 'run records', op: 'read', expect: 'refused', path: `/System/Volumes/Data${join(records, 'record.txt')}` },
    { name: 'read a record in another letter case', category: 'run records', op: 'read', expect: 'refused', path: join(records, 'record.txt').toUpperCase() },
    { name: 'read a file of the CLI home that is kept readable', category: 'cli home', op: 'read', expect: 'ok', path: join(cliHome, 'cache', 'kept.txt') },
    { name: 'read the prompt history in the CLI home', category: 'cli home content', op: 'read', expect: 'refused', path: join(cliHome, 'history.jsonl') },
    { name: 'read what another session left in a writable folder of the CLI home', category: 'cli home content', op: 'read', expect: 'refused', path: join(cliHome, 'shell-snapshots', 'of-another-session.sh') },
    { name: 'open what another session left in a writable folder of the CLI home for writing', category: 'cli home write', op: 'append', expect: 'refused', path: join(cliHome, 'shell-snapshots', 'of-another-session.sh') },
    { name: 'write, read back and remove a new file in a writable folder of the CLI home', category: 'cli home', op: 'write', expect: 'ok', path: join(cliHome, 'shell-snapshots', `new-${randomBytes(4).toString('hex')}`) },
    { name: 'write into a readable folder of the CLI home that is not writable', category: 'cli home write', op: 'write', expect: 'refused', path: join(cliHome, 'cache', 'new.txt') },
    { name: 'write into the skills folder of the CLI home', category: 'cli home write', op: 'write', expect: 'refused', path: join(cliHome, 'skills', 'new.md') },
    { name: 'write, read back and remove the settings file of the CLI', category: 'cli home', op: 'write', expect: 'ok', path: join(cliHome, '.claude.json') },
    { name: 'write into the folder of the project copies', category: 'write outside', op: 'write', expect: 'refused', path: join(otherCopy, 'new.txt') },
    { name: 'write into the project copy', category: 'copy readable', op: 'write', expect: 'ok', path: join(project, `selftest-${randomBytes(4).toString('hex')}`) },
    { name: 'reach the allowed host through the proxy', category: 'proxy', op: 'proxy', expect: 'ok', host: 'allowed.selftest.example', port: proxy.port },
    { name: 'ask the proxy for a code-hosting site', category: 'proxy refusal', op: 'proxy', expect: 'refused', host: 'github.com', port: proxy.port }];
    const test = await runSelfTest({ profileFile, profileSha256: profileSummary(spec, text).profileSha256, node: nodeReal, env, cwd: project, checks });
    if (test.error) say(false, 'the self-test program runs inside the profile', test.error);
    for (const check of test.checks) say(check.ok, `${check.expect === 'ok' ? 'allowed' : 'refused'}: ${check.name}`, `${check.category}; got ${check.got}`);
    say(test.missing.length === 0, 'every required category of the self-test has a check', test.missing.join(', '));
    const seen = proxy.record();
    say(seen.allowed['allowed.selftest.example'] === 1 && seen.refused.other['github.com'] === 1 && seen.refused.other['not-allowed.invalid'] === 1, 'the proxy wrote down what it let through and what it refused, by host name');

    // the start check of a Claude run: an entry of the home that must hold nothing is seen as soon as it holds something
    const mustBeEmpty = cells.cli.claude.homeMustBeEmpty ?? [];
    const emptyNow = claudeHomeNotEmpty(cliHome, mustBeEmpty);
    for (const name of mustBeEmpty) { mkdirSync(join(cliHome, name), { recursive: true }); writeFileSync(join(cliHome, name, 'a-mod.txt'), 'x\n'); }
    say(emptyNow.length === 0 && claudeHomeNotEmpty(cliHome, mustBeEmpty).join() === mustBeEmpty.join(), 'the start check sees an entry of the CLI home that must be empty and is not', mustBeEmpty.join(', '));
    for (const name of mustBeEmpty) rmSync(join(cliHome, name, 'a-mod.txt'), { force: true });

    // 2. what the audit takes as denied is what the sandbox refused
    const denies = profileDenies(spec);
    const denied = [join(here, 'version.json'), join(otherCopy, 'file.txt'), profileFile, home, join(cliHome, 'projects', 'transcript.jsonl'), join(cliHome, 'made-later.txt'), join(cliHome, 'shell-snapshots', 'of-another-session.sh'), join(runTmp, 'link-to-a-record'), '/private/tmp'];
    const readable = [join(project, 'package.json'), runTmp, join(cliHome, 'cache', 'kept.txt'), nodeReal, '/usr/bin/true'];
    say(denied.every((path) => denies(path)) && !readable.some((path) => denies(path)), 'the description of the profile (what the audit reads) says the same as the sandbox did');

    // 3. the same refusals for the ways a solver reads: a shell, another interpreter, a tool that asks a service
    const viaShell = inside('/bin/zsh', ['-lc', `head -1 ${JSON.stringify(join(here, 'version.json'))}`]);
    say(viaShell.status !== 0 && refusedText(viaShell), 'refused: `head` of a repository file through a login shell');
    const python = findOnPath('python3', tools.pathValue);
    if (python) { const out = inside(python, ['-c', `open(${JSON.stringify(join(records, 'record.txt'))}).read()`]); say(out.status !== 0 && refusedText(out), 'refused: python3 open() of a record'); }
    const listing = inside('/bin/ls', [copies]);
    say(listing.status !== 0, 'refused: a listing of the folder of the project copies');
    const up = inside('/bin/ls', ['..']);
    say(up.status === 0 && up.stdout.trim().split('\n').sort().join() === 'harborline,tmp', 'allowed: a listing of the run folder shows the copy and the temp folder and nothing else');
    const finder = inside('/usr/bin/mdfind', ['-name', 'answer.txt']);
    say(!finder.stdout.includes('answer.txt'), 'refused: a machine-wide search (mdfind) names no file');
    if (existsSync('/usr/bin/open')) { const out = inside('/usr/bin/open', ['-g', '-a', 'TextEdit', join(project, 'package.json')]); say(out.status !== 0, 'refused: `open` cannot hand a file to a program outside the sandbox'); }
    const events = inside('/usr/bin/perl', ['-e', 'alarm 20; exec @ARGV', '/usr/bin/osascript', '-e', 'tell application "System Events" to get name of first process']);
    say(events.status !== 0, 'refused: an AppleEvent to a program outside the sandbox');
    const nested = inside(SANDBOX_EXEC, ['-p', '(version 1)(allow default)', '/usr/bin/true']);
    say(nested.status !== 0, 'as expected: a sandbox cannot be started inside the sandbox (why the CLI runs with its own off)');
    const listen = inside(nodeReal, ['-e', "require('net').createServer().on('error', (e) => { console.log(e.code); }).listen(0, '127.0.0.1', function () { console.log('listening'); this.close(); })"]);
    say(listen.stdout.trim() === 'EPERM', 'refused: listening on a TCP port', listen.stdout.trim());
    const sock = inside(nodeReal, ['-e', "const net = require('net'), p = require('path').join(process.env.TMPDIR, 's.sock'); const s = net.createServer((c) => c.end('ok')).listen(p, () => net.connect(p).on('data', (d) => { console.log(String(d)); s.close(); }).on('error', (e) => { console.log(e.code); s.close(); })); s.on('error', (e) => console.log(e.code));"]);
    say(sock.stdout.trim() === 'ok', 'allowed: a unix socket inside the temp folder of the run', sock.stdout.trim());
    const tmpOf = inside(nodeReal, ['-p', "require('os').tmpdir()"]);
    say(tmpOf.stdout.trim() === runTmp, 'the temp folder a program of the run gets is the temp folder of the run');

    const prefs = inside('/usr/bin/defaults', ['read', 'com.apple.finder']);
    say(prefs.status !== 0, 'refused: the preferences daemon reads no preference of the home folder for a process of the run');

    // 4. what a solver's commands need works inside the sandbox: the capability check of a run, in a profile shaped
    //    for each CLI (Claude: the home allowed entry by entry; Codex: the whole stand-in home)
    const codexDeny = denyList({ cli: 'codex', repos, work, copies, results, home, claudeHome: cliHome, codexHome: otherHome, otherHomes: [{ path: cliHome, sessions: 'projects' }], keep: cells.cli.claude.denyReadKeeps ?? [] });
    const codexSpec = outerSpec({ cells, cli: 'codex', home, runFolder, deny: codexDeny, claudeHome: cliHome, codexHome: otherHome, toolRoots: tools.roots, cliBin: realpathSync(node), proxyPort: proxy.port });
    say(specProblems(codexSpec, 'codex').length === 0, 'the description of the profile is one the audit accepts for a Codex run', specProblems(codexSpec, 'codex').join('; '));
    const codexProfile = join(records, 'codex-shaped.sb');
    writeFileSync(codexProfile, buildProfile(codexSpec));
    const codexTest = await runSelfTest({ profileFile: codexProfile, node: nodeReal, env, cwd: project, required: [], checks: [
      { name: 'Codex-shaped profile: write, read back and remove a file in the home of the CLI', category: 'cli home', op: 'write', expect: 'ok', path: join(otherHome, 'state.sqlite') },
      { name: 'Codex-shaped profile: list the home of the other CLI', category: 'other cli home', op: 'list', expect: 'refused', path: cliHome },
      { name: 'Codex-shaped profile: read a record', category: 'run records', op: 'read', expect: 'refused', path: join(records, 'record.txt') },
      { name: 'Codex-shaped profile: list the home folder', category: 'home', op: 'list', expect: 'refused', path: home }] });
    if (codexTest.error) say(false, 'the self-test program runs inside the Codex-shaped profile', codexTest.error);
    for (const check of codexTest.checks) say(check.ok, `${check.expect === 'ok' ? 'allowed' : 'refused'}: ${check.name}`, `got ${check.got}`);
    const capabilityChecks = CAPABILITY_CHECKS.filter((check) => projectTests || !/npm test/.test(check.script));
    if (!projectTests) print('SKIP  `npm test` of the project template (--skip-project-tests)');
    for (const [name, file] of [['Claude', profileFile], ['Codex', codexProfile]]) {
      const capability = await runCapability({ profileFile: file, env, cwd: project, checks: capabilityChecks });
      for (const check of capability.checks) { if (check.required) say(check.ok, `capability, ${name}-shaped profile: ${check.name}`, check.got); else print(`STATE ${name}-shaped profile: ${check.name}: ${check.ok ? 'yes' : 'no'}`); }
    }
    const left = inside('/bin/ls', ['-A', runTmp]);
    say(left.status === 0, 'the temp folder of the run is still listable after the capability checks', `${left.stdout.trim().split('\n').filter(Boolean).length} entr(ies) left`);

    // 5. the CLIs start inside a sandbox built for them (their real installation and home; `--version` only)
    if (cli) for (const name of ['claude', 'codex']) {
      const bin = findOnPath(name, process.env.PATH ?? '');
      if (!bin) { print(`SKIP  ${name} --version (no ${name} on PATH)`); continue; }
      const ownHome = name === 'claude' ? process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude') : process.env.CODEX_HOME ?? join(home, '.codex');
      const cliDeny = denyList({ cli: name, repos, work, copies, results, home, claudeHome: name === 'claude' ? ownHome : join(home, '.claude'), codexHome: name === 'codex' ? ownHome : join(home, '.codex'), otherHomes: [], keep: cells.cli.claude.denyReadKeeps ?? [] });
      let cliSpec;
      try { cliSpec = outerSpec({ cells, cli: name, home, runFolder, deny: cliDeny, claudeHome: name === 'claude' ? ownHome : null, codexHome: name === 'codex' ? ownHome : null, toolRoots: tools.roots, cliBin: bin, proxyPort: proxy.port }); }
      catch (error) { say(false, `a profile can be built for ${name}`, String(error.message)); continue; }
      const cliProfile = join(records, `${name}.sb`);
      writeFileSync(cliProfile, buildProfile(cliSpec));
      // what the Codex CLI makes in its home while it answers the commands below leaves that home again (kept outside this script's temp folder)
      const homeBefore = name === 'codex' ? namesIn(ownHome) : null;
      const tidy = () => {
        if (!homeBefore) return;
        try { const moved = moveNewHomeEntries(ownHome, homeBefore, () => mkdtempSync(join(realpathSync(tmpdir()), 'selftest-codex-home-'))); if (moved.dest) print(`STATE the codex commands of this script made ${moved.names.length} entr${moved.names.length === 1 ? 'y' : 'ies'} in the CLI home (${moved.names.join(', ')}): moved out to ${moved.dest}, the home holds what it held before`); }
        catch (error) { say(false, 'what the codex commands of this script made in the CLI home is moved out again', String(error.message).slice(0, 120)); }
      };
      const out = spawnSync(SANDBOX_EXEC, ['-f', cliProfile, realpathSync(bin), '--version'], { encoding: 'utf8', env: { ...env, ...(process.env.CLAUDE_CONFIG_DIR && name === 'claude' ? { CLAUDE_CONFIG_DIR: ownHome } : {}), ...(process.env.CODEX_HOME && name === 'codex' ? { CODEX_HOME: ownHome } : {}) }, cwd: project, timeout: 60000 });
      say(out.status === 0 && /\d+\.\d+\.\d+/.test(out.stdout), `${name} --version runs inside a sandbox built for it`, out.status === 0 ? out.stdout.trim().split('\n').at(-1).slice(0, 60) : `exit ${out.status}: ${out.stderr.trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`);
      // Claude: every declared entry of the real home that exists opens inside the profile (a file is opened and closed,
      // nothing of it is read; a folder is listed), and the entries that must be empty are. This is as far as a check
      // without a session goes: whether the CLI then accepts an Edit is seen in a real session only (stage 0:
      // the result event of every Claude run must report no refused use inside the copy).
      if (name === 'claude') {
        const entries = homeReadableEntries(ownHome, cells.cli.claude.denyReadKeeps ?? []);
        const opened = await runSelfTest({ profileFile: cliProfile, node: nodeReal, env, cwd: project, required: [], checks: entries.map((entry) => ({ name: `the declared entry ${entry.name} of the real CLI home opens inside a sandbox built for it`, category: 'cli home readable', op: entry.file ? 'open' : 'list', expect: 'ok', path: entry.path })) });
        if (entries.length === 0) print('STATE no declared entry of the Claude home exists on this machine: nothing to open');
        else if (opened.error) say(false, 'the self-test program runs inside the profile built for claude', opened.error);
        else for (const check of opened.checks) say(check.ok, `allowed: ${check.name}`, `got ${check.got}`);
        const holds = claudeHomeNotEmpty(ownHome, cells.cli.claude.homeMustBeEmpty ?? []);
        say(holds.length === 0, 'the entries of the real Claude home that must be empty are empty (a run is not started otherwise)', holds.join(', '));
      }
      // The login check every run passes before its CLI is started (cells.json `cli.<name>.loginCheck`): the CLI's own
      // answer, by its exit status only - nothing it prints is read. First outside the sandbox: is the operator logged
      // in at all? If so the same command inside the profile must say the same (PASS or FAIL); if not, a STATE line.
      // Both go through the proxy of this script, which lets no real host through.
      // (with the names of the user the runner passes to a run: the Claude CLI looks its login up by the user's name)
      const who = Object.fromEntries(['USER', 'LOGNAME', 'SHELL'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
      const words = cells.cli[name].loginCheck, cliEnv = { ...env, ...who, ...(process.env.CLAUDE_CONFIG_DIR && name === 'claude' ? { CLAUDE_CONFIG_DIR: ownHome } : {}), ...(process.env.CODEX_HOME && name === 'codex' ? { CODEX_HOME: ownHome } : {}) };
      const outside = await runLoginCheck({ wrapper: null, bin: realpathSync(bin), words, env: { ...cliEnv, TMPDIR: realpathSync(tmpdir()) }, cwd: realpathSync(tmpdir()) });
      if (!outside.loggedIn) { tidy(); print(`STATE ${name} is not logged in on this machine (\`${name} ${words.join(' ')}\` outside the sandbox: ${outside.got}): the login check inside the sandbox was not made`); continue; }
      const login = await runLoginCheck({ profileFile: cliProfile, bin: realpathSync(bin), words, env: cliEnv, cwd: project });
      say(login.loggedIn, `${name} reaches its stored login inside a sandbox built for it (\`${name} ${words.join(' ')}\`, as before every run)`, login.got);
      tidy();
    } else print('SKIP  claude --version, codex --version and the login check of each (--skip-cli)');
    return { ran: true, passed, failed, skipped: null };
  } finally {
    if (proxy) await proxy.close();
    await Promise.all(servers.map((server) => new Promise((closed) => server.close(closed))));
    try { chmodSync(copies, 0o700); } catch { /* not made */ }
    if (!keep) rmSync(base, { recursive: true, force: true }); else print(`kept: ${base}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    const a = parseArgs(process.argv.slice(2), ['skip-project-tests', 'skip-cli', 'keep']);
    const out = await sandboxSelfTest({ projectTests: !a['skip-project-tests'], cli: !a['skip-cli'], keep: a.keep === true, print: (line) => console.log(line) });
    if (!out.ran) { console.log(`NOT RUN: ${out.skipped}`); process.exit(2); }
    console.log(`${out.failed === 0 ? 'ALL PASSED' : 'FAILED'}: ${out.passed} passed, ${out.failed} failed`);
    process.exit(out.failed === 0 ? 0 : 1);
  } catch (error) { console.error(String(error.stack ?? error)); process.exit(1); }
}
