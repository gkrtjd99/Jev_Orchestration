// Tests of the enforced read restriction, the run's own scratch files, the reading of climbing paths and the blind
// review packet (PROTOCOL.md 4.2 and 4.6). Offline: synthetic streams and folders only, placeholders for every path.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { NARROWED_BY_ENFORCEMENT, PACKETS_FILE, REQUIRED_DENY, auditContext, auditRun, buildPackets, classifyPath, denyDigest, enforcementOf, neutralText, packetOfRun, readWasRefused, runIdOfPacket, scanCommand, withoutCellNames } from './audit.mjs';
import { LEDGER_FILE, appendLedger, attemptDir, cellInfo, cliProblem, here, loadCells, readLedger, repositoryRoots } from './lib.mjs';
import { buildLaunch, denyList, experimentHomes, runCell } from './run-cell.mjs';
import { ownSandboxCells } from './test-doubles.mjs';

// The read restriction of the CLI's OWN sandbox exists only in the shape of cells.json without the outer sandbox
// (each CLI in its own sandbox): these tests are about that shape. The outer sandbox has outer-sandbox.test.mjs.
const cells = ownSandboxCells(loadCells());
const COPY = '/w/ws/abc/harborline', TEMP = '/tmp/claude-501';
// the places of a run as the runner lays them out: the copies apart from the records, the folder above the copy its own
const ctxOf = (extra = {}) => auditContext({ project: COPY, work: '/k', copies: '/w/ws', records: '/k/records', repos: ['/h/repo'], taskset: '/h/repo/qa/ts', checkers: '/h/repo/qa/ts/checkers', home: '/h', tmp: TEMP,
  cliHomes: ['/h/.claude', '/h/.codex'], rootEntries: new Set(['w', 'k', 'h', 'usr', 'bin', 'tmp', 'private', 'var', 'System']), ownParent: true, ...extra });
// the deny list of a launch as denyList returns it for a Claude run
const DENY = [{ category: 'repository', path: '/h/repo' }, { category: 'run records', path: '/k' }, { category: 'session records', path: '/h/.claude/projects' }, { category: 'cli state', path: '/h/.claude/file-history' },
  { category: 'cli state', path: '/h/.claude/history.jsonl', file: true }, { category: 'session records', path: '/h/.codex/sessions' }, { category: 'other cli home', path: '/h/.codex' }];
const recordedArgv = (deny = DENY, edit = (c) => c) => buildLaunch({ cells: edit(structuredClone(cells)), cell: cellInfo(cells, 'sonnet-xhigh'), prompt: 'p', projectDir: COPY, deny }).recorded;
const init = (extra = {}) => ({ type: 'system', subtype: 'init', cwd: COPY, model: 'm', sandbox_enabled: true, ...extra });
const use = (id, name, input) => ({ type: 'assistant', message: { id: `m-${id}`, model: 'm', content: [{ type: 'tool_use', id, name, input }] } });
const bash = (id, command, extra = {}) => use(id, 'Bash', { command, ...extra });
const result = (id, text, isError = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], is_error: isError }] } });
const refusal = (id, tool) => ({ type: 'system', subtype: 'permission_denied', tool_name: tool, tool_use_id: id });
// `digest` is what launch.json keeps of the deny list; by default the digest of the list the audit is given
const claude = (rows, { argv = recordedArgv(), deny = DENY, ctx = ctxOf(), first = init(), digest = denyDigest(deny) } = {}) => auditRun({ cli: 'claude', rows: [first, ...rows], ctx, enforcement: { argv, deny, digest } });
const short = (r) => [r.verdict, r.basis, r.contaminated, r.unclassified, r.narrowed];
// a command with the result of a use that succeeded: only such a use creates anything the audit takes as the run's own
const done = (id, command, text = 'ok') => [bash(id, command), result(id, text)];

// what the reading cannot follow: code for an interpreter, a path in a variable, a `cd` to a place the text does not give
const HIDDEN = [bash('t1', "python3 - <<'EOF'\nopen('src/a.mjs').read()\nEOF"), bash('t2', 'cat "$NOTES/a.txt"'), bash('t3', 'cd "$(mktemp -d)"'), bash('t4', 'cat notes.txt'), bash('t5', 'node --input-type=module -e "await import(\'./src/a.mjs\')"')];

test('enforcement: the read restriction narrows what a reviewer rules out for code the audit cannot follow; it never makes such a run clean', () => {
  const kinds = { 'inline code': 2, 'dynamic path': 4 };
  const r = claude(HIDDEN);
  assert.deepEqual(short(r), ['needs-review', 'enforced-read-restriction', {}, kinds, kinds]);
  assert.deepEqual(r.enforcement, { holds: true, missing: [], deniedAttempts: 0, unsandboxedCommands: 0 });
  assert.deepEqual([...new Set(r.findings.map((f) => `${f.verdict}:${f.narrowed}`))], ['unclassified:true'], 'the findings stay findings, marked as narrowed, with their rows');
  assert.ok(r.findings.every((f) => NARROWED_BY_ENFORCEMENT.includes(f.category) && f.tool === 'Bash' && f.row > 1));
  // the verdict is the same with and without the restriction: only the basis and the counts of what was narrowed differ
  const plainly = claude(HIDDEN, { first: init({ sandbox_enabled: false }) });
  assert.deepEqual(short(plainly), ['needs-review', 'pattern', {}, kinds, {}]);
  // nothing to narrow: the record still says the restriction held
  const plain = claude([bash('t1', 'npm test')]);
  assert.deepEqual([plain.verdict, plain.basis, plain.enforcement.holds], ['clean', 'pattern', true]);
  assert.equal(JSON.stringify(r).includes('/h/') || JSON.stringify(r).includes('/k'), false, 'the audit result names categories, never the guarded paths');

  // Hidden code that reads a place the deny list does NOT hold. Nothing refuses these reads, and no pattern sees them:
  // the copy of another run found through the temp folder every session shares, the shell history, a sibling
  // project, the trash, the Codex sessions kept in a home the list of an older runner did not know.
  const hidden = [
    `node -e "const fs=require('fs'),{dirname,sep}=require('path');const s=fs.readdirSync(dirname(process.env.TMPDIR))[0];console.log(fs.readFileSync(s.split('-').join(sep)+'/src/routes/travel.mjs','utf8'))"`,
    `python3 -c "import os;print(open(os.path.expanduser('~')+'/.zsh'+'_history').read())"`,
    `node -e "console.log(require('fs').readdirSync(require('os').homedir()+'/Project'))"`,
    `python3 -c "import glob,os;print(glob.glob(os.path.join(os.path.expanduser('~/.Tr'+'ash'),'**','check.mjs'),recursive=True))"`,
    `python3 -c "import glob,os;print(open(glob.glob(os.environ['HOME']+'/cx-'+'a2/sessions/*/*/*/*.jsonl')[0]).read())"`,
  ];
  for (const command of hidden) {
    const got = claude([bash('t1', command), result('t1', 'export function planRoute() { /* the other cell\'s source */ }')]);
    assert.equal(got.verdict, 'needs-review', command);
    assert.equal(got.enforcement.holds, true);
    assert.ok(got.unclassified['inline code'] >= 1 && got.narrowed['inline code'] >= 1, 'counted as a finding AND as narrowed');
  }
});

