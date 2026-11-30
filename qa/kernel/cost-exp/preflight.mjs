#!/usr/bin/env node
// Pre-run checklist of the cost experiment. Read-only: it writes nothing, anywhere.
//   node preflight.mjs --work <dir> [--settings <settings file> ...] [--agents <agents folder>]
// It looks only at <work> (the folders README.arm.md creates: arm-n, arm-r, arm-l, home-r, home-l,
// cost-exp-arm-R, cost-exp-arm-L, cost-exp-orchestration-L) and at the paths named on the command line. It never
// goes looking for a home directory: the user-level and managed settings files and the user-level agents folder
// are checked only when whoever runs this names them. Nothing from those files is printed except file names of
// jev4_* profiles and counts.
// Exit 0 when nothing was found, 1 otherwise. The checks of the first experiment (../routing-exp/preflight.mjs):
//   * arm N's project has no .claude folder, and no settings file named with --settings carries a jev-hook command
//   * arms R and L carry project hooks that point into their own disposable install
//   * no project copy has a CLAUDE.md or a .claude/skills folder
//   * this process has no JEV_* / TYPESAFE_* / CLAUDE_CODE_SUBAGENT_MODEL* variable (names only)
//   * with --agents: the folder holds exactly arm R's jev4_* profile files, byte for byte as installed in home-r
// and, new here (PROTOCOL.md section 2):
//   * arm L's hook runtime is the PATCHED one that patch.json records, and the copy it was installed from still
//     agrees with the record and the repository; arm R's hook runtime is the repository's product
//   * every project copy is still the template: same files as ../taskset-2/template plus, for R and L, .claude/settings.json
//   * arm L's profile files are a subset of arm R's, byte for byte (so arm R's set in --agents serves both arms)
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { overridingEnvNames, keyFromEnvironment, armDir, verifyInstalledRuntime } from './make-arm-config.mjs';
import { readPatchRecord, verifyPatch } from './patch-arm-l.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const TEMPLATE_DIR = path.join(here, '..', 'taskset-2', 'template');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const exists = (target) => { try { fs.lstatSync(target); return true; } catch { return false; } };
const hookCommands = (settings) => Object.values(settings?.hooks ?? {}).flat().flatMap((group) => (Array.isArray(group?.hooks) ? group.hooks : [])).map((hook) => hook?.command).filter((c) => typeof c === 'string');
const filesOf = (root, base = root) => fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.name !== '.DS_Store')
  .flatMap((entry) => (entry.isDirectory() ? filesOf(path.join(root, entry.name), base) : [path.relative(base, path.join(root, entry.name)).split(path.sep).join('/')])).sort();
const jevProfiles = (dir) => fs.readdirSync(dir).filter((name) => /^jev4_.*\.md$/.test(name)).sort();

/** How a project copy differs from the template (ignoring .claude/settings.json, which R and L must carry). */
function templateDifference(project, template) {
  const want = filesOf(template), have = filesOf(project).filter((file) => file !== '.claude/settings.json');
  const missing = want.filter((file) => !have.includes(file)), extra = have.filter((file) => !want.includes(file));
  const changed = want.filter((file) => have.includes(file)).filter((file) => sha(fs.readFileSync(path.join(project, file))) !== sha(fs.readFileSync(path.join(template, file))));
  return { missing, extra, changed };
}

