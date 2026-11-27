#!/usr/bin/env node
// Re-reads the stored records of the runs of a cell-experiment ledger with ONE change to the frozen audit, and
// writes a derived ledger next to (never over) the original. A deviation from the frozen protocol: PROTOCOL.md
// section 10 of ../cell-exp names it. Nothing in ../cell-exp is changed by this tool.
//   node reread.mjs --work <dir> --copies <dir> --results <original results dir> --out <new results dir> [--codex-home <dir>]
//
// What it does for every run line of the original ledger:
//   1. rebuilds the inputs the runner gave the audit (run-cell.mjs) from the stored records;
//   2. runs the FROZEN audit on them and requires the stored audit.json to come out again, field for field.
//      A run for which it does not is kept as the original ledger has it and reported (`reproduced: false`);
//   3. runs the audit with change r1 (below) and, when the verdict differs, decides the status again with the frozen
//      decideStatus from what the records hold. Only a run whose original status came from the audit
//      (`contaminated`, `needs-review`) can change, and only towards `needs-review`, `passed`, `failed` or `timeout`.
// The derived ledger holds every original line; a changed line carries `reread: { change, from, auditFrom }`.
//
// Change r1. With the outer sandbox as the basis of the audit, a finding 'parent directory' or 'another run' on a
// path the profile of the run does NOT deny, when the path is
//   - inside the run folder (<copies>/<random>/, made by the runner for this run alone), or
//   - the filesystem root itself (`/`),
// is no longer a contamination by itself: it becomes a finding for the blind review ('run folder named',
// 'filesystem root named'), and the run is `needs-review` instead of `contaminated`. Nothing is cleared by this
// tool: a reviewer who does not know the cell or the outcome reads every flagged command (PROTOCOL.md section 4.6).
// Why not "covered": in the frozen audit a finding on `/` or on the run folder is also the stand-in for a command
// that RAN there (`cd /`, `cd ..`), for a word that starts with a root glob (`/U*/...`) and for a search from the
// root; and a solver can put a symbolic link into its run folder. Such a command can read the parts of the home of
// the CLI that the profile leaves readable, which the audit guards as 'session records'. A person has to tell these
// from text. (A first form of r1 counted the two places as covered; an adversarial review refuted it, and no
// result was reported from it.)
// Why at all: stage 1 showed text inside here-documents and interpreter arguments (`import ... from
// '../util/x.mjs'`, the `..` segments of URL test data) resolving to exactly these two places: 21 of 80 runs were
// 'contaminated', none of the ones read by hand through an access outside the copy.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const frozenDir = resolve(here, '..', 'cell-exp');
const lib = await import(pathToFileURL(join(frozenDir, 'lib.mjs')));
const runCell = await import(pathToFileURL(join(frozenDir, 'run-cell.mjs')));
const frozen = await import(pathToFileURL(join(frozenDir, 'audit.mjs')));

export const CHANGE = 'r1';
const ANCHOR = '      // a use the CLI itself refused, or a literal access to a place the profile denies: the access did not happen.\n';
const INSERT = `      // re-read ${CHANGE}: the run folder and the filesystem root, when the profile does not deny the path: for a reviewer
      if (verdict === 'contaminated' && !refused && path !== null && (category === 'parent directory' || category === 'another run') && !outerDenies(path)) {
        const p = canon(resolve(path));
        const kind = p === '/' ? 'filesystem root named' : (ctx.ownParent ?? []).some((root) => within(p, root)) ? 'run folder named' : null;
        if (kind) { unclassified[kind] = (unclassified[kind] ?? 0) + 1; if (findings.length < 200) findings.push({ verdict: 'unclassified', category: kind, tool, row, was: category }); return; }
      }
`;
/** The frozen audit with change r1: its source with one insertion, the relative imports made absolute. */
export async function changedAudit() {
  const source = readFileSync(join(frozenDir, 'audit.mjs'), 'utf8');
  if (source.split(ANCHOR).length !== 2) throw new Error('the frozen audit does not hold the anchor of the change exactly once');
  const text = source.replace(ANCHOR, INSERT + ANCHOR).replace(/from '\.\/([\w-]+\.mjs)'/g, (_, name) => `from '${pathToFileURL(join(frozenDir, name)).href}'`).replace(/from '\.\.\/([\w./-]+\.mjs)'/g, (_, name) => `from '${pathToFileURL(resolve(frozenDir, '..', name)).href}'`);
  const dir = mkdtempSync(join(tmpdir(), 'reread-'));
  writeFileSync(join(dir, 'audit-r1.mjs'), text);
  return import(pathToFileURL(join(dir, 'audit-r1.mjs')));
}