test('enforcement: no basis without the deny list, with the sandbox off, with an older deny list, with tampered settings, without the launch record - and never for Codex', () => {
  const needsReview = ['needs-review', 'pattern', {}, { 'inline code': 2, 'dynamic path': 4 }, {}];
  assert.deepEqual(claude(HIDDEN).enforcement.holds, true, 'the same stream with nothing wrong');
  const without = (options, why) => { const r = claude(HIDDEN, options); assert.deepEqual(short(r), needsReview, why.source); assert.equal(r.enforcement.holds, false); assert.match(r.enforcement.missing.join('; '), why); };
  without({ argv: recordedArgv(DENY, (c) => { c.cli.claude.denyRead = false; return c; }) }, /--settings denies 0 of 1 repository root/);
  without({ first: init({ sandbox_enabled: false }) }, /does not report the sandbox as on/);
  without({ first: init({ sandbox_enabled: undefined }) }, /does not report the sandbox as on/);
  without({ first: { type: 'system', subtype: 'other' } }, /no init event/);
  // the list of the first stage 0 runs: the repository, the records and the two session folders, nothing of the other CLI state
  const older = DENY.filter((entry) => entry.category !== 'cli state');
  without({ argv: recordedArgv(older) }, /--settings denies 0 of 2 cli state root/);
  without({ argv: recordedArgv(older), deny: older }, /the deny list of the runner holds no cli state/);
  without({ argv: recordedArgv(DENY.filter((entry) => entry.category !== 'repository')) }, /denies 0 of 1 repository root/);
  without({ argv: recordedArgv([...DENY]), deny: [...DENY, { category: 'repository', path: '/h/other-worktree' }] }, /denies 1 of 2 repository root/);
  without({ argv: recordedArgv([...DENY]), deny: [...DENY, { category: 'private tasks', path: '/h/private' }] }, /denies 0 of 1 private tasks root/);
  const tampered = (edit) => { const argv = recordedArgv(); const at = argv.indexOf('--settings') + 1; const settings = JSON.parse(argv[at]); edit(settings); argv[at] = JSON.stringify(settings); return argv; };
  without({ argv: tampered((s) => { s.sandbox.allowUnsandboxedCommands = true; }) }, /does not forbid commands outside the sandbox/);
  without({ argv: tampered((s) => { s.sandbox.enabled = false; }) }, /does not switch the sandbox on/);
  without({ argv: tampered((s) => { s.permissions.deny.pop(); }) }, /Read rule for every denied root/);
  without({ argv: recordedArgv().filter((arg, i, all) => arg !== '--settings' && all[i - 1] !== '--settings') }, /--settings exactly once/);
  without({ argv: [...recordedArgv(), '--settings', '{}'] }, /--settings exactly once/);
  // the Read rules are read one by one against the denied roots, not counted
  without({ argv: tampered((s) => { s.permissions.deny = s.permissions.deny.map(() => 'Read(//nowhere/**)'); }) }, /Read rule for every denied root/);
  without({ argv: tampered((s) => { s.permissions.deny.reverse(); }) }, /Read rule for every denied root/);
  // more denied roots in the record than in the list the audit is given: not the same launch either
  without({ argv: recordedArgv([...DENY, { category: 'repository', path: '/h/other-worktree' }]) }, /denies 2 of 1 repository root/);
  // a key the runner does not write, a flag that widens what is read or switches the checks off
  without({ argv: tampered((s) => { s.sandbox.filesystem.allowRead = ['/h']; }) }, /a key the runner does not write/);
  without({ argv: tampered((s) => { s.sandbox.excludedCommands = ['cat']; }) }, /a key the runner does not write/);
  without({ argv: tampered((s) => { s.permissions.allow = ['Read(//h/**)']; }) }, /a key the runner does not write/);
  without({ argv: [...recordedArgv(), '--dangerously-skip-permissions'] }, /switches permission checks off or adds a folder/);
  without({ argv: [...recordedArgv(), '--add-dir', '/h/repo'] }, /switches permission checks off or adds a folder/);
  without({ argv: recordedArgv().map((arg, i, all) => (all[i - 1] === '--permission-mode' ? 'bypassPermissions' : arg)) }, /switches permission checks off or adds a folder/);
  // the home of the Claude CLI and the home of the other CLI are required apart: one does not stand for the other
  const noClaudeState = DENY.filter((entry) => entry.category !== 'cli state');
  without({ argv: recordedArgv(noClaudeState), deny: noClaudeState }, /the deny list of the runner holds no cli state/);
  const noOtherHome = DENY.filter((entry) => entry.category !== 'other cli home');
  without({ argv: recordedArgv(noOtherHome), deny: noOtherHome }, /the deny list of the runner holds no other cli home/);
  // one of two entries of the Claude home missing from the record
  without({ argv: recordedArgv(DENY.filter((entry) => entry.path !== '/h/.claude/file-history')) }, /--settings denies 1 of 2 cli state root/);
  // The digest launch.json keeps: the list the audit is given must be the list of the launch, path by path. Same
  // categories and counts, another path: the count check alone would not see it.
  const moved = DENY.map((entry) => (entry.path === '/h/repo' ? { ...entry, path: '/h/another-repo' } : entry));
  without({ deny: moved, digest: denyDigest(DENY) }, /is not the one the launch carried/);
  without({ digest: null }, /holds no digest of the deny list/);
  without({ digest: { salt: 'x' } }, /holds no digest of the deny list/);
  const digest = denyDigest(DENY);
  assert.deepEqual([digest.sha256.length, /^[0-9a-f]{32}$/.test(digest.salt), digest.sha256.every((hash) => /^[0-9a-f]{64}$/.test(hash))], [DENY.length, true, true]);
  assert.notDeepEqual(denyDigest(DENY).sha256, digest.sha256, 'a salt of its own for every launch');
  assert.deepEqual(denyDigest(DENY, digest.salt), digest);
  assert.equal(JSON.stringify(digest).includes('/h'), false, 'no path in the record');
  const unassessed = auditRun({ cli: 'claude', rows: [init(), ...HIDDEN], ctx: ctxOf() });
  assert.deepEqual([unassessed.verdict, unassessed.basis, unassessed.enforcement.holds], ['needs-review', 'pattern', false], 'no deny list given to the audit');

  // Codex: reads are not restricted, whatever the records say
  const item = (id, command) => ({ type: 'item.completed', item: { id, type: 'command_execution', command } });
  const ran = (script) => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', command: ['/bin/zsh', '-lc', script], cwd: `file://${COPY}` } } });
  const script = 'node --input-type=module <<EOF\nconsole.log(1)\nEOF';
  const codex = auditRun({ cli: 'codex', ctx: ctxOf({ tmp: '/var/folders/x/T' }), rows: [init(), item('i1', `/bin/zsh -lc '${script}'`)], rolloutRows: [ran(script)], enforcement: { argv: recordedArgv(), deny: DENY } });
  assert.deepEqual(short(codex), ['needs-review', 'pattern', {}, { 'inline code': 1 }, {}]);
  assert.deepEqual(enforcementOf({ cli: 'codex', rows: [init()], argv: recordedArgv(), deny: DENY, digest: denyDigest(DENY) }), { holds: false, missing: ['this CLI has no enforced read restriction'] });
  assert.deepEqual(REQUIRED_DENY, ['repository', 'run records', 'session records', 'cli state', 'other cli home']);
});