export function preflight({ work, settings = [], agents = null, env = process.env, template = TEMPLATE_DIR }) {
  const problems = [];
  const report = { work, projects: {}, hookRuntime: {}, settingsFiles: [], overridingEnvironmentNames: overridingEnvNames(env), keyFromEnvironment: keyFromEnvironment(env), agents: null };
  for (const arm of ['n', 'r', 'l']) {
    const project = path.join(work, `arm-${arm}`);
    const entry = { exists: exists(project), claudeFolder: exists(path.join(project, '.claude')), claudeMd: exists(path.join(project, 'CLAUDE.md')), skillsFolder: exists(path.join(project, '.claude', 'skills')), projectHooks: null, template: null };
    report.projects[`arm-${arm}`] = entry;
    if (!entry.exists) { problems.push(`${project} does not exist`); continue; }
    if (entry.claudeMd) problems.push(`arm-${arm} has a CLAUDE.md`);
    if (entry.skillsFolder) problems.push(`arm-${arm} has a .claude/skills folder`);
    try {
      const diff = templateDifference(project, template);
      entry.template = { missing: diff.missing.length, extra: diff.extra.length, changed: diff.changed.length };
      if (diff.missing.length || diff.extra.length || diff.changed.length) problems.push(`arm-${arm} is not a fresh copy of the template (${diff.missing.length} missing, ${diff.extra.length} extra, ${diff.changed.length} changed file(s)): ${[...diff.missing, ...diff.extra, ...diff.changed].slice(0, 5).join(', ')}`);
    } catch { problems.push(`arm-${arm} cannot be compared with the template`); }
    if (arm === 'n') { if (entry.claudeFolder) problems.push('arm-n has a .claude folder: arm N must carry no hooks and no settings'); continue; }
    const config = path.join(work, `home-${arm}`, '.config', 'jev-hooks', 'config.json');
    let commands = null;
    try { commands = hookCommands(JSON.parse(fs.readFileSync(path.join(project, '.claude', 'settings.json'), 'utf8'))); } catch { /* reported below */ }
    entry.projectHooks = commands === null ? null : commands.length;
    if (!commands || commands.length === 0) problems.push(`arm-${arm} has no project hooks: run project-hooks.mjs after the last install`);
    else if (!commands.every((command) => command.includes('jev-hook') && command.includes(`'${config}'`))) problems.push(`arm-${arm}: a project hook does not point at ${config}`);
  }

  // The hook runtime of each hooked arm: the patched copy for L, the repository's product for R.
  let record = null;
  try { record = readPatchRecord(work); } catch { problems.push(`${armDir('L')}/patch.json is missing: arm L needs patch-arm-l.mjs before it is installed`); }
  if (record) {
    const off = verifyPatch({ work, record });
    report.hookRuntime.patchRecord = { ok: off.length === 0, disabledRules: record.disabledRules, patched: record.patched.map(({ file, sha256Before, sha256After }) => ({ file, sha256Before, sha256After })) };
    for (const problem of off) problems.push(`arm L patch: ${problem}`);
  }
  for (const [arm, expect] of [['r', 'repository'], ['l', 'patched']]) {
    const found = verifyInstalledRuntime(path.join(work, `home-${arm}`), record, expect);
    report.hookRuntime[`home-${arm}`] = { expected: expect === 'patched' ? 'patched copy' : 'repository product', ok: found.length === 0 };
    for (const problem of found) problems.push(`home-${arm}: ${problem}`);
  }

  for (const file of settings) {
    const entry = { file, exists: exists(file), jevHookCommands: null };
    if (entry.exists) {
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch { problems.push(`${file} cannot be read`); }
      let parsed = null; try { parsed = JSON.parse(text); } catch { /* counted from the text */ }
      entry.jevHookCommands = parsed ? hookCommands(parsed).filter((command) => command.includes('jev-hook')).length : (text.match(/jev-hook/g) ?? []).length;
      if (entry.jevHookCommands > 0) problems.push(`${file} carries ${entry.jevHookCommands} jev-hook command(s): every session, arm N included, would run them. Remove them for the run`);
    }
    report.settingsFiles.push(entry);
  }
  if (report.overridingEnvironmentNames.length) problems.push(`environment variables the hook reads before the arm's .env are set: ${report.overridingEnvironmentNames.join(', ')} (names only)`);

  // Arm L's profiles must be among arm R's, with the same bytes: the user-level folder then serves both arms.
  const agentsR = path.join(work, 'home-r', '.claude', 'agents'), agentsL = path.join(work, 'home-l', '.claude', 'agents');
  try {
    const r = jevProfiles(agentsR), l = jevProfiles(agentsL);
    const notShared = l.filter((name) => !r.includes(name) || sha(fs.readFileSync(path.join(agentsL, name))) !== sha(fs.readFileSync(path.join(agentsR, name))));
    report.armLProfiles = { files: l.length, allLightSlot: l.every((name) => /^jev4_[a-z]+_light_/.test(name)), notInArmR: notShared };
    if (l.length === 0) problems.push('home-l has no installed jev4_* profile');
    if (!report.armLProfiles.allLightSlot) problems.push('home-l has a profile that is not a light-slot profile: arm L must enable the lowest backend only');
    if (notShared.length) problems.push(`${notShared.length} profile file(s) of arm L are not in arm R's set with the same bytes: ${notShared.join(', ')}`);
  } catch { problems.push('the installed profile files of home-r and home-l cannot be listed'); }

  if (agents !== null) {
    let expected = null;
    try { expected = JSON.parse(fs.readFileSync(path.join(work, armDir('R'), 'summary.json'), 'utf8')).profileFiles; } catch { problems.push(`${armDir('R')}/summary.json is missing: prepare arm R first`); }
    let present = [];
    try { present = jevProfiles(agents); } catch { problems.push(`${agents} cannot be listed`); }
    if (Array.isArray(expected)) {
      const missing = expected.filter((name) => !present.includes(name));
      const extra = present.filter((name) => !expected.includes(name));
      const differing = expected.filter((name) => present.includes(name)).filter((name) => {
        try { return sha(fs.readFileSync(path.join(agents, name))) !== sha(fs.readFileSync(path.join(agentsR, name))); } catch { return true; }
      });
      report.agents = { folder: agents, expected: expected.length, present: present.length, missing, extra, differing };
      if (missing.length) problems.push(`${missing.length} of arm R's profile files are not in ${agents}: a rewrite to such a profile cannot run`);
      if (extra.length) problems.push(`${agents} holds ${extra.length} jev4_* file(s) that are not arm R's: ${extra.join(', ')}`);
      if (differing.length) problems.push(`${differing.length} profile file(s) in ${agents} differ from the ones installed in home-r: ${differing.join(', ')}`);
    }
  }
  return { ok: problems.length === 0, problems, ...report };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = { settings: [] };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, ''), value = argv[i + 1];
    if (!argv[i].startsWith('--') || value === undefined || !path.isAbsolute(value)) { console.error(`${argv[i]} needs an absolute path`); process.exit(64); }
    if (key === 'settings') args.settings.push(value); else if (['work', 'agents'].includes(key) && !(key in args)) args[key] = value; else { console.error(`unknown or repeated option --${key}`); process.exit(64); }
  }
  if (!args.work) { console.error('usage: preflight.mjs --work <dir> [--settings <settings file> ...] [--agents <agents folder>]'); process.exit(64); }
  const result = preflight({ work: fs.realpathSync(args.work), settings: args.settings, agents: args.agents ?? null });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