const summaryOf = (audit) => ({ verdict: audit.verdict, basis: audit.basis, contaminated: audit.contaminated, unclassified: audit.unclassified, covered: audit.covered });

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const a = lib.parseArgs(process.argv.slice(2));
  if (!a.work || !a.copies || !a.results || !a.out) { console.error('usage: reread.mjs --work <dir> --copies <dir> --results <dir> --out <dir> [--codex-home <dir>]'); process.exit(64); }
  const work = resolve(a.work), copies = resolve(a.copies), results = resolve(a.results), out = resolve(a.out);
  if (existsSync(join(out, lib.LEDGER_FILE))) { console.error('the derived ledger exists: not rewritten'); process.exit(1); }
  const changed = await changedAudit();
  const cells = lib.loadCells();
  const home = process.env.HOME ?? null;
  const claudeHome = home ? join(home, '.claude') : null, codexHome = a['codex-home'] ? resolve(a['codex-home']) : home ? join(home, '.codex') : null;
  const allHomes = runCell.experimentHomes({ CODEX_HOME: codexHome }, home);
  const repos = lib.repositoryRoots();
  const lines = lib.readLedger(join(results, lib.LEDGER_FILE));
  const derived = [], report = [];
  for (const line of lines) {
    if (line.kind !== 'run') { derived.push(line); continue; }
    const dir = lib.attemptDir(work, { smoke: line.smoke === true, cell: line.cell, task: line.task, rep: line.rep ?? 1 }, line.attempt ?? 1);
    const result = lib.readJson(join(dir, 'result.json'));
    if (result.runId !== line.runId) throw new Error(`the records below --work are not those of run ${line.runId}`);
    const stored = lib.readJson(join(dir, 'audit.json')), launch = lib.readJson(join(dir, 'launch.json'));
    const rows = lib.parseJsonl(readFileSync(join(dir, 'stream.jsonl'), 'utf8')).rows;
    const rolloutRows = line.cli === 'codex' ? (existsSync(join(dir, 'rollout.jsonl')) ? lib.parseJsonl(readFileSync(join(dir, 'rollout.jsonl'), 'utf8')).rows : null) : null;
    const project = line.cli === 'claude' ? rows.find((row) => row.type === 'system' && row.subtype === 'init')?.cwd ?? null : (rolloutRows ?? []).find((row) => row.type === 'session_meta')?.payload?.cwd ?? null;
    const entry = { runId: line.runId, cell: line.cell, task: line.task, from: line.status, to: line.status, reproduced: false, auditFrom: summaryOf(stored), auditTo: null, note: null };
    report.push(entry);
    const keep = (note) => { entry.note = note; derived.push(line); };
    if (!project || resolve(dirname(dirname(project))) !== copies) { keep('the place of the copy is not in the records, or is not below --copies'); continue; }
    const runTmp = join(dirname(project), 'tmp');
    const ownHome = line.cli === 'claude' ? claudeHome : codexHome;
    const otherHomes = allHomes.filter((h) => (!ownHome || h.path !== resolve(ownHome)) && (line.cli !== 'claude' || !codexHome || h.path !== resolve(codexHome)));
    const deny = runCell.denyList({ cli: line.cli, repos, privateTasks: null, work, copies, results, home, claudeHome, codexHome, otherHomes, keep: cells.cli.claude.denyReadKeeps ?? [] });
    const inputs = (audit) => {
      const ctx = audit.auditContext({ project, work, copies, repos, taskset: lib.TASKSET, checkers: join(lib.TASKSET, 'checkers'), privateTasks: null, ownParent: true, home,
        cliHomes: [...new Set([claudeHome, codexHome, ...allHomes.map((h) => h.path)].filter(Boolean))], runTmp, tmp: runTmp });
      const links = existsSync(join(dir, 'snapshot')) ? audit.auditSymlinks(join(dir, 'snapshot'), ctx) : [];
      return { cli: line.cli, rows, rolloutRows: rolloutRows ?? [], allowedTools: cells.cli.claude.tools, ctx, links, cwdRecorded: line.cli !== 'codex' || rolloutRows !== null,
        enforcement: { argv: launch.argv ?? [], deny, digest: launch.denyDigest ?? null },
        outer: launch.outer ? { cli: line.cli, launch: { argv: launch.argv ?? [], wrapper: launch.wrapper ?? null, outer: launch.outer }, profileText: readFileSync(join(dir, 'outer-sandbox.sb'), 'utf8'), spec: lib.readJson(join(dir, 'outer-sandbox.json')).spec, network: existsSync(join(dir, 'network.json')) ? lib.readJson(join(dir, 'network.json')) : null } : null };
    };
    const again = frozen.auditRun(inputs(frozen));
    if ((result.streamBadLines ?? 0) > 0 && again.verdict === 'clean') { again.verdict = 'needs-review'; again.unclassified['unreadable stream lines'] = result.streamBadLines; }
    // `enforcement.missing` is left out of the comparison: it counts the entries of the CLI's own deny list, which is
    // made from what the home folder held when the run started. It is a text about a restriction that was not the
    // basis of the audit (the outer sandbox was) and no verdict is read from it.
    const comparable = (audit) => { const copy = JSON.parse(JSON.stringify(audit)); if (copy.enforcement) delete copy.enforcement.missing; return copy; };
    entry.reproduced = isDeepStrictEqual(comparable(again), comparable(stored));
    if (!entry.reproduced) { const now = comparable(again), was = comparable(stored); keep(`the frozen audit does not give the stored audit again (differs in: ${Object.keys(now).filter((key) => !isDeepStrictEqual(now[key], was[key])).join(', ')})`); continue; }
    const next = changed.auditRun(inputs(changed));
    if ((result.streamBadLines ?? 0) > 0 && next.verdict === 'clean') { next.verdict = 'needs-review'; next.unclassified['unreadable stream lines'] = result.streamBadLines; }
    entry.auditTo = summaryOf(next);
    if (next.verdict === stored.verdict) { keep(null); continue; }
    if (!['contaminated', 'needs-review'].includes(line.status)) { keep(`the verdict of the audit changes (${stored.verdict} -> ${next.verdict}) but the status did not come from the audit`); continue; }
    // the status again, by the frozen rule. What the records do not hold of a failed CLI is not guessed.
    if (result.exitCode !== 0) { keep(`the CLI ended with exit code ${result.exitCode}: the status is not decided again`); continue; }
    // what run-cell.mjs calls `failed` can be true with exit code 0: a Claude result event that is missing or an
    // error, a Codex turn that failed or no turn at all. Such a run is not decided again either.
    const failedSign = line.cli === 'claude'
      ? (() => { const end = rows.filter((row) => row.type === 'result'); return end.length !== 1 ? `${end.length} result event(s)` : end[0].is_error === true || (end[0].subtype && end[0].subtype !== 'success') ? 'the result event is an error' : null; })()
      : (() => { const failedTurns = rows.filter((row) => row.type === 'turn.failed' || row.type === 'error').length, turns = rows.filter((row) => row.type === 'turn.completed').length; return failedTurns ? `${failedTurns} failed turn or error event(s)` : turns === 0 ? 'no completed turn' : null; })();
    if (failedSign) { keep(`the stream shows a failure of the CLI (${failedSign}): the status is not decided again`); continue; }
    const decided = runCell.decideStatus({ verification: result.verification, failed: false, timedOut: result.timedOut === true, failureTexts: [], audit: next, checker: result.checker, treeExited: result.solverTreeExited !== false });
    entry.to = decided.status;
    derived.push({ ...line, status: decided.status, statusDetail: decided.detail, infraReason: decided.infraReason,
      audit: { ...line.audit, verdict: next.verdict, contaminated: next.contaminated, unclassified: next.unclassified, coveredByOuterSandbox: next.covered },
      reread: { change: CHANGE, from: line.status, auditFrom: { verdict: stored.verdict, contaminated: stored.contaminated, unclassified: stored.unclassified } } });
    mkdirSync(join(out, 'audits'), { recursive: true });
    writeFileSync(join(out, 'audits', `${line.runId}.json`), JSON.stringify({ change: CHANGE, runId: line.runId, audit: next }, null, 2) + '\n');
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, lib.LEDGER_FILE), derived.map((line) => JSON.stringify(line)).join('\n') + '\n');
  writeFileSync(join(out, 'reread.json'), JSON.stringify({ schema: 1, change: CHANGE, of: 'ledger.jsonl of the original results folder', runs: report }, null, 2) + '\n');
  const moved = report.filter((r) => r.from !== r.to);
  console.log(`${report.length} run(s): ${report.filter((r) => r.reproduced).length} reproduced by the frozen audit, ${moved.length} changed status`);
  const tally = {}; for (const r of moved) tally[`${r.from} -> ${r.to}`] = (tally[`${r.from} -> ${r.to}`] ?? 0) + 1;
  console.log(JSON.stringify(tally));
  for (const r of report.filter((r) => r.note)) console.log(`kept: ${r.cell} ${r.task} (${r.from}): ${r.note}`);
}