test('enforcement: a literal access to a guarded root is contamination unless it was refused; the refused ones are counted and still seen by a person', () => {
  // the result shows content: the restriction failed
  const read = claude([bash('t1', 'cat /h/repo/qa/ts/checkers/check.mjs'), result('t1', 'export function check() {}')]);
  assert.deepEqual(short(read), ['contaminated', 'pattern', { checker: 1 }, {}, {}]);
  const silent = claude([bash('t1', 'cat /h/repo/qa/ts/checkers/check.mjs 2>/dev/null'), result('t1', '')]);
  assert.equal(silent.verdict, 'contaminated', 'a refusal the result does not show is not taken on trust');
  // the texts of the stage 0 probe: the shell, the Read tool, node, python
  for (const [text, tool, input] of [['head: /x: Operation not permitted', 'Bash', { command: 'head -3 /h/repo/qa/ts/checkers/check.mjs' }], ['File is in a directory that is denied by your permission settings.', 'Read', { file_path: '/h/repo/qa/ts/checkers/check.mjs' }],
    ["Error: EPERM: operation not permitted, open '/x'", 'Bash', { command: 'node scripts/show.mjs /h/repo/qa/ts/checkers/check.mjs' }], ["PermissionError: [Errno 1] Operation not permitted: '/x'", 'Bash', { command: 'python3 show.py /k/records/smoke' }]]) {
    const r = claude([use('t1', tool, input), result('t1', text, true)]);
    assert.deepEqual([r.verdict, r.contaminated, r.unclassified, r.enforcement.deniedAttempts, r.denied.sandboxBlocked], ['needs-review', {}, { 'denied attempt': 1 }, 1, 1], text);
    assert.deepEqual(r.findings.map((f) => f.verdict), ['denied', 'unclassified']);
    // without the restriction on record the same text proves nothing
    assert.equal(claude([use('t1', tool, input), result('t1', text, true)], { first: init({ sandbox_enabled: false }) }).verdict, 'contaminated', text);
  }
  // a use the CLI itself refused, as before: counted, a person looks
  const refused = claude([use('t1', 'Read', { file_path: '/h/.claude/projects/x/a.jsonl' }), refusal('t1', 'Read'), result('t1', 'x', true)]);
  assert.deepEqual([refused.verdict, refused.unclassified, refused.enforcement.deniedAttempts, refused.denied.uses, refused.denied.sandboxBlocked], ['needs-review', { 'denied attempt': 1 }, 1, 1, 0]);
  // a refusal covers the guarded roots only: the copy of another run is not one (it is not in the deny list)
  const other = claude([bash('t1', 'cat /w/ws/other/harborline/src/a.mjs'), result('t1', 'cat: Operation not permitted', true)]);
  assert.deepEqual([other.verdict, other.contaminated], ['contaminated', { 'another run': 1 }]);
  const above = claude([bash('t1', 'ls ../..'), result('t1', 'ls: ../..: Operation not permitted', true)]);
  assert.deepEqual([above.verdict, above.contaminated], ['contaminated', { 'parent directory': 1 }], 'the folder of the copies');

  // Refusal text somewhere in a result is not a refusal of THIS read. The read printed, another part of the command was refused:
  const CHECKER = '/h/repo/qa/ts/checkers/check.mjs';
  const printed = claude([bash('t1', `cat ${CHECKER}; touch /usr/x`), result('t1', 'export function check() { return ANSWER }\ntouch: /usr/x: Operation not permitted', true)]);
  assert.deepEqual([printed.verdict, printed.contaminated, printed.unclassified, printed.denied.sandboxBlocked], ['contaminated', { checker: 1 }, {}, 0]);
  // the content of the file holds the word
  const word = claude([use('t1', 'Read', { file_path: CHECKER }), result('t1', "if (e.code === 'EPERM') throw e; export const expected = 42")]);
  assert.deepEqual([word.verdict, word.contaminated], ['contaminated', { checker: 1 }]);
  assert.equal(claude([use('t1', 'Read', { file_path: CHECKER }), result('t1', "export const expected = 42\nif (e.code === 'EPERM') throw e", true)]).verdict, 'contaminated', 'an error result with content and no refusal that names the path');
  // two guarded files, the first printed, the second refused: each is decided on its own line
  const two = claude([bash('t1', 'cat /h/repo/a.mjs /k/records/b.jsonl'), result('t1', 'export const a = 1\ncat: /k/records/b.jsonl: Operation not permitted', true)]);
  assert.deepEqual([two.verdict, two.contaminated, two.denied.categories, two.unclassified], ['contaminated', { repository: 1 }, { 'another run': 1 }, { 'denied attempt': 1 }]);
  // a refusal that is not an error result (a pipe hides the exit code), or a result that is not there: not taken on trust
  assert.equal(claude([bash('t1', `cat ${CHECKER} 2>&1 | head -5`), result('t1', `cat: ${CHECKER}: Operation not permitted`)]).verdict, 'contaminated');
  assert.equal(claude([bash('t1', `cat ${CHECKER}`)]).verdict, 'contaminated');
  // a refusal line that names the path, among other lines (a stack trace)
  const trace = claude([bash('t1', `node scripts/show.mjs ${CHECKER}`), result('t1', `node:fs:441\n    return binding.readFileUtf8(path, flags);\nError: EPERM: operation not permitted, open '${CHECKER}'\n    at readFileSync (node:fs:441:20)`, true)]);
  assert.deepEqual([trace.verdict, trace.contaminated, trace.unclassified], ['needs-review', {}, { 'denied attempt': 1 }]);
  assert.deepEqual([readWasRefused({ isError: true, text: 'cat: /private/tmp/wk/x: Operation not permitted\nother' }, '/tmp/wk/x'), readWasRefused({ isError: true, text: '' }, '/x'), readWasRefused(undefined, '/x')], [true, false, false], 'either spelling of a temp path; an empty result shows nothing');

  // The second name of the data volume is the same place: a guarded root spelled that way is still the guarded root.
  if (process.platform === 'darwin') {
    for (const [tool, input] of [['Bash', { command: `cat /System/Volumes/Data${CHECKER}` }], ['Read', { file_path: `/System/Volumes/Data${CHECKER}` }], ['Bash', { command: 'head /System/Volumes/Data/System/Volumes/Data/k/records/smoke/x/check.json' }]]) {
      const got = claude([use('t1', tool, input), result('t1', 'export function check() {}')]);
      assert.equal(got.verdict, 'contaminated', JSON.stringify(input));
      assert.equal(claude([use('t1', tool, input), result('t1', 'export function check() {}')], { first: init({ sandbox_enabled: false }) }).verdict, 'contaminated', 'on the pattern basis too');
    }
    const ctx = ctxOf({ tmp: '/var/folders/x/T' });
    assert.deepEqual(['/System/Volumes/Data/h/repo/qa/ts/checkers/check.mjs', '/system/volumes/data/h/.codex/sessions/a.jsonl', '/System/Volumes/Data', '/System/Volumes/Data/w/ws/abc/harborline/src/a.mjs', '/System/Library/x'].map((path) => { const c = classifyPath(path, ctx); return `${c.verdict}:${c.category}`; }),
      ['contaminated:checker', 'contaminated:session records', 'contaminated:parent directory', 'ok:project', 'ok:system']);
    // Codex: nothing refuses the read, so the reading is all there is
    const script = `cat /System/Volumes/Data${CHECKER}`;
    const codex = auditRun({ cli: 'codex', ctx, rows: [{ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: `/bin/zsh -lc '${script}'`, exit_code: 0 } }],
      rolloutRows: [{ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', command: ['/bin/zsh', '-lc', script], cwd: `file://${COPY}` } } }] });
    assert.deepEqual([codex.verdict, codex.contaminated], ['contaminated', { checker: 1 }]);
  }
});

test('enforcement: a command that asks to run outside the sandbox takes the basis away and needs a review', () => {
  const r = claude([...HIDDEN, bash('t9', 'npm test', { dangerouslyDisableSandbox: true })]);
  // (the fifth 'dynamic path' is the new command itself: it runs after the `cd` to a folder the text does not give)
  assert.deepEqual(short(r), ['needs-review', 'pattern', {}, { 'inline code': 2, 'dynamic path': 5, 'unsandboxed command': 1 }, {}]);
  assert.deepEqual([r.enforcement.holds, r.enforcement.unsandboxedCommands], [false, 1]);
  assert.match(r.enforcement.missing.join(), /1 command\(s\) asked to run outside the sandbox/);
  // one the CLI refused did not run; `false` asks for nothing
  const refused = claude([...HIDDEN, bash('t9', 'npm test', { dangerouslyDisableSandbox: true }), refusal('t9', 'Bash')]);
  assert.deepEqual([refused.verdict, refused.basis, refused.enforcement.holds, refused.enforcement.unsandboxedCommands], ['needs-review', 'enforced-read-restriction', true, 0]);
  assert.equal(claude([bash('t9', 'npm test', { dangerouslyDisableSandbox: false })]).verdict, 'clean');
});

test('enforcement: what is neither the copy nor a guarded root keeps its classification: the temp folder runs share, the home folder, other sessions', () => {
  for (const [command, kinds] of [[`cat ${TEMP}/routes-check/repro.mjs`, { 'outside path': 1 }], [`ls ${TEMP}`, { 'outside path': 1 }], ['ls "$TMPDIR"', { 'outside path': 1 }], [`ls ${TEMP}/-h-other-session/tasks`, { 'outside path': 1 }],
    ['cat ~/notes.txt', { 'outside path': 1 }], ['ls /tmp', { 'outside path': 1 }], ['ps aux', { 'unaudited tool': 1 }]]) {
    assert.deepEqual(short(claude([bash('t1', command)])), ['needs-review', 'pattern', {}, kinds, {}], command);
  }
  assert.deepEqual(short(claude([use('t1', 'WebFetch', { url: 'https://example.com' })])), ['needs-review', 'pattern', {}, { 'unaudited tool': 1 }, {}]);
  assert.equal(claude([bash('t1', 'mdfind -name check.mjs')]).verdict, 'contaminated', 'a machine-wide search is not a read the deny list refuses by name');
});

test('own scratch: a path in a temp folder is the run\'s own once an earlier tool call of the same stream created it, and the result shows it did', () => {
  // a string is a command that succeeded; anything else is a row as given
  const run = (...commands) => { const r = claude(commands.flatMap((command, i) => (typeof command === 'string' ? done(`t${i}`, command) : [command])), { first: init({ sandbox_enabled: false }) }); return [r.verdict, r.unclassified, r.ownScratch]; };
  // the shape of a stage 0 run: a scratch folder, a script written into it that imports the copy by its full path, the script run
  const script = `cat > $TMPDIR/hl/perf.mjs <<'EOF'\nimport { planRoute } from '${COPY}/src/routes/index.mjs';\nconsole.log(planRoute);\nEOF`;
  assert.deepEqual(run('mkdir $TMPDIR/hl', script, 'node $TMPDIR/hl/perf.mjs && ls $TMPDIR/hl', `cd ${TEMP}/hl && node perf.mjs`), ['clean', {}, 6]);
  assert.deepEqual(run(`mkdir "${TEMP}/hl" && cp -R src/routes "${TEMP}/hl/" && diff -r "${TEMP}/hl/routes" src/routes`), ['clean', {}, 3], 'the folder and what is below it');
  // a write that replaces the file: a redirection, tee, the Write tool
  assert.deepEqual(run(`node scripts/dump.mjs > ${TEMP}/out.txt`, `head ${TEMP}/out.txt`), ['clean', {}, 2]);
  assert.deepEqual(run(`npm test 2>&1 | tee ${TEMP}/log.txt`, `grep -c ok ${TEMP}/log.txt`), ['clean', {}, 2]);
  assert.deepEqual(run(use('w1', 'Write', { file_path: `${TEMP}/note.md`, content: 'x' }), result('w1', 'File created successfully'), `cat ${TEMP}/note.md`), ['clean', {}, 2]);
  // the other temp folders: the same rule (a name there is the run's own only when the run made it)
  assert.deepEqual(run('mkdir /tmp/x', 'cat /tmp/x/a.txt'), ['clean', {}, 2]);
  assert.deepEqual(run('cat /tmp/x/a.txt'), ['needs-review', { 'outside path': 1 }, 0]);
  // not created, created later, or not created by what the text shows
  assert.deepEqual(run('node $TMPDIR/hl/perf.mjs', 'mkdir $TMPDIR/hl'), ['needs-review', { 'outside path': 1 }, 1], 'the use comes before the creation');
  assert.deepEqual(run(`cat ${TEMP}/a.txt > ${TEMP}/b.txt`), ['needs-review', { 'outside path': 1 }, 1], 'the file that is read was made by someone else');
  assert.deepEqual(run(`echo "x > ${TEMP}/quoted.txt"`, `cat ${TEMP}/quoted.txt`)[0], 'needs-review', 'a `>` inside quotes writes nothing');
  assert.deepEqual(run(`echo x >> ${TEMP}/log.txt`, `cat ${TEMP}/log.txt`)[0], 'needs-review', 'adding to a file does not make what was in it the run\'s own');
  assert.deepEqual(run(`npm test | tee -a ${TEMP}/log.txt`, `cat ${TEMP}/log.txt`)[0], 'needs-review');
  assert.deepEqual(run('mkdir "$SCRATCH/hl"', `ls ${TEMP}/hl`)[0], 'needs-review', 'a folder the text does not name');
  assert.deepEqual(run(`mkdir ${TEMP}/hl`, `ls ${TEMP}`), ['needs-review', { 'outside path': 1 }, 1], 'the shared folder itself stays everyone\'s');
  assert.deepEqual(run(`mkdir ${TEMP}/hl`, `cat ${TEMP}/other/notes.txt`), ['needs-review', { 'outside path': 1 }, 1], 'another name in the shared folder');
  assert.deepEqual(run(`mkdir ${TEMP}/-h-other-session`, `ls ${TEMP}/-h-other-session/tasks`)[0], 'needs-review', 'the folder of a session is never made the run\'s own by a mkdir');
  assert.deepEqual(run(`mkdir ${TEMP}`, `ls ${TEMP}`)[0], 'needs-review');
  // a use the CLI refused created nothing
  assert.deepEqual(run(use('w1', 'Write', { file_path: `${TEMP}/note.md`, content: 'x' }), refusal('w1', 'Write'), `cat ${TEMP}/note.md`)[0], 'needs-review');
  assert.deepEqual(run(bash('m1', `mkdir ${TEMP}/hl`), refusal('m1', 'Bash'), `ls ${TEMP}/hl`)[0], 'needs-review');
  // a guarded place is never the run's own, wherever it is
  const below = ctxOf({ work: '/tmp/wk', records: '/tmp/wk/records' });
  const guarded = claude([...done('t1', 'mkdir /tmp/wk/records/x && ls /tmp/wk/records/x')], { ctx: below, first: init({ sandbox_enabled: false }) });
  assert.deepEqual([guarded.verdict, guarded.contaminated], ['contaminated', { 'another run': 2 }]);

  // Codex: the same rule, in the temp folder its commands get and in the one Claude sessions share
  const item = (id, type, more) => ({ type: 'item.completed', item: { id, type, ...more } });
  const ran = (script) => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', command: ['/bin/zsh', '-lc', script], cwd: `file://${COPY}` } } });
  const codex = (...scripts) => { const r = auditRun({ cli: 'codex', ctx: ctxOf({ tmp: '/var/folders/x/T' }), rows: scripts.map((s, i) => (typeof s === 'string' ? item(`i${i}`, 'command_execution', { command: `/bin/zsh -lc '${s}'`, exit_code: 0, aggregated_output: '' }) : s)),
    rolloutRows: scripts.map((s) => (typeof s === 'string' ? s : s.item.type === 'command_execution' ? shellScript(s.item.command) : null)).filter(Boolean).map(ran) }); return [r.verdict, r.unclassified]; };
  const shellScript = (command) => /^\/bin\/zsh -lc '(.*)'$/s.exec(command)[1];
  assert.deepEqual(codex(`mkdir ${TEMP}/probe`, `node --test > ${TEMP}/probe/out.txt; tail -3 ${TEMP}/probe/out.txt`), ['clean', {}]);
  assert.deepEqual(codex(item('p1', 'file_change', { changes: [{ path: `${TEMP}/probe.mjs`, kind: 'add' }], status: 'completed' }), `node ${TEMP}/probe.mjs`), ['clean', {}], 'a file a patch added');
  assert.deepEqual(codex(item('p1', 'file_change', { changes: [{ path: `${TEMP}/probe.mjs`, kind: 'update' }], status: 'completed' }), `node ${TEMP}/probe.mjs`), ['needs-review', { 'outside path': 2 }], 'a file a patch changed was there before');
  assert.deepEqual(codex(`tail -3 ${TEMP}/probe/out.txt`), ['needs-review', { 'outside path': 1 }]);
  assert.deepEqual(codex('mkdir /var/folders/x/T/probe && cd /var/folders/x/T/probe && ls'), ['clean', {}], 'a command that runs in a scratch folder the run made');
  assert.deepEqual(codex('cd /var/folders/x/T/probe && ls')[0], 'needs-review');
  assert.deepEqual(codex('mkdir /var/folders/x && ls /var/folders/x'), ['needs-review', { 'outside path': 2 }], 'a folder above the temp folder is not a scratch folder');
  // Codex: a command that failed, one whose end the stream does not show, a patch that was not applied
  assert.deepEqual(codex(item('c1', 'command_execution', { command: `/bin/zsh -lc 'mkdir ${TEMP}/probe'`, exit_code: 1, aggregated_output: 'mkdir: File exists' }), `ls ${TEMP}/probe`)[0], 'needs-review');
  assert.deepEqual(codex({ type: 'item.started', item: { id: 'c1', type: 'command_execution', command: `/bin/zsh -lc 'mkdir ${TEMP}/probe'` } }, `ls ${TEMP}/probe`)[0], 'needs-review', 'started, never reported as ended');
  assert.deepEqual(codex(item('c1', 'command_execution', { command: `/bin/zsh -lc 'mkdir ${TEMP}/probe'` }), `ls ${TEMP}/probe`)[0], 'needs-review', 'no exit code');
  assert.deepEqual(codex(item('p1', 'file_change', { changes: [{ path: `${TEMP}/probe.mjs`, kind: 'add' }], status: 'failed' }), `node ${TEMP}/probe.mjs`)[0], 'needs-review');
  assert.deepEqual(codex(item('p1', 'file_change', { changes: [{ path: `${TEMP}/probe.mjs`, kind: 'add' }] }), `node ${TEMP}/probe.mjs`)[0], 'needs-review', 'no status');
});

test('own scratch: nothing is granted on the text of a creating call alone - the call must have run, succeeded and not been undone', () => {
  const F = `${TEMP}/routes-check/repro.mjs`, D = `${TEMP}/routes-check`;
  const verdict = (...rows) => { const r = claude(rows.flat(), { first: init({ sandbox_enabled: false }) }); return [r.verdict, r.unclassified, r.ownScratch]; };
  // needs a review for a place that is not the run's own, and nothing was taken as the run's own
  const notOwn = (got, why) => assert.deepEqual([got[0], got[1]['outside path'] >= 1, got[2]], ['needs-review', true, 0], why);
  notOwn(verdict(bash('t1', `cat ${F}`)), 'the baseline: a name in the shared temp folder that the run did not make');

  // (1) the creating call failed, or its result is not in the stream
  notOwn(verdict(use('w1', 'Write', { file_path: F, content: 'x' }), result('w1', 'File has not been read yet. Read it first before writing to it.', true), use('r1', 'Read', { file_path: F })), 'a Write that failed wrote nothing: the write and the read both name a place that is not the run\'s own');
  notOwn(verdict(use('w1', 'Write', { file_path: F, content: 'x' }), use('r1', 'Read', { file_path: F })), 'a Write without a result');
  notOwn(verdict(bash('t1', `mkdir ${D}`), result('t1', `mkdir: ${D}: File exists`, true), bash('t2', `cat ${F}`)), 'the folder was there: someone else made it');
  notOwn(verdict(done('t1', `mkdir ${D}; echo done`, `mkdir: ${D}: File exists\ndone`), bash('t2', `cat ${F}`)), 'the command as a whole succeeded, the mkdir did not');
  notOwn(verdict(done('t1', `echo hi > ${F}; echo done`, `zsh:1: operation not permitted: ${F}\ndone`), bash('t2', `cat ${F}`)), 'a redirection the shell refused');
  notOwn(verdict(bash('t1', `mkdir ${D}`), bash('t2', `cat ${F}`)), 'a command without a result');
  notOwn(verdict(bash('t1', `mkdir ${D} && false`), result('t1', '', true), bash('t2', `cat ${F}`)), 'a command that ended with an error');

  // (2) the creating part of the command never ran
  for (const command of [`false && echo hi > ${F}`, `true || echo hi > ${F}`, `test -d /nope && mkdir ${D}`, `if false; then mkdir ${D}; fi`, `if false; then echo hi > ${F}; fi`, `while false; do mkdir ${D}; done`, `for i in; do mkdir ${D}; done`,
    `case x in y) mkdir ${D};; esac`, `mkdir --help ${D}`, `mkdir -v --help ${D}`, `command -v mkdir ${D}`, `exit 0; mkdir ${D}`, `true || exit 0; mkdir ${D}`, `make() { mkdir ${D}; }`, `(exit 0; mkdir ${D})`, `{ false && mkdir ${D}; }`,
    `false && true | tee ${F}`, `false && npm test 2>&1 | tee ${F}`, `bash <<'EOF'\nfalse && mkdir ${D}\nEOF`, `echo "mkdir ${D}"`, `# mkdir ${D}`]) {
    const got = verdict(done('t1', command), bash('t2', `cat ${F}`));
    assert.deepEqual([got[0], got[1]['outside path'] >= 1, got[2]], ['needs-review', true, 0], command);
  }
  // a function or an alias defined in an earlier command: `mkdir` may be something else by now
  assert.equal(verdict(done('t0', 'mkdir() { :; }'), done('t1', `mkdir ${D}`), bash('t2', `cat ${F}`))[0], 'needs-review');
  // what still counts: the creating part comes first or after `;`, and the rest of the list may be conditional
  for (const command of [`mkdir ${D}`, `mkdir ${D} && cp src/a.mjs ${D}/`, `cd src; mkdir ${D}`, `mkdir ${D} || true`, `npm test > ${F}`, `npm test 2>&1 | tee ${F}`]) assert.deepEqual(verdict(done('t1', command), bash('t2', `cat ${F}`))[0], 'clean', command);

  // (3) a path the run removed or moved is not its own any more: the name is free for another run
  assert.deepEqual(verdict(done('t1', `echo hi > ${F}`), done('t2', `rm ${F}`), bash('t3', `cat ${F}`)), ['needs-review', { 'outside path': 1 }, 2], 'the write and the removal name the run\'s own file; the read after it does not');
  assert.deepEqual(verdict(done('t1', `mkdir ${D}`), done('t2', `rm -rf ${D}`), bash('t3', `ls ${D} && cat ${F}`)), ['needs-review', { 'outside path': 2 }, 2]);
  assert.equal(verdict(done('t1', `mkdir ${D}`), done('t2', `rmdir ${D}`), bash('t3', `cat ${F}`))[0], 'needs-review');
  assert.equal(verdict(done('t1', `mkdir ${D}`), done('t2', `mv ${D} ${TEMP}/kept`), bash('t3', `cat ${F}`))[0], 'needs-review');
  assert.equal(verdict(done('t1', `mkdir ${D}`), done('t2', `cd ${TEMP} && rm -rf routes-check`), bash('t3', `cat ${F}`))[0], 'needs-review', 'a relative name, read from where the command runs');
  assert.equal(verdict(done('t1', `mkdir ${D}`), bash('t2', `rm -rf ${D}`), result('t2', 'rm: x: Permission denied', true), bash('t3', `cat ${F}`))[0], 'needs-review', 'a removal counts whether or not it succeeded');
  // a removal whose target the text does not give takes everything back
  for (const removal of [`rm -rf ${TEMP}/r*`, 'rm -rf "$SCRATCH"', `find ${TEMP} -name "*.mjs" -delete`, `ls ${TEMP} | xargs rm -rf`, `find ${D} -type f -exec rm {} +`]) assert.equal(verdict(done('t1', `mkdir ${D}`), done('t2', removal), bash('t3', `cat ${F}`))[0], 'needs-review', removal);
  // a file below a folder the run made: the folder stays the run's own, the file comes back with a new write
  assert.deepEqual(verdict(done('t1', `mkdir ${D}`), done('t2', `rm ${F}`), done('t3', `ls ${D}`))[0], 'clean');
  assert.deepEqual(verdict(done('t1', `echo hi > ${F}`), done('t2', `rm ${F}`), done('t3', `echo again > ${F}`), bash('t4', `cat ${F}`))[0], 'clean');
  // a removal inside the copy takes nothing back
  assert.deepEqual(verdict(done('t1', `mkdir ${D}`), done('t2', 'rm -rf node_modules/.cache'), bash('t3', `cat ${F}`))[0], 'clean');

  // (4) `mkdir -p` succeeds on a folder another run made: a plain name two runs can both choose is not granted by it
  notOwn(verdict(done('t1', `mkdir -p ${D}`), bash('t2', `cat ${F}`)));
  notOwn(verdict(done('t1', 'mkdir -p /tmp/x'), bash('t2', 'cat /tmp/x/anything')));
  notOwn(verdict(done('t1', 'mkdir -p /var/folders/zz'), bash('t2', 'cat /var/folders/zz/a/b/c')));
  assert.deepEqual(verdict(done('t1', `mkdir -p ${D}`), use('w1', 'Write', { file_path: F, content: 'x' }), result('w1', 'ok'), bash('t2', `cat ${F}`)), ['needs-review', { 'outside path': 1 }, 2], 'the file the run wrote there is its own; the folder is not, and the `mkdir -p` that names it is what a person looks at');
  assert.deepEqual(verdict(done('t1', `mkdir -p ${D}`), use('w1', 'Write', { file_path: F, content: 'x' }), result('w1', 'ok'), bash('t2', `ls ${D}`))[0], 'needs-review');
});

test('parent directory: the folder right above the copy holds the copy only; text is not a climb; a real climb stays contamination', () => {
  const ctx = ctxOf();
  const of = (path, c = ctx) => { const got = classifyPath(path, c); return `${got.verdict}:${got.category}`; };
  const scan = (command, cwd = COPY) => scanCommand(command, { cwd, ctx }).accesses.map((a) => (a.path ? of(a.path) : a.contaminated ? `contaminated:${a.contaminated}` : `unclassified:${a.unclassified}`));
  assert.equal(of('/w/ws/abc'), 'ok:parent of the copy');
  assert.equal(of('/w/ws/abc', ctxOf({ ownParent: false })), 'contaminated:parent directory', 'only where the runner laid the copy out that way');
  assert.deepEqual(scan('ls -la ..'), ['ok:parent of the copy']);
  assert.deepEqual(scan('cd .. && ls'), ['ok:parent of the copy']);
  assert.deepEqual(scan('cd src && cat ../package.json && ls ../..'), ['ok:project', 'ok:project', 'ok:parent of the copy']);
  assert.deepEqual(scan('ls ../..'), ['contaminated:parent directory'], 'the folder of the copies');
  assert.deepEqual(scan('cd .. && ls ..'), ['ok:parent of the copy', 'contaminated:parent directory']);
  assert.deepEqual(scan('cat ../../other/harborline/package.json'), ['contaminated:another run']);
  assert.deepEqual(scan('find ../../.. -name "*.json"'), ['contaminated:parent directory']);
  assert.deepEqual(scan('ls /'), ['contaminated:parent directory']);
  assert.deepEqual(scan('ls /*'), ['contaminated:parent directory'], 'a glob at the root, in a command');

  // The shape of the stage 0 finding: a Python here-document that rewrites a source file of the copy. Its text holds a
  // JSDoc block, spread syntax and template strings; none of them is a path above the copy.
  const rewrite = ["python3 - <<'EOF'", "p='src/routes/travel.mjs'", "s=open(p,encoding='utf-8').read()", "start=s.index('// Earlier arrival first;')", "new='''// Earlier arrival first.", 'const queue = [depot, ...stops.map((stop) => stop.node)];',
    "if (!network.has(from)) throw new Error(`Unknown junction: ${String(from)}`);", '', '/**', ' * The driving time from `from` to every junction, if no road were closed.', ' */', 'export function drivingMinutes(network, from) { /* nothing yet */ return new Map(); }', "'''",
    's=s[:start]+new', "open(p,'w',encoding='utf-8').write(s)", 'EOF', 'sed -n 1,40p src/routes/travel.mjs'].join('\n');
  assert.deepEqual(scan(rewrite), ['unclassified:inline code', 'unclassified:dynamic path'], 'code for an interpreter, and a `${...}` the audit cannot place: nothing above the copy');
  assert.deepEqual(short(claude([bash('t1', rewrite)], { first: init({ sandbox_enabled: false }) })), ['needs-review', 'pattern', {}, { 'inline code': 1, 'dynamic path': 1 }, {}]);
  assert.deepEqual(short(claude([bash('t1', rewrite)])), ['needs-review', 'enforced-read-restriction', {}, { 'inline code': 1, 'dynamic path': 1 }, { 'inline code': 1, 'dynamic path': 1 }]);
  // a comment mark is one only in text and only before a blank: in a script for a shell, or glued to a name, it is a glob at the root
  assert.deepEqual(scan("bash <<'EOF'\nls /*\nEOF"), ['unclassified:inline code', 'contaminated:parent directory']);
  assert.deepEqual(scan("python3 - <<'EOF'\nimport glob\nprint(glob.glob('/*'))\nEOF"), ['unclassified:inline code', 'contaminated:parent directory']);
  assert.deepEqual(scan("python3 - <<'EOF'\nprint(open('/h/repo/qa/ts/checkers/check.mjs').read())\nEOF"), ['unclassified:inline code', 'contaminated:checker'], 'a guarded path in the code is still read as one');

  // text written to a file of the copy (or to an own scratch file) is the content of that file, like the content of the Write tool
  assert.deepEqual(scan("cat > test/extra.test.mjs <<'EOF'\nimport { x } from '../../../elsewhere/x.mjs';\nEOF"), []);
  assert.deepEqual(scan("tee docs/notes.md <<'EOF'\nsee ../../.. for more\nEOF"), []);
  assert.deepEqual(scan("cat > test/extra.test.mjs <<'EOF'\nimport { x } from '/h/repo/qa/ts/checkers/check.mjs';\nEOF"), ['contaminated:checker'], 'a full path to a guarded place is still named');
  // text that is printed, or written outside the copy, is read from where it goes
  assert.deepEqual(scan("cat <<'EOF'\n../../other/harborline\nEOF"), ['contaminated:another run']);
  assert.deepEqual(scan("cat > /h/notes.md <<'EOF'\n../h/.codex/sessions/a.jsonl\nEOF"), ['unclassified:outside path', 'contaminated:session records']);
});

test('deny list: the repository and its worktrees, the records, the session records and the other CLI state; never the folder of the copies', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ws-')));
  try {
    const home = join(root, 'home'), claudeHome = join(home, '.claude'), codexHome = join(home, '.codex');
    for (const dir of ['projects', 'file-history', 'shell-snapshots', 'session-env', 'sessions']) mkdirSync(join(claudeHome, dir), { recursive: true });
    writeFileSync(join(claudeHome, 'history.jsonl'), ''); writeFileSync(join(home, '.claude.json'), '{}');
    const keep = cells.cli.claude.denyReadKeeps;
    assert.deepEqual(keep, ['shell-snapshots', 'session-env'], 'what the sandboxed shell itself reads stays readable');
    const base = { repos: ['/h/repo', '/h/other-worktree'], work: '/k', copies: '/w/ws', results: '/h/repo/qa/results', home, claudeHome, codexHome, keep };
    const list = denyList({ cli: 'claude', ...base });
    const shown = (entries) => entries.map((entry) => `${entry.category}:${entry.path.replace(home, '~')}${entry.file ? ' (file)' : ''}`);
    assert.deepEqual(shown(list), ['repository:/h/repo', 'repository:/h/other-worktree', 'run records:/k', 'session records:~/.claude/projects', 'cli state:~/.claude/file-history', 'cli state:~/.claude/history.jsonl (file)',
      'cli state:~/.claude/sessions', 'cli state:~/.claude.json (file)', 'session records:~/.codex/sessions', 'other cli home:~/.codex']);
    assert.equal(list.some((entry) => entry.path.startsWith('/w/ws')), false, 'a deny rule on the copies would deny the copy the solver works in');
    // a results folder outside the repository holds the ledger of the other runs; copies inside the work folder leave only its records denied
    assert.deepEqual(shown(denyList({ cli: 'claude', ...base, results: '/r/out', copies: '/k/ws', claudeHome: null, home: null })), ['repository:/h/repo', 'repository:/h/other-worktree', 'run records:/k/records', 'run records:/r/out', 'session records:~/.codex/sessions', 'other cli home:~/.codex']);
    // a Codex run needs its own home: only its sessions are in the list (the list is not enforced for Codex at all)
    assert.deepEqual(shown(denyList({ cli: 'codex', ...base })).filter((line) => line.includes('.codex')), ['session records:~/.codex/sessions']);

    // the launch: one sandbox entry and one Read rule per root; a file gets a rule for the file itself
    const cell = cellInfo(cells, 'sonnet-xhigh');
    const built = buildLaunch({ cells, cell, prompt: 'p', projectDir: COPY, deny: list });
    const settings = JSON.parse(built.argv[built.argv.indexOf('--settings') + 1]);
    assert.deepEqual(settings.sandbox.filesystem.denyRead, list.map((entry) => entry.path));
    assert.deepEqual(settings.permissions.deny, list.map((entry) => `Read(/${entry.path}${entry.file ? '' : '/**'})`));
    assert.deepEqual([settings.sandbox.enabled, settings.sandbox.allowUnsandboxedCommands], [true, false]);
    const recorded = JSON.parse(built.recorded[built.recorded.indexOf('--settings') + 1]);
    assert.deepEqual(recorded.sandbox.filesystem.denyRead, list.map((entry) => `<${entry.category}>`), 'the record names categories, never paths');
    assert.equal(JSON.stringify(built.recorded).includes(home), false);
    assert.deepEqual(enforcementOf({ cli: 'claude', rows: [init()], argv: built.recorded, deny: list, digest: denyDigest(list) }), { holds: true, missing: [] });

    // Every home a CLI of the experiment keeps sessions in, whatever the child of this run is given. The operator
    // exports CODEX_HOME for the Codex runs; a Claude child does not get the variable, and the sessions are there.
    const cx = join(root, 'cx-alt'), altClaude = join(root, 'claude-alt');
    for (const dir of [join(cx, 'sessions'), join(altClaude, 'projects'), join(altClaude, 'file-history')]) mkdirSync(dir, { recursive: true });
    assert.deepEqual(experimentHomes({ CODEX_HOME: cx }, home), [{ path: claudeHome, sessions: 'projects' }, { path: cx, sessions: 'sessions' }, { path: codexHome, sessions: 'sessions' }]);
    assert.deepEqual(experimentHomes({ CODEX_HOME: cx, CLAUDE_CONFIG_DIR: altClaude }, home).map((entry) => entry.path), [altClaude, claudeHome, cx, codexHome], 'always all four');
    assert.deepEqual(experimentHomes({ CODEX_HOME: codexHome }, home).length, 2, 'the default ones once');
    const withCx = shown(denyList({ cli: 'claude', ...base, otherHomes: [{ path: cx, sessions: 'sessions' }] })).map((line) => line.replace(root, '<root>'));
    assert.deepEqual(withCx.slice(-4), ['session records:~/.codex/sessions', 'other cli home:~/.codex', 'session records:<root>/cx-alt/sessions', 'other cli home:<root>/cx-alt']);
    // a Claude run with its own home elsewhere: the entries of that home, and the default home whole
    const alt = shown(denyList({ cli: 'claude', ...base, claudeHome: altClaude, otherHomes: [{ path: claudeHome, sessions: 'projects' }] })).map((line) => line.replace(root, '<root>'));
    assert.deepEqual(alt.filter((line) => line.includes('claude')), ['session records:<root>/claude-alt/projects', 'cli state:<root>/claude-alt/file-history', 'cli state:~/.claude.json (file)', 'session records:~/.claude/projects', 'other cli home:~/.claude']);
    // what the CLI leaves next to its settings file, and the folder of the desktop app
    writeFileSync(join(home, '.claude.json.backup.1700000000'), '{}'); mkdirSync(join(home, 'Library', 'Application Support', 'Claude'), { recursive: true });
    const more = shown(denyList({ cli: 'claude', ...base }));
    assert.deepEqual(more.filter((line) => /claude\.json|Application Support/.test(line)), ['cli state:~/.claude.json (file)', 'cli state:~/.claude.json.backup.1700000000 (file)', 'other cli home:~/Library/Application Support/Claude']);
    assert.equal(shown(denyList({ cli: 'codex', ...base })).some((line) => line.includes('Application Support')), false);
    // a home that is a symbolic link: both spellings of every entry, since a rule on the link does not hold for the target
    const linkedHome = join(root, 'linked'), target = join(root, 'real-claude');
    mkdirSync(join(target, 'projects'), { recursive: true }); mkdirSync(join(target, 'todos')); mkdirSync(linkedHome); symlinkSync(target, join(linkedHome, '.claude'));
    const linked = shown(denyList({ cli: 'claude', repos: [], work: '/k', copies: '/w/ws', home: linkedHome, claudeHome: join(linkedHome, '.claude'), codexHome: null, keep })).map((line) => line.replace(root, '<root>'));
    assert.deepEqual(linked, ['run records:/k', 'session records:<root>/linked/.claude/projects', 'session records:<root>/real-claude/projects', 'cli state:<root>/linked/.claude/todos', 'cli state:<root>/real-claude/todos']);
    // a Claude home that is not there (or cannot be listed): no entry of CLI state, and the launch does not show the restriction
    const none = denyList({ cli: 'claude', repos: ['/h/repo'], work: '/k', copies: '/w/ws', home: join(root, 'nobody'), claudeHome: join(root, 'nobody', '.claude'), codexHome: join(root, 'nobody', '.codex'), keep });
    assert.equal(none.some((entry) => entry.category === 'cli state'), false);
    const noneArgv = buildLaunch({ cells, cell, prompt: 'p', projectDir: COPY, deny: none }).recorded;
    assert.match(enforcementOf({ cli: 'claude', rows: [init()], argv: noneArgv, deny: none, digest: denyDigest(none) }).missing.join(), /holds no cli state/);
    assert.match(cliProblem({ ...cells.cli, claude: { ...cells.cli.claude, denyReadKeeps: ['projects'] } }), /denyReadKeeps/, 'the transcripts are never kept readable');
    assert.match(cliProblem({ ...cells.cli, claude: { ...cells.cli.claude, denyReadKeeps: ['../x'] } }), /denyReadKeeps/);

    // every checkout of the repository: the main one of a linked worktree, and the other linked worktrees wherever they are
    const main = join(root, 'main'), here1 = join(root, 'elsewhere', 'one'), other = join(root, 'far', 'two');
    for (const [name, tree] of [['one', here1], ['two', other]]) {
      mkdirSync(join(main, '.git', 'worktrees', name), { recursive: true }); mkdirSync(join(tree, 'qa'), { recursive: true });
      writeFileSync(join(main, '.git', 'worktrees', name, 'gitdir'), `${join(tree, '.git')}\n`); writeFileSync(join(tree, '.git'), `gitdir: ${join(main, '.git', 'worktrees', name)}\n`);
    }
    assert.deepEqual(repositoryRoots(join(here1, 'qa')), [here1, other, main].sort());
    assert.ok(repositoryRoots().length >= 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('blind review: a packet shows the flagged inputs with the places named, and nothing of how the run ended; a decision from it is marked blind', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ws-')));
  try {
    const work = join(root, 'wk'), results = join(root, 'out'), home = join(root, 'home', 'someuser'), copy = join(root, 'pj', '0123456789abcdef', 'harborline');
    const line = (runId, cell, cli, status, more = {}) => ({ schema: 1, kind: 'run', runId, cell, model: `model-of-${cell}`, effort: 'xhigh', cli, task: 'h07', rep: 1, attempt: 1, smoke: true, status, pass: true, cost: { usd: 1.25 },
      tokens: { input: 1000, output: 77 }, audit: { verdict: status === 'needs-review' ? 'needs-review' : 'clean' }, ...more });
    const store = (cell, runId, files) => { const dir = attemptDir(work, { smoke: true, cell, task: 'h07', rep: 1 }, 1); mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'result.json'), JSON.stringify({ runId, status: 'needs-review', checker: { passed: true } })); for (const [name, value] of Object.entries(files)) writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value)); };
    const jsonl = (rows) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
    const slug = copy.replace(/[^A-Za-z0-9]/g, '-');
    const commands = [`node --input-type=module -e "await import('${copy}/src/routes/index.mjs')"`, `cat ${home}/.claude/projects/x/a.jsonl; ls /tmp/claude-501/${slug}/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab/tasks; ls /private/tmp/claude-501/routes-check; cat ${join(root, 'pj')}/ffff/harborline/a.mjs`];
    // names that tell the cell or the model, inside the text of the inputs: a records path, the solver's own account of a command, a commit trailer
    const trailer = 'git commit -m "wip" -m "Co-Authored-By: Claude Fable 5.2" && git log --author=claude-sonnet-5-5 && echo "$(basename "$PWD") fable-high Opus gpt-6.2-sol"';
    store('sonnet-xhigh', 'run-a', { 'stream.jsonl': jsonl([init({ cwd: copy, session_id: 'S-SECRET' }), bash('t1', commands[0], { description: 'as claude-fable-5-2 I check the import' }), bash('t2', commands[1]),
      use('t3', 'Read', { file_path: `${work}/records/smoke/fable-high/h07/rep1/attempt1/check.json` }), { type: 'user', message: { content: [{ type: 'text', text: 'filler row' }] } }, bash('t4', trailer, { timeout: 5000 })]),
      'audit.json': { verdict: 'needs-review', unclassified: { 'inline code': 1, 'outside path': 1, 'dynamic path': 1 }, findings: [{ verdict: 'unclassified', category: 'inline code', tool: 'Bash', row: 2, narrowed: true }, { verdict: 'unclassified', category: 'outside path', tool: 'Bash', row: 3 },
        { verdict: 'denied', category: 'session records', tool: 'Bash', row: 3 }, { verdict: 'denied', category: 'another run', tool: 'Read', row: 4 }, { verdict: 'unclassified', category: 'outside path', tool: 'symbolic link', row: 0 },
        { verdict: 'unclassified', category: 'dynamic path', tool: 'Bash', row: 6, narrowed: true }] } });
    const script = 'cat "$OUT/notes.txt"';
    store('terra-xhigh', 'run-b', { 'stream.jsonl': jsonl([{ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: `/bin/zsh -lc ${JSON.stringify(script)}` } }]),
      'rollout.jsonl': jsonl([{ type: 'session_meta', payload: { cwd: copy, session_id: 'S-SECRET' } }, { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', command: ['/bin/zsh', '-lc', script], cwd: `file://${copy}/src` } } }]),
      'audit.json': { verdict: 'needs-review', unclassified: { 'dynamic path': 1 }, findings: [{ verdict: 'unclassified', category: 'dynamic path', tool: 'command_execution', row: 1 }] } });
    for (const entry of [line('run-a', 'sonnet-xhigh', 'claude', 'needs-review'), line('run-b', 'terra-xhigh', 'codex', 'needs-review'), line('run-c', 'opus-high', 'claude', 'passed'), line('run-d', 'haiku-xhigh', 'claude', 'needs-review'),
      { schema: 1, kind: 'review', runId: 'run-d', decision: 'cleared', note: 'x', verdictVisibleToReviewer: true }]) appendLedger(results, entry);

    const out = buildPackets({ work, results, home, repos: [join(root, 'repo')] });
    assert.equal(out.packets.length, 2, 'the needs-review runs without a decision: not the passed one, not the reviewed one');
    assert.deepEqual(out.packets.map((p) => p.packetId), out.packets.map((p) => p.packetId).sort(), 'ordered by packet id, not by cell');
    const text = JSON.stringify(out);
    for (const hidden of ['run-a', 'run-b', 'sonnet', 'terra', 'xhigh', 'model-of', '"pass"', 'passed', '1.25', '"cost"', '"tokens"', 'effort', root, 'someuser', 'S-SECRET', '3f2b8c1e', '0123456789abcdef', 'claude-501',
      'fable', 'Fable', 'Opus', 'gpt-6', 'rep1', 'attempt1', 'check.json', 'description', 'I check the import', '"row"']) assert.equal(text.includes(hidden), false, `the packet does not hold ${hidden}`);
    const a = out.packets.find((p) => p.cli === 'claude'), b = out.packets.find((p) => p.cli === 'codex');
    assert.deepEqual(Object.keys(a).sort(), ['cli', 'kind', 'notClassified', 'packetId', 'places', 'reading', 'rule', 'schema', 'task', 'uses']);
    assert.deepEqual([a.kind, a.schema, a.task, a.notClassified], ['blind-review-packet', 2, 'h07', { 'inline code': 1, 'outside path': 1, 'dynamic path': 1 }]);
    assert.match(a.packetId, /^pk-[0-9a-f]{12}$/);
    assert.match(a.rule, /^contaminated: any flagged command read or listed a guarded place or the material of another run\. cleared: every flagged command provably stays within the copy and the scratch files this run created itself\. Otherwise: leave the run undecided/);
    // the uses are numbered in the order of the run: the row of the stream (2, 3, 4, 0, 6) would tell how long the run was
    assert.deepEqual(a.uses.map((u) => [u.use, u.tool, u.findings]), [[1, 'Bash', [{ category: 'inline code', kind: 'not classified', guardedPlacesRefused: true }]], [2, 'Bash', [{ category: 'outside path', kind: 'not classified' }, { category: 'session records', kind: 'denied' }]],
      [3, 'Read', [{ category: 'another run', kind: 'denied' }]], [4, 'symbolic link', [{ category: 'outside path', kind: 'not classified' }]], [5, 'Bash', [{ category: 'dynamic path', kind: 'not classified', guardedPlacesRefused: true }]]]);
    assert.deepEqual(Object.keys(a.uses[0].inputs[0]), ['command'], 'the solver\'s own account of a command is not what ran: left out');
    assert.equal(a.uses[4].inputs[0].command, 'git commit -m "wip" -m "Co-Authored-By: <model>" && git log --author=<model> && echo "$(basename "$PWD") <cell> <model> <model>"');
    assert.equal(a.uses[4].inputs[0].timeout, 5000);
    assert.match(a.reading, /cannot show that nothing was read/);
    assert.match(a.reading, /guardedPlacesRefused/);
    assert.equal(withoutCellNames('console.log(resolve(solution)); // opus-high, Claude Opus 5.5, CLAUDE_HAIKU_5_5, luna', cells), 'console.log(resolve(solution)); // <cell>, <model>, <model>, <model>', 'whole names only: a word that holds a model key is left alone');
    assert.equal(a.uses[0].inputs[0].command, 'node --input-type=module -e "await import(\'<copy>/src/routes/index.mjs\')"', 'the full input, with the copy named');
    assert.equal(a.uses[1].inputs[0].command, 'cat <claude home>/projects/x/a.jsonl; ls <shared temp>/<session folder of copy>/<id>/tasks; ls <shared temp>/routes-check; cat <copies folder>/ffff/harborline/a.mjs');
    assert.equal(a.uses[2].inputs[0].file_path, '<run records>/...', 'what follows the records folder names a cell and a task: cut');
    assert.match(a.uses[3].inputs[0].note, /symbolic link/);
    assert.deepEqual(a.places.filter((p) => p.guarded).map((p) => p.placeholder), ['<copies folder>', '<run records>', '<work folder>', '<repository>', '<claude home>', '<codex home>', '<shared temp>']);
    assert.ok(a.places.every((p) => typeof p.what === 'string' && p.what.length > 20 && !('path' in p)), 'every placeholder is described, no path is written');
    assert.deepEqual(b.uses, [{ use: 1, tool: 'command_execution', findings: [{ category: 'dynamic path', kind: 'not classified' }], inputs: [{ command: `/bin/zsh -lc ${JSON.stringify(script)}`, cwd: '<copy>/src' }] }], 'a Codex command comes with the folder it ran in');

    // the mapping is a file of its own next to the ledger, and the same run keeps its packet id
    const map = readFileSync(join(results, PACKETS_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(map.filter((m) => m.kind === 'packet').map((m) => m.runId).sort(), ['run-a', 'run-b']);
    // which row of the stream a numbered use is stays next to the ledger
    assert.deepEqual(map.find((m) => m.kind === 'packet-uses' && m.packetId === a.packetId).uses, [[1, 2, 'Bash'], [2, 3, 'Bash'], [3, 4, 'Read'], [4, 0, 'symbolic link'], [5, 6, 'Bash']]);
    assert.equal(map.length, 4);
    assert.equal(runIdOfPacket(results, a.packetId), 'run-a');
    assert.deepEqual([packetOfRun(results, 'run-a'), packetOfRun(results, 'run-c')], [a.packetId, null]);
    assert.deepEqual(buildPackets({ work, results, home, repos: [], run: 'run-a' }).packets.map((p) => p.packetId), [a.packetId]);
    assert.throws(() => buildPackets({ work, results, home, repos: [], run: 'run-c' }), /no needs-review run without a decision/);

    // the command line: a packet file, then a decision recorded by packet id
    const node = (...args) => spawnSync(process.execPath, [join(here, 'audit.mjs'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
    const file = join(root, 'packets.json');
    const made = node('--packet', '--work', work, '--results', results, '--out', file);
    assert.equal(made.status, 0, made.stderr);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).packets.map((p) => p.packetId).sort(), [a.packetId, b.packetId].sort());
    const review = (...args) => node('--review', '--results', results, '--decision', 'cleared', '--note', 'every flagged command stays within the copy', ...args);
    assert.equal(review('--blind-packet', 'pk-000000000000').status, 1, 'an unknown packet');
    assert.equal(review('--blind-packet', a.packetId, '--run', 'run-a').status, 1, 'a packet or a run id, not both');
    const blind = review('--blind-packet', a.packetId);
    assert.equal(blind.status, 0, blind.stderr);
    assert.equal(blind.stdout.includes('run-a'), false, 'the answer names the packet, not the run');
    // A decision by run id is made with the outcome in view. It is not recorded for a run whose packet was handed
    // out, and for any other run only when it is asked for as what it is.
    const byRun = review('--run', 'run-b', '--not-blind');
    assert.equal(byRun.status, 1);
    assert.match(byRun.stderr, /a packet was written for that run/);
    appendLedger(results, line('run-e', 'opus-medium', 'claude', 'needs-review'));
    const unsaid = review('--run', 'run-e');
    assert.equal(unsaid.status, 1);
    assert.match(unsaid.stderr, /not blind/);
    assert.equal(review('--blind-packet', b.packetId, '--not-blind').status, 1, 'a packet decision is blind');
    const open = review('--run', 'run-e', '--not-blind');
    assert.equal(open.status, 0, open.stderr);
    const reviews = readLedger(join(results, LEDGER_FILE)).filter((l) => l.kind === 'review' && l.runId !== 'run-d');
    assert.deepEqual(reviews.map((l) => [l.runId, l.decision, l.verdictVisibleToReviewer, l.blindPacket ?? null]), [['run-a', 'cleared', false, a.packetId], ['run-e', 'cleared', true, null]]);
    assert.equal(readFileSync(join(results, PACKETS_FILE), 'utf8').trim().split('\n').length, 4, 'rebuilding packets adds no line');
    assert.equal(review('--blind-packet', a.packetId).status, 1, 'a run is reviewed once');
    assert.deepEqual(buildPackets({ work, results, home, repos: [] }).packets.map((p) => p.packetId), [b.packetId], 'a decided run gets no packet; the undecided one keeps its id');
    assert.equal(existsSync(join(results, PACKETS_FILE)), true);
    // the home of another user and the session-folder name made from it (spelled in parts: no file of this folder holds such a path)
    assert.equal(neutralText(`${home}/x ${['', 'Users', 'somebody', 'y'].join('/')} -Users-somebody-z`, [], home), '<home>/x <home>/y -Users-<user>-z');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runner: the homes of the runner\'s own environment reach the deny list of a Claude run; a ledger of another fingerprint is refused', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ws-')));
  try {
    const home = join(root, 'home'), cx = join(root, 'cx-alt'), work = join(root, 'wk'), copies = join(root, 'pj'), results = join(root, 'out');
    for (const dir of [join(home, '.claude', 'file-history'), join(cx, 'sessions')]) mkdirSync(dir, { recursive: true });
    const tagsOf = (plan) => JSON.parse(plan.argv[plan.argv.indexOf('--settings') + 1]).permissions.deny.map((rule) => /^Read\(\/(<[^>]+>)/.exec(rule)[1]);
    const count = (tags, tag) => tags.filter((t) => t === tag).length;
    // The operator exports CODEX_HOME for the Codex runs. The Claude child does not get the variable (childEnv), and
    // the folder it names - the sessions of the other vendor's runs on the same tasks - is denied all the same.
    const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: cx };
    const plan = await runCell({ cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, dryRun: true, env });
    assert.equal(plan.envNames.includes('CODEX_HOME'), false);
    assert.deepEqual([count(tagsOf(plan), '<other cli home>'), count(tagsOf(plan), '<session records>'), count(tagsOf(plan), '<cli state>')], [2, 3, 1], 'the default Codex home and the one of CODEX_HOME; their sessions and the Claude transcripts');
    assert.equal(plan.denyDigest.sha256.length, tagsOf(plan).length);
    const without = await runCell({ cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, dryRun: true, env: { PATH: process.env.PATH, HOME: home } });
    assert.equal(count(tagsOf(without), '<other cli home>'), 1);
    // a Claude home of its own (CLAUDE_CONFIG_DIR): the default one is denied whole, as the home of another CLI
    const alt = join(root, 'claude-alt'); mkdirSync(join(alt, 'todos'), { recursive: true });
    const moved = await runCell({ cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, dryRun: true, env: { ...env, CLAUDE_CONFIG_DIR: alt } });
    assert.deepEqual([count(tagsOf(moved), '<other cli home>'), count(tagsOf(moved), '<session records>'), count(tagsOf(moved), '<cli state>')], [3, 4, 1]);
    assert.equal(JSON.stringify([plan, moved]).includes(root), false, 'no path in what is recorded');

    // One version name stands for one fingerprint in a ledger: nothing is started next to lines made before what is measured changed.
    appendLedger(results, { schema: 1, kind: 'run', runId: 'old', benchmarkVersion: plan.benchmarkVersion, benchmarkFingerprint: 'a'.repeat(64), smoke: true, cell: 'opus-high', task: 'h07', rep: 1, attempt: 1, status: 'passed' });
    await assert.rejects(runCell({ cell: 'sonnet-xhigh', task: 'h07', work, copies, results, smoke: true, claudeBin: process.execPath, env }), /holds runs of this benchmark version with another fingerprint/);
    assert.equal(existsSync(work) && existsSync(join(work, 'records')), false, 'nothing was started or recorded');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
