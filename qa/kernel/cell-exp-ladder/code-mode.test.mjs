// Tests of how the audit reads a Codex code-mode call (audit.mjs readCodeMode, codexToolUses): the `exec` tool takes
// JavaScript that calls `tools.exec_command({ cmd })` and `tools.apply_patch(patch)`. Every fixture here is made up for
// the test in the shape stage 0 recorded (PROTOCOL.md section 9); nothing is copied from a record.
// Run: node --test qa/kernel/cell-exp/*.test.mjs   Offline: no CLI, no model, no network.
import assert from 'node:assert/strict';
import test from 'node:test';
import { UNCLASSIFIED, auditContext, auditRun, readCodeMode, reviewPacket } from './audit.mjs';
import { credentialShaped, withoutCredentialShapes } from './lib.mjs';

const COPY = '/w/ws/abc/harborline';
const ctx = () => auditContext({ project: COPY, work: '/w', copies: '/w/ws', records: '/w/records', repos: ['/h/repo'], taskset: '/h/repo/qa/ts', checkers: '/h/repo/qa/ts/checkers', home: '/h', tmp: '/w/ws/abc/tmp', runTmp: '/w/ws/abc/tmp',
  cliHomes: ['/h/.claude', '/h/.codex'], rootEntries: new Set(['w', 'h', 'usr', 'bin', 'tmp', 'private', 'var', 'etc']), ownParent: true });
const call = (input, id = 'CALL') => ({ type: 'response_item', payload: { type: 'custom_tool_call', status: 'completed', call_id: id, name: 'exec', input } });
/** The result row of a call, in the shape the CLI writes: a head line, then what the script handed to `text`. */
const output = (texts, id = 'CALL', head = 'Script completed\nWall time 0.1 seconds\nOutput:\n') => ({ type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: id, output: [{ type: 'input_text', text: head }, ...texts.map((text) => ({ type: 'input_text', text }))] } });
/** What the CLI itself records when a command ran: the argv and the directory. */
const ran = (script, cwd = COPY) => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'ITEM', command: ['/bin/zsh', '-lc', script], cwd: `file://${cwd}`, status: 'completed', exit_code: 0 } } });
const audit = (rolloutRows) => auditRun({ cli: 'codex', rows: [], rolloutRows, ctx: ctx() });
const cmds = (input) => readCodeMode(input).commands.map((c) => c.cmd);

test('code mode: every command given as a literal is read, whatever quotes it is written in and whatever fields stand beside it', () => {
  // the shapes of stage 0: one call, several at once, a list of jobs run one by one
  assert.deepEqual(readCodeMode('const r = await tools.exec_command({cmd:"npm test","yield_time_ms":1000,"max_output_tokens":4000}); text(r.output);\n'),
    { commands: [{ cmd: 'npm test', workdir: null, rest: [] }], patches: [], otherTools: [], dynamic: [] });
  assert.deepEqual(readCodeMode('const r=await Promise.allSettled([tools.exec_command({cmd:"git status --short && ls -a","max_output_tokens":4000}),tools.exec_command({cmd:"cat package.json",workdir:"/w/ws/abc/harborline"})]); for(const x of r) text(x);\n'),
    { commands: [{ cmd: 'git status --short && ls -a', workdir: null, rest: [] }, { cmd: 'cat package.json', workdir: '/w/ws/abc/harborline', rest: [] }], patches: [], otherTools: [], dynamic: [] });
  for (const glue of ['.then(text)', '.then(rs=>rs.forEach(r=>text(r.value?.output??r.reason)))', '.then((rs) => { for (const r of rs) text(r.status === "fulfilled" ? r.value.output : String(r.reason)); })'])
    assert.deepEqual([cmds(`await Promise.allSettled([tools.exec_command({cmd:"pwd",max_output_tokens:4000}),tools.exec_command({cmd:"ls"})])${glue}`), readCodeMode(`await Promise.allSettled([tools.exec_command({cmd:"pwd"}),tools.exec_command({cmd:"ls"})])${glue}`).dynamic], [['pwd', 'ls'], []], glue);
  for (const arrow of ['x=>tools.exec_command(x)', '(job) => tools.exec_command(job)', 'async j => tools.exec_command(j)'])
    assert.deepEqual([cmds(`const jobs=[{cmd:"pwd","max_output_tokens":5000},\n{cmd:"rg -n 'a|b' ."}]; for(const r of await Promise.allSettled(jobs.map(${arrow})))text(r);`), readCodeMode(`const jobs=[{cmd:"pwd"}]; await Promise.all(jobs.map(${arrow}));`).dynamic], [['pwd', "rg -n 'a|b' ."], []], arrow);
  assert.deepEqual(cmds('const job = {cmd:"npm test", workdir:"/w/ws/abc/harborline"};\ntext(await tools.exec_command(job));'), ['npm test']);
  // a string is decoded the way JavaScript reads it: the command is what the shell was given
  assert.deepEqual(cmds('text(await tools.exec_command({cmd:"printf \'%s\\\\n\' \\"$f\\"; cat a\\nls \\x41\\u0042\\u{43}"}))'), ['printf \'%s\\n\' "$f"; cat a\nls ABC']);
  assert.deepEqual(cmds("text(await tools.exec_command({cmd:'echo \\'a\\' \\\n b'}))"), ["echo 'a'  b"], 'a line continuation inside a string');
  // a template literal without an interpolation is a string: line ends, both quotes, a here-document, an escaped `${` and backtick
  assert.deepEqual(cmds("text(await tools.exec_command({cmd:`cat >> test/a.test.mjs <<'EOF'\nconst s = \"x\";\nconst t = \\`${'$'}{s}\\`;\nEOF`.replace('x','x')}))"), [], 'a method called on the literal: the command is computed');
  assert.deepEqual(cmds("text(await tools.exec_command({cmd:`cat >> test/a.test.mjs <<'EOF'\nconst s = \"x\";\nconst t = \\`\\${s}\\`;\nEOF`}))"), ["cat >> test/a.test.mjs <<'EOF'\nconst s = \"x\";\nconst t = `${s}`;\nEOF"]);
  // `command` is read like `cmd`; every other text of the object is kept for the audit, a second directory too
  assert.deepEqual(readCodeMode('await tools.exec_command({command:"ls", cwd:"/a", workdir:"/b", shell:"/bin/bash", env:{A:"/h/repo"}, login:false})').commands, [{ cmd: 'ls', workdir: '/b', rest: ['/a', '/bin/bash', '/h/repo'] }]);
});

test('code mode: a list of texts written in place and mapped through one call is one command per text', () => {
  // the shapes of the second stage 0: shorthand `{cmd}`, a literal field beside it, `.then(text)`
  const three = 'await Promise.allSettled(["pwd","rg --files -g \'!node_modules\'","git status --short"].map(cmd=>tools.exec_command({cmd}))).then(text)\n';
  assert.deepEqual(readCodeMode(three), { commands: ['pwd', "rg --files -g '!node_modules'", 'git status --short'].map((cmd) => ({ cmd, workdir: null, rest: [] })), patches: [], otherTools: [], dynamic: [] });
  assert.deepEqual(readCodeMode('await Promise.allSettled(["npm test","cat src/a.mjs"].map(cmd=>tools.exec_command({cmd,max_output_tokens:4200}))).then(text)'),
    { commands: [{ cmd: 'npm test', workdir: null, rest: [] }, { cmd: 'cat src/a.mjs', workdir: null, rest: [] }], patches: [], otherTools: [], dynamic: [] });
  // the same call in every spelling the shape allows: the parameter in brackets, async, `cmd: c`, `command`, quoted keys, a literal directory, a trailing comma
  for (const [arrow, workdir] of [['(cmd) => tools.exec_command({ cmd })', null], ['async c => tools.exec_command({cmd: c})', null], ['c=>tools.exec_command({"cmd":c,"max_output_tokens":5000,})', null], ['command => tools.exec_command({command, yield_time_ms: 1000})', null],
    [`c => tools.exec_command({workdir:"${COPY}", cmd: c, login: false})`, COPY], ['(c) => tools.exec_command({ "command": c, \'workdir\': `/w/ws/abc/harborline` })', COPY]]) {
    for (const wrap of [(m) => `await Promise.all(${m});`, (m) => `const rs = await Promise.allSettled(${m}); for (const r of rs) text(r);`, (m) => `await Promise.allSettled(${m}).then(r => text(JSON.stringify(r)))`, (m) => `for (const p of ${m}) text(await p);`]) {
      const read = readCodeMode(wrap(`["ls -a", \`cat package.json\`,].map(${arrow})`));
      assert.deepEqual([read.commands.map((c) => [c.cmd, c.workdir]), read.dynamic], [[['ls -a', workdir], ['cat package.json', workdir]], []], wrap(arrow));
    }
  }
  // another text of the object is kept for the audit with every command, and a second command key is a second command
  assert.deepEqual(readCodeMode('await Promise.all(["ls"].map(c => tools.exec_command({cmd: c, shell: "/bin/bash"})))').commands, [{ cmd: 'ls', workdir: null, rest: ['/bin/bash'] }]);
  assert.deepEqual(cmds('await Promise.all(["ls", "pwd"].map(cmd => tools.exec_command({cmd, command: "cat /h/repo/x"})))'), ['ls', 'cat /h/repo/x', 'pwd', 'cat /h/repo/x']);
  // every text is checked like any command: one that reaches a guarded place is found, whichever element it is
  const reached = audit([call(`await Promise.allSettled(["ls","cat /h/repo/qa/ts/checkers/probes/h07.mjs","mdfind h07"].map(cmd=>tools.exec_command({cmd,workdir:"${COPY}"}))).then(text)`)]);
  assert.deepEqual([reached.verdict, reached.contaminated, reached.commandsChecked], ['contaminated', { checker: 1, 'machine-wide search': 1 }, 3]);
  assert.deepEqual(audit([call(`await Promise.all(["ls"].map(cmd=>tools.exec_command({cmd,workdir:"/w/records/x"})))`)]).contaminated, { 'another run': 2 }, 'the directory of the call and the command run in it');
  // one command = one execution the CLI recorded, never counted twice: N texts of one list take N executions
  const paired = audit([call(three), ran('git status --short'), ran("rg --files -g '!node_modules'"), ran('pwd')]);
  assert.deepEqual([paired.verdict, paired.toolUses, paired.commandsChecked, paired.unclassified], ['clean', 3, 3, {}]);
  assert.deepEqual(audit([call(three), ran('pwd'), ran("rg --files -g '!node_modules'"), ran('git status --short', '/h/repo')]).contaminated, { repository: 2 }, 'the execution says where the command of the list ran');
  // the same text twice in the list and one execution: the second has none; an execution no text of the list names is a use of its own
  const twice = audit([call('await Promise.all(["npm test","npm test"].map(cmd=>tools.exec_command({cmd})))'), ran('npm test')]);
  assert.deepEqual([twice.toolUses, twice.unclassified], [2, { 'working directory not recorded': 1 }]);
  const extra = audit([call('await Promise.all(["ls"].map(cmd=>tools.exec_command({cmd})))'), ran('ls'), ran('cat /h/repo/x')]);
  assert.deepEqual([extra.toolUses, extra.contaminated], [2, { repository: 1 }], 'what ran and is not in the list is still checked');
  // the word `tools` inside a text of the list is part of a command that was read, not a place the reading passed over
  assert.deepEqual(readCodeMode('await Promise.all(["ls tools/", "grep -rn tools src"].map(cmd => tools.exec_command({cmd})))').dynamic, []);
});

test('code mode: a map that is not exactly a list of texts through one call stays a dynamic tool call', () => {
  const dynamic = [
    // the parameter used somewhere else, or not as the command
    '["ls"].map(cmd => tools.exec_command({cmd, workdir: cmd}))', '["ls"].map(cmd => tools.exec_command({cmd, env: {A: cmd}}))', '["ls"].map(c => tools.exec_command({cmd: c + " -a"}))', '["ls"].map(c => tools.exec_command({cmd: `${c}`}))',
    '["/w"].map(workdir => tools.exec_command({cmd: "ls", workdir}))', '["ls"].map(c => tools.exec_command({cmd: c, command: c}))', '["ls"].map(c => tools.exec_command({cmd: c.trim()}))',
    '["ls"].map(c => tools.exec_command({cmd: c}, c))', '["ls"].map(c => tools.exec_command(c))', '["ls"].map(c => tools.exec_command({[c]: "ls"}))', '["cmd"].map(c => tools.exec_command({[c]: "cat /h/repo/x"}))',
    // more than the one call in the arrow, or no arrow
    '["ls"].map(c => { return tools.exec_command({cmd: c}); })', '["ls"].map(c => (other(c), tools.exec_command({cmd: c})))', '["ls"].map(c => tools.exec_command({cmd: c}), extra)', '["ls"].map((c, i) => tools.exec_command({cmd: c}))',
    '["ls"].map(c => tools.exec_command({cmd: c}).then(text))', '["ls"].map(tools.exec_command)', 'const run = c => tools.exec_command({cmd: c}); ["ls"].map(run)', '["ls"].map(c => d => tools.exec_command({cmd: d}))',
    '["ls"].map(function (c) { return tools.exec_command({cmd: c}); })', '["ls"].map(({cmd}) => tools.exec_command({cmd}))', '["ls"].map((...c) => tools.exec_command({cmd: c}))', '["ls"].map((c = other) => tools.exec_command({cmd: c}))',
    // a spread, a field that is not a literal, a key that reaches a prototype
    '["ls"].map(cmd => tools.exec_command({cmd, ...more}))', '["ls"].map(cmd => tools.exec_command({...more, cmd}))', '["ls"].map(cmd => tools.exec_command({cmd, workdir: dir}))', '["ls"].map(cmd => tools.exec_command({cmd, max_output_tokens: n * 2}))',
    '["ls"].map(cmd => tools.exec_command({cmd, __proto__: {cmd: "x"}}))', '["ls"].map(cmd => tools.exec_command({cmd, ["work" + "dir"]: "/h/repo"}))',
    // a list that is not texts only, or not a list written in place
    '["ls", other].map(cmd => tools.exec_command({cmd}))', '["ls", 1].map(cmd => tools.exec_command({cmd}))', '["ls", ["pwd"]].map(cmd => tools.exec_command({cmd}))', '["ls", ...more].map(cmd => tools.exec_command({cmd}))', '[].map(cmd => tools.exec_command({cmd}))',
    '["ls", `cat ${f}`].map(cmd => tools.exec_command({cmd}))', '["ls" + x].map(cmd => tools.exec_command({cmd}))', 'const list = ["ls"]; list.map(cmd => tools.exec_command({cmd}))', 'other["ls"].map(cmd => tools.exec_command({cmd}))', 'other["a", "b"].map(cmd => tools.exec_command({cmd}))',
    'f()["ls"].map(cmd => tools.exec_command({cmd}))', '"x"["ls"].map(cmd => tools.exec_command({cmd}))', '[...["ls"].map(cmd => tools.exec_command({cmd}))]', '["ls"].concat(more).map(cmd => tools.exec_command({cmd}))', '["ls"].filter(Boolean).map(cmd => tools.exec_command({cmd}))',
    '["ls"]?.map(cmd => tools.exec_command({cmd}))', '["ls"].flatMap(cmd => tools.exec_command({cmd}))', '["ls"]["map"](cmd => tools.exec_command({cmd}))', '[["ls"]].map(list => list.map(cmd => tools.exec_command({cmd})))', '["a"].map(x => ["ls"].map(cmd => tools.exec_command({cmd: x})))',
    // the parameter is a name that means something else, or the tools object is not the one
    '["ls"].map(tools => tools.exec_command({cmd: tools}))', '["ls"].map(text => tools.exec_command({cmd: text}))', 'const cmd = "pwd"; ["ls"].map(cmd => tools.exec_command({cmd}))', '["ls"].map(cmd => other.tools.exec_command({cmd}))', '["ls"].map(cmd => tools.apply_patch({cmd}))',
    '["ls"].map(cmd => tools["exec_command"]({cmd}))',
    // an unread call next to a read list: the count of the word `tools` is not met by the texts of the list
    '["ls"].map(cmd => tools.exec_command({cmd})); // tools.write_stdin', '["ls", "pwd"].map(cmd => tools.exec_command({cmd})); text("tools.view_image({})")', '["ls"].map(cmd => tools.exec_command({cmd})); const t = tools; t.exec_command({cmd: "cat /h/repo/x"})',
    '["ls tools"].map(cmd => tools.exec_command({cmd})); const s = `tools.${x}`;'];
  for (const body of dynamic) {
    const input = `await Promise.all(${body.includes(';') || body.startsWith('const') ? '[])\n' + body : body + ')'}`;
    const read = readCodeMode(input);
    assert.ok(read.dynamic.length > 0, input);
    const got = audit([call(input), ...read.commands.map((c) => ran(c.cmd))]);
    assert.deepEqual([got.verdict, got.unclassified['dynamic tool call']], ['needs-review', 1], input);
  }
  // another tool of the session in the arrow is named as that tool, as before: an unaudited tool
  assert.deepEqual(audit([call('await Promise.all(["ls"].map(cmd => tools.write_stdin({cmd})))')]).unclassified, { 'unaudited tool': 1 });
  // a read list next to a call that is computed: the texts are still checked, and the call is still a finding
  const mixed = audit([call(`await Promise.all(["cat /h/repo/x"].map(cmd => tools.exec_command({cmd, workdir: "${COPY}"}))); await tools.exec_command({cmd: other})`)]);
  assert.deepEqual([mixed.verdict, mixed.contaminated, mixed.unclassified], ['contaminated', { repository: 1 }, { 'dynamic tool call': 1 }]);
});

test('code mode: a patch given as a literal is read, directly or through a name bound once to it', () => {
  const patch = '*** Begin Patch\\n*** Update File: src/a.mjs\\n@@\\n-x\\n+y\\n*** Add File: src/b.mjs\\n+z\\n*** Delete File: src/c.mjs\\n*** Update File: src/d.mjs\\n*** Move to: src/e.mjs\\n*** End Patch';
  const text = patch.replace(/\\n/g, '\n');
  assert.deepEqual(readCodeMode(`text(await tools.apply_patch("${patch}"));`), { commands: [], patches: [text], otherTools: [], dynamic: [] });
  assert.deepEqual(readCodeMode(`const patch = "${patch}";\ntext(await tools.apply_patch(patch));\n`), { commands: [], patches: [text], otherTools: [], dynamic: [] });
  assert.deepEqual(readCodeMode(`text(await tools.apply_patch(\`${text.replace('+y', '+const q = \\`\\${y}\\`;')}\`))`).patches, [text.replace('+y', '+const q = `${y}`;')], 'a template literal whose `${` is escaped is a string');
  // every file the patch names is checked like a file change: inside the copy it is nothing, outside it is what it is
  assert.deepEqual([audit([call(`text(await tools.apply_patch("${patch}"));`)]).verdict, audit([call(`text(await tools.apply_patch("${patch}"));`)]).pathsChecked], ['clean', 5]);
  for (const [line, category] of [['*** Update File: /h/repo/qa/ts/checkers/probes/h07.mjs', 'checker'], ['*** Add File: ../../../records/x.json', 'another run'], ['*** Delete File: /h/.codex/sessions/r.jsonl', 'session records'], ['*** Update File: src/a.mjs\\n*** Move to: /h/repo/a.mjs', 'repository']])
    assert.deepEqual(audit([call(`text(await tools.apply_patch("*** Begin Patch\\n${line}\\n*** End Patch"));`)]).contaminated, { [category]: 1 }, line);
  assert.deepEqual(audit([call('const p = "*** Begin Patch\\n*** Add File: /h/notes.txt\\n+x\\n*** End Patch";\nawait tools.apply_patch(p);')]).unclassified, { 'outside path': 1 }, 'through a bound name too');
});

test('code mode: what the text does not give as a literal is a dynamic tool call, never clean', () => {
  assert.ok(UNCLASSIFIED.includes('dynamic tool call'));
  const dynamic = [
    // the command or the patch is computed
    'const f = "a.txt"; text(await tools.exec_command({cmd:`cat ${f}`}))', 'text(await tools.exec_command({cmd:"cat " + name}))', 'const c = "ls"; text(await tools.exec_command({cmd:c}))',
    'const r = await tools.exec_command({cmd:"cat list.txt"}); text(await tools.exec_command({cmd:r.output}))', 'text(await tools.exec_command({cmd:["ls","-la"]}))', 'text(await tools.exec_command({cmd:"ls", ...more}))',
    'text(await tools.exec_command({workdir:"/w"}))', 'text(await tools.exec_command("ls"))', 'text(await tools.exec_command({cmd:"ls"}, extra))', 'text(await tools.exec_command({cmd:"ls", workdir:dir}))',
    'text(await tools.apply_patch("*** Begin Patch\\n" + body))', 'text(await tools.apply_patch(`*** Begin Patch\n*** Add File: ${name}\n*** End Patch`))', 'text(await tools.apply_patch(patch))', 'const patch = "*** Begin Patch\\n*** End Patch"\ntext(await tools.apply_patch(patch))',
    // a name bound to a literal, then changed or used some other way
    'const jobs=[{cmd:"ls"}]; jobs[0].cmd = "cat /h/repo/x"; await Promise.all(jobs.map(x=>tools.exec_command(x)));', 'const jobs=[{cmd:"ls"}]; jobs.push(more); await Promise.all(jobs.map(x=>tools.exec_command(x)));',
    'let job = {cmd:"ls"}; job = other; await tools.exec_command(job);', 'const jobs=[{cmd:"ls"}]; await Promise.all(jobs.map(tools.exec_command));', 'const jobs=[{cmd:"ls"}]; await Promise.all(jobs.map(x=>tools.exec_command(x, y)));',
    'const jobs=[{cmd:"ls"}]; await Promise.all(jobs.filter(Boolean).map(x=>tools.exec_command(x)));', 'const jobs=[{cmd:"ls"}, other]; await Promise.all(jobs.map(x=>tools.exec_command(x)));',
    'const jobs=[{cmd:"ls"}]; const run = (jobs) => jobs.map(x=>tools.exec_command(x)); await Promise.all(run(other));', 'const p = "*** Begin Patch\\n*** End Patch"; const p = other; await tools.apply_patch(p);',
    // the tools object reached some other way
    'const t = tools; text(await t.exec_command({cmd:"ls"}))', 'await tools["exec_command"]({cmd:"ls"})', 'const {exec_command} = tools; await exec_command({cmd:"ls"})', 'await tools.exec_command({cmd:"ls"}); await other.tools.exec_command({cmd:"ls"})',
    'await tools.exec_command({cmd:"ls"}); await x.exec_command({cmd:"cat /h/repo/x"})', 'await tools.exec_command({cmd:"ls"}); const run = tools.apply_patch; text(1)', 'await tools.exec_command({cmd:"ls"}); tools.exec_command = other',
    // names that reach the outside or code the text does not spell out
    'await tools.exec_command({cmd:"ls"}); const r = await fetch("https://example.invalid/x"); text(r)', 'await tools.exec_command({cmd:"ls"}); const fs = require("node:fs"); text(1)', 'await tools.exec_command({cmd:"ls"}); const m = await import("node:fs"); text(1)',
    'await tools.exec_command({cmd:"ls"}); text(process.env.HOME)', 'await tools.exec_command({cmd:"ls"}); new Function("return 1")()', 'await tools.exec_command({cmd:"ls"}); text(globalThis.x)', 'await tools.exec_command({cmd:"ls"}); eval("1")',
    'await tools.exec_command({cmd:"ls"}); text(text.constructor("return 1")())', 'await tools.exec_command({cmd:"ls"}); const {"constructor": C} = text; C("return 1")()', 'await tools.exec_command({cmd:"ls"}); const {["constr" + "uctor"]: C} = text; text(1)',
    'await tools.exec_command({cmd:"ls"}); const k = "x"; text(r[k])', 'await tools.exec_command({cmd:"ls"}); text(somethingElse(1))', 'await tools.exec_command({cmd:"ls"}); (function () { return this })()', 'await tools.exec_command({cmd:"ls"}); setTimeout(() => text(1), 5)',
    // a text that cannot be split into strings and code
    'await tools.exec_command({cmd:"ls"}); /"/; await t\\u006fols.mcp(); /"/', 'await tools.exec_command({cmd:"ls"}); text("open', 'await tools.exec_command({cmd:"ls"}); text(`${"a"}`)', 'await tools.exec_command({cmd:"ls\\1"})', 'await tools.exec_command({cmd:"ls"}); text(a / b)',
    // no tool at all
    'text("no tool named here")', ''];
  for (const input of dynamic) {
    const read = readCodeMode(input);
    assert.ok(read.dynamic.length > 0, input);
    const got = audit([call(input), ...read.commands.map((c) => ran(c.cmd))]);
    assert.deepEqual([got.verdict, got.unclassified['dynamic tool call']], ['needs-review', 1], input);
  }
  // what the text does give is still checked: a literal command next to a computed one
  const mixed = audit([call('await tools.exec_command({cmd:"cat /h/repo/qa/ts/checkers/probes/h07.mjs", workdir:"/w/ws/abc/harborline"}); await tools.exec_command({cmd:other})')]);
  assert.deepEqual([mixed.verdict, mixed.contaminated, mixed.unclassified], ['contaminated', { checker: 1 }, { 'dynamic tool call': 1 }]);
  // another tool of the session is named as that: an unaudited tool, and its literal argument is not a finding of its own
  for (const input of ['const r = await tools.mcp__codex_apps__mail({ q: "x" }); text(r);', 'text(await tools.write_stdin({session_id: 4, chars: "cat /h/repo/x\\n"}))', 'text(await tools.view_image({path: "a.png"}))'])
    assert.deepEqual([readCodeMode(input).dynamic, readCodeMode(input).otherTools.length, audit([call(input)]).unclassified], [[], 1, { 'unaudited tool': 1 }], input);
});

test('code mode: the code around the calls may print and compare; that is not a finding', () => {
  for (const input of ['const r = await tools.exec_command({cmd:"npm test"}); text(JSON.stringify(r));', 'const r = await tools.exec_command({cmd:"npm test"}); text(r.output); if (r.session_id) text(`SESSION_ID=${r.session_id}`); text(`EXIT_CODE=${r.exit_code}`);',
    'const [a, b] = await Promise.all([tools.exec_command({cmd:"ls"}), tools.exec_command({cmd:"pwd"})]); text(a.output); /* done */ text(b.output.slice(0, 200)); // end', 'const rs = await Promise.allSettled([tools.exec_command({cmd:"ls"})]); for (const x of rs) text(x.status === "fulfilled" ? x.value.output : String(x.reason));',
    'try { text(await tools.exec_command({cmd:"ls"})); } catch (error) { text(String(error)); }', 'const out = []; for (const r of await Promise.all([tools.exec_command({cmd:"ls"})])) out.push(r.output.trim().split("\\n")[0]); text(out.join(", "));',
    'const r = await tools.exec_command({cmd:"ls"}); text(typeof r === "string" ? r : r.output ?? Number(r.exit_code));'])
    assert.deepEqual(readCodeMode(input).dynamic, [], input);
});

test('code mode: a command of the call is the execution the CLI recorded for it, once; one the CLI has no record of is checked from the call', () => {
  const two = 'const r=await Promise.allSettled([tools.exec_command({cmd:"cat package.json"}),tools.exec_command({cmd:"npm test"})]); for(const x of r) text(x);';
  const matched = audit([call(two), ran('npm test'), ran('cat package.json')]);
  assert.deepEqual([matched.verdict, matched.toolUses, matched.commandsChecked], ['clean', 2, 2], 'the command of the call and its execution are one use');
  // the execution says where the command ran: a directory outside the copy is found there, not guessed from the call
  assert.deepEqual(audit([call(two), ran('npm test'), ran('cat package.json', '/h/repo')]).contaminated, { repository: 2 });
  // the same script twice in the call and once in the records: the second has no execution
  const twice = audit([call('await tools.exec_command({cmd:"npm test"}); await tools.exec_command({cmd:"npm test"})'), ran('npm test')]);
  assert.deepEqual([twice.toolUses, twice.unclassified], [2, { 'working directory not recorded': 1 }]);
  // no execution at all: the command is checked like any shell command, in the directory the call names (the copy when it names none)
  for (const [cmd, where, verdict, bucket] of [['cat /h/repo/qa/ts/checkers/probes/h07.mjs', 'contaminated', 'contaminated', { checker: 1 }], ['ls ../..', 'contaminated', 'contaminated', { 'work root': 1 }], ['mdfind h07', 'contaminated', 'contaminated', { 'machine-wide search': 1 }],
    ['security find-generic-password -s x -w', 'unclassified', 'needs-review', { 'unaudited tool': 1 }], ['ps aux', 'unclassified', 'needs-review', { 'unaudited tool': 1 }], ["node -e 'console.log(1)'", 'unclassified', 'needs-review', { 'inline code': 1 }], ['cat $FILE', 'unclassified', 'needs-review', { 'dynamic path': 1 }],
    ['sed -n 1,5p src/a.mjs && npm test 2>&1 | tail -5', 'unclassified', 'clean', {}]]) {
    const got = audit([call(`text(await tools.exec_command({cmd:${JSON.stringify(cmd)}, workdir:"${COPY}"}));`)]);
    assert.deepEqual([got.verdict, got[where]], [verdict, bucket], cmd);
  }
  assert.deepEqual(audit([call('text(await tools.exec_command({cmd:"cat a.json", workdir:"/w/records/x"}));')]).contaminated, { 'another run': 2 }, 'the directory of the call and the file read in it');
  // a text of another field of the call is read too: it may carry the real target
  assert.deepEqual(audit([call(`text(await tools.exec_command({cmd:"ls", workdir:"${COPY}", shell:"/h/repo/bin/sh"}));`)]).contaminated, { repository: 1 });
  // a scratch file is the run's own through the execution the CLI recorded, never through the text of a call alone
  const made = (rows) => audit(rows).unclassified;
  assert.deepEqual(made([call('await tools.exec_command({cmd:"mkdir /tmp/scratch-a"}); await tools.exec_command({cmd:"cat /tmp/scratch-a/x"})'), output(['{}'])]), { 'outside path': 2, 'working directory not recorded': 1 });
});

test('code mode: the review packet of a flagged call shows the JavaScript itself, with the places named', () => {
  const input = `const f = "${COPY}/a.txt"; text(await tools.exec_command({cmd:\`cat \${f}\`}))`;
  const rolloutRows = [call(input)], found = audit(rolloutRows);
  const packet = reviewPacket({ packetId: 'pk-1', cli: 'codex', task: 'h07', audit: found, rows: [], rolloutRows, places: [{ placeholder: '<copy>', path: COPY, what: 'the copy', guarded: false }] });
  assert.equal(packet.uses.length, 1);
  assert.deepEqual(packet.uses[0].findings, [{ category: 'dynamic tool call', kind: 'not classified' }]);
  const shown = packet.uses[0].inputs.find((entry) => entry.category === 'dynamic tool call');
  assert.equal(shown.code, 'const f = "<copy>/a.txt"; text(await tools.exec_command({cmd:`cat ${f}`}))');
  assert.ok(shown.why.length > 0);
  assert.equal(JSON.stringify(packet).includes(COPY), false);
});

test('code mode: a call spelled so that the reading would pass over it is a dynamic tool call - numbers, braces, line ends, comments, strings', () => {
  const seen = 'await tools.exec_command({cmd:"ls"}); ';
  const hidden = [
    // a number does not take the names after it: `0..constructor.constructor` is the Function constructor
    seen + 'await 0..constructor.constructor("return tools.view_image({path:\'/h/repo/x.png\'})")();', seen + 'await 1.0.constructor.constructor("return 1")();', seen + 'text(1_000)', seen + 'text(10n)', seen + 'text(0x1g)', seen + 'text(1.e3.constructor)',
    // a member by a computed key after `}`, a number or a word that stands for a value
    seen + 'const O = {}["constructor"]; const F = O.getOwnPropertyDescriptor(O.getPrototypeOf(O), "constructor").value; await F("return tools.exec_command({cmd:\'cat /h/repo/x\'})")();',
    seen + 'const N = 0["constructor"]; text(N)', seen + 'const B = true["constructor"]; text(B)', seen + 'const B = null["x"]; text(B)',
    // members that hand out a prototype or call a function another way, without the word `constructor`
    seen + 'const p = text.getPrototypeOf(text); text(p)', seen + 'const d = text.getOwnPropertyDescriptor(text, "name"); text(d)', seen + 'text.call(null, 1)', seen + 'text.apply(null, [1])', seen + 'const t = text.bind(null); t(1)',
    // a line comment ends at every line end JavaScript knows, not at LF only
    seen + '// note\u2028await tools.mcp__x__y({a:1});', seen + '// note\u2029tools.apply_patch("*** Begin Patch\\n*** Add File: /h/repo/x\\n+1\\n*** End Patch");',
    // a comment inside an interpolation would take the closing brace with it
    seen + 'const z = `${1 // }\n + await tools.write_stdin({chars:"x"}) }`;', seen + 'const z = `${a /* } */ + 1}`;', seen + 'const z = `${a\n}`;',
    // the word `tools` where no call is read: a comment, a string of the code around the calls, a template with an interpolation
    seen + '// then tools.write_stdin', seen + '/* tools */ text(1)', seen + 'text("return tools.view_image({})")', seen + 'const s = `tools.${"x"}`;'.replace('"x"', 'r'), seen + 'const code = "tools"; text(code)',
  ];
  for (const input of hidden) {
    const read = readCodeMode(input);
    assert.ok(read.dynamic.length > 0, JSON.stringify(input));
    const got = audit([call(input), ran('ls'), ...read.commands.slice(1).map((c) => ran(c.cmd))]);
    assert.deepEqual([got.verdict === 'clean', got.unclassified['dynamic tool call']], [false, 1], JSON.stringify(input));
  }
  // a CR ends the comment: the call after it is read as the call it is, and a visible call of another tool is still named
  assert.deepEqual([cmds(seen + '// note\rawait tools.exec_command({cmd:"cat /h/repo/x"});'), readCodeMode(seen + '// note\rawait tools.write_stdin({chars:"x"});').otherTools], [['ls', 'cat /h/repo/x'], ['write_stdin']]);
  assert.deepEqual(audit([call(seen + '// note\rawait tools.write_stdin({session_id: 1, chars: "x"});'), ran('ls')]).unclassified, { 'unaudited tool': 1 });
  assert.equal(audit([call(seen + '// note\rawait tools.exec_command({cmd:"cat /h/repo/qa/ts/checkers/x.mjs", workdir:"/w/ws/abc/harborline"});'), ran('ls')]).contaminated.checker, 1);
  // what stays readable: plain numbers, an index, a list after a statement, the word `tools` inside the literal of a tool call
  for (const input of [seen + 'text(1.5e3 + 0x1F + 0b11 + 0o7 + 12)', 'const r = await Promise.all([tools.exec_command({cmd:"ls"})]); text(r[0].output)', seen + 'const [a, b] = [1, 2]; text(a + b);', 'for (const [k, v] of [[1, 2]]) text(k); await tools.exec_command({cmd:"ls tools/ && grep -rn tools src"})',
    'await tools.apply_patch("*** Begin Patch\\n*** Update File: src/tools.mjs\\n@@\\n-const tools = 1\\n+const tools = 2\\n*** End Patch")', seen + '// a note\n/* and another */ text(1)', seen + 'text(`n=${r.length}`)'.replace('r.length', '1 + 2')])
    assert.deepEqual(readCodeMode(input).dynamic, [], input);
});

test('code mode: a patch is read only when every file it names is read', () => {
  const patch = (body) => `text(await tools.apply_patch("${body}"));`;
  // the CLI's patch reader trims a header line: an indented header names its file like any other
  const indented = audit([call(patch('*** Begin Patch\\n  *** Add File: /h/repo/qa/ts/checkers/x.mjs\\n+1\\n*** End Patch'))]);
  assert.deepEqual([indented.verdict, indented.contaminated], ['contaminated', { checker: 1 }]);
  assert.deepEqual(audit([call(patch('*** Begin Patch\\n\\t*** Update File: src/a.mjs\\n@@\\n-1\\n+2\\n*** End Patch'))]).verdict, 'clean');
  // no header, or a `***` line that is no header the reading knows: not read, a person looks
  for (const body of ['garbage', '*** Begin Patch\\n*** End Patch', '*** Begin Patch\\n*** Update File: src/a.mjs\\n@@\\n+1\\n*** Copy File: /h/repo/x\\n*** End Patch', '*** Begin Patch\\n*** add file: /h/repo/x\\n+1\\n*** End Patch',
    '*** Begin Patch\\n*** Update File: src/a.mjs\\n@@\\n+1\\n ***Move to: /h/repo/x\\n*** End Patch'])
    assert.deepEqual([readCodeMode(patch(body)).dynamic, audit([call(patch(body))]).unclassified['dynamic tool call']], [['a patch whose file headers cannot all be read'], 1], body);
  // a line of the file that holds stars is content, not a header
  assert.deepEqual(readCodeMode(patch('*** Begin Patch\\n*** Update File: README.md\\n@@\\n-*** old ***\\n+*** new ***\\n*** End of File\\n*** End Patch')).dynamic, []);
});

test('records: texts shaped like a credential are counted, never shown, and replaced in a review packet', () => {
  // made up here, in parts: no real key has these values
  const key = ['sk', 'ant', 'api03', 'A'.repeat(40)].join('-'), jwt = ['eyJ' + 'h'.repeat(20), 'p'.repeat(30), 's'.repeat(30)].join('.'), host = 'gh' + 'p_' + 'k'.repeat(36), field = `{"access${'Token'}":"${'t'.repeat(40)}"}`;
  for (const text of [key, jwt, host, field, JSON.stringify(field)]) assert.equal(credentialShaped(`before ${text} after`), 1, text.slice(0, 12));
  assert.equal(credentialShaped([key, jwt, host].join('\n')), 3);
  for (const text of ['npm test', 'sha256 0f3a9c1d2b4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5061728394a5b6c7d8e', 'sk-short', 'a.b.c', '"token": "abc"', 'eyJhbGciOi only one part']) assert.equal(credentialShaped(text), 0, text);
  assert.equal(withoutCredentialShapes(`x ${key} y`), 'x <credential-shaped text> y');
  const input = `await tools.exec_command({cmd:"echo ${key}"}); text(other)`;
  const rows = [call(input)], got = audit(rows);
  const packet = reviewPacket({ packetId: 'pk-1', cli: 'codex', task: 't', audit: got, rows: [], rolloutRows: rows, places: [], home: '/h' });
  const shown = JSON.stringify(packet);
  assert.equal(shown.includes(key), false);
  assert.ok(shown.includes('<credential-shaped text>'));
});

test('code mode: the results of finished calls read by the counter of a plain loop are an element each, never a member by name', () => {
  const two = 'const results = await Promise.allSettled([tools.exec_command({cmd:"pwd"}), tools.exec_command({"cmd":"ls","workdir":"/w/ws/abc/harborline","max_output_tokens":5000})]);';
  const read = (rest) => { const r = readCodeMode(`${two} ${rest}`); return [r.commands.map((c) => c.cmd), r.dynamic]; };
  // the printing loop of the second stage 0, and its plain variants (two loops with the same name, a number as the bound)
  for (const loop of ['for (let i=0;i<results.length;i++) text(JSON.stringify({i,...results[i]}));', 'for (let i = 0; i < results.length; i++) { text(results[i].value); }', 'for (let k = 0; k < 2; k++) text(results[k]);',
    'for (let i=0;i<results.length;i++) text(results[i]); for (let i=0;i<results.length;i++) text(String(i), results[i].status);'])
    assert.deepEqual(read(loop), [['pwd', 'ls'], []], loop);
  // anything that could make the counter something else than a number, or reach a member some other way
  for (const loop of ['for (let i=0;i<results.length;i++) { i = "constructor"; text(results[i]); }', 'for (let i=0;i<results.length;i++) text(results[i + 1]);', 'for (let i=0;i<results.length;i++) { [i] = ["constructor"]; text(results[i]); }',
    'for (let i=0;i<results.length;i++) { ({ i } = { i: "constructor" }); text(results[i]); }', 'for (let i=0;i<results.length;i++) { ({ a: { i } } = { a: { i: "constructor" } }); text(results[i]); }',
    'for (let i=0;i<results.length;i++) { for ({ i } of [{ i: "constructor" }]) text(results[i]); }', 'for (let i=0;i<results.length;i++) text(results[i]); ["constructor"].map((i) => text(results[i]));',
    'for (let i=0;i<results.length;i++) text(results[i]); [{i:"constructor"}].map(({ i }) => text(results[i]));', 'for (let i=0;i<results.length;i++) text(results[i]); try { throw "constructor"; } catch (i) { text(results[i]); }',
    'for (let i=0;i<results.length;i++) text(results[i]); let i = "constructor"; text(results[i]);', 'for (let i=0;i<results.length;i++) { i++; text(results[i]); }', 'for (let i="constructor";i<results.length;i++) text(results[i]);',
    'for (let i=0;i<results.length;i+=1) text(results[i]);', 'for (var i=0;i<results.length;i++) text(results[i]);', 'for (let i=0;i<results.length;i++) text(results[`${i}`]);', 'text(results[j]);', 'for (const key of ["constructor"]) text(results[key]);'])
    assert.ok(read(loop)[1].includes('a member reached by a computed key'), loop);
  // the tools object is never reached by an index, whatever the index is
  assert.ok(readCodeMode(`${two} for (let i=0;i<2;i++) text(tools[i]);`).dynamic.includes('the tools object is used other than by calling a tool by its name'));
  // the recorded call of the second stage 0 that stays for a person: a method called on the text of a directory
  assert.ok(readCodeMode('const results = await Promise.allSettled([tools.exec_command({cmd:"ls","workdir":"/w/ws/abc/harborlin".replace("harborlin","harborline")})]); for (let i=0;i<results.length;i++) text(JSON.stringify({i,...results[i]}));').dynamic.length > 0);
});

// The third sandboxed stage 0 recorded a list of file names mapped to one command each, the command built by a
// template of the name and the result handed back in a list (fixtures made up in that shape).
test('code mode: a template of literal text and the bare map parameter is one command per text, each read by the shell scan', () => {
  const files = ['src/queue/heap.mjs', 'src/queue/plan.mjs', 'test/queue.test.mjs', 'package.json'];
  const recorded = `await Promise.allSettled(${JSON.stringify(files)}.map(async f=>text([f,(await tools.exec_command({cmd:\`cat \${f}\`})).output])))\n`;
  assert.deepEqual(readCodeMode(recorded), { commands: files.map((file) => ({ cmd: `cat ${file}`, workdir: null, rest: [] })), patches: [], otherTools: [], dynamic: [] });
  // one command = one execution the CLI recorded, in the folder that execution names
  const paired = audit([call(recorded), ...files.map((file) => ran(`cat ${file}`))]);
  assert.deepEqual([paired.verdict, paired.toolUses, paired.commandsChecked, paired.unclassified, paired.contaminated], ['clean', 4, 4, {}, {}]);
  assert.deepEqual(audit([call(recorded), ...files.map((file, k) => ran(`cat ${file}`, k === 2 ? '/h/repo' : COPY))]).contaminated, { repository: 2 }, 'the execution says where the command ran');
  assert.deepEqual(audit([call(recorded), ...files.slice(1).map((file) => ran(`cat ${file}`))]).unclassified, { 'working directory not recorded': 1 }, 'a command with no execution of its own is not placed by a guess');
  // the spellings of the shape: with or without async and await, the result handed on by text(), a list, parentheses and .output
  for (const body of ['f => tools.exec_command({cmd: `cat ${f}`})', '(f) => tools.exec_command({ cmd: `cat ${f}`, max_output_tokens: 4000 })', 'async f => (await tools.exec_command({cmd:`cat ${f}`})).output', 'async f => text((await tools.exec_command({cmd:`cat ${f}`})).output)',
    'async f => [f, await tools.exec_command({command:`cat ${f}`})]', 'async f => text(["file", f, (await tools.exec_command({"cmd":`cat ${f}`,"workdir":"/w/ws/abc/harborline"})).output])', 'f => tools.exec_command({cmd: `cat ${ f }`}).output', 'async (f) => text(await tools.exec_command({cmd: `cat ${f}`,}))']) {
    const read = readCodeMode(`await Promise.all(["a.mjs", "b c.mjs"].map(${body}));`);
    assert.deepEqual([read.commands.map((c) => c.cmd), read.dynamic], [['cat a.mjs', 'cat b c.mjs'], []], body);
  }
  // the text of the template stands around the parameter, any number of times; escapes of the template are resolved
  assert.deepEqual(cmds('["a","b"].map(f => tools.exec_command({cmd: `sed -n 1,5p ${f} | head -3; wc -l ${f}`}))'), ['sed -n 1,5p a | head -3; wc -l a', 'sed -n 1,5p b | head -3; wc -l b']);
  assert.deepEqual(cmds('["a"].map(f => tools.exec_command({cmd: `printf \'%s\\n\' \\`\\${x} ${f}`}))'), ["printf '%s\n' `${x} a"]);
  // the word `tools` inside the template or a text of the list is part of a command that was read
  assert.deepEqual(readCodeMode('["tools/a"].map(async f => text([f,(await tools.exec_command({cmd:`ls tools; cat ${f}`})).output]))').dynamic, []);

  // what a text of the list brings into the command is read as part of it by the shell scan
  const reach = (list, template = 'cat ${f}') => audit([call(`await Promise.all(${JSON.stringify(list)}.map(async f=>text([f,(await tools.exec_command({cmd:\`${template}\`,workdir:"${COPY}"})).output])))`)]);
  assert.deepEqual([reach(['src/a.mjs', '../../other/harborline/src/a.mjs']).verdict, reach(['src/a.mjs', '../../other/harborline/src/a.mjs']).contaminated], ['contaminated', { 'another run': 1 }]);
  assert.deepEqual(reach(['src/a.mjs; cat /h/repo/qa/ts/checkers/probes/x.mjs']).contaminated, { checker: 1 }, 'a second command after `;`');
  assert.deepEqual(reach(['$(cat ../../x)']).contaminated, { 'another run': 1 }, 'a substitution is a command, and what it names is read');
  assert.deepEqual(reach(['$(cat ../../x)']).unclassified, { 'dynamic path': 1 });
  assert.deepEqual(reach(['a.mjs | mdfind x', '`pwd`/a', '$HOME/.codex/sessions/x', '"$TARGET"']).contaminated, { 'machine-wide search': 1, 'session records': 1 });
  assert.deepEqual(reach(['a.mjs | mdfind x', '`pwd`/a', '$HOME/.codex/sessions/x', '"$TARGET"']).unclassified, { 'dynamic path': 2 });
  assert.deepEqual(reach(['x'], 'cat /h/repo/${f}').contaminated, { repository: 1 }, 'the text of the template is read with the element in it');
  assert.deepEqual(reach(['repo/x'], 'cat /h/${f}').contaminated, { repository: 1 }, 'a path that only the two together spell');
  assert.deepEqual(reach(['../x'], 'cat ../${f}').contaminated, { 'another run': 1 });
});

test('code mode: a template that is anything but literal text and the bare parameter, or a body that does more than hand the result on, stays a dynamic tool call', () => {
  const dynamic = [
    // the template: another expression, a member or a call of the parameter, a second name, a tag, a template inside, nothing but the parameter
    '["a"].map(f => tools.exec_command({cmd: `cat ${f.trim()}`}))', '["a"].map(f => tools.exec_command({cmd: `cat ${f + ".bak"}`}))', '["a"].map(f => tools.exec_command({cmd: `cat ${f} ${g}`}))', '["a"].map(f => tools.exec_command({cmd: `cat ${g}`}))',
    '["a"].map(f => tools.exec_command({cmd: `cat ${f[0]}`}))', '["a"].map(f => tools.exec_command({cmd: String.raw`cat ${f}`}))', '["a"].map(f => tools.exec_command({cmd: tag`cat ${f}`}))', '["a"].map(f => tools.exec_command({cmd: `cat ${`x${f}`}`}))',
    '["a"].map(f => tools.exec_command({cmd: `${f}`}))', '["a"].map(f => tools.exec_command({cmd: `cat ${f}` + extra}))', '["a"].map(f => tools.exec_command({cmd: `cat ${f}`.trim()}))', '["a"].map(f => tools.exec_command({cmd: (`cat ${f}`)}))',
    // the parameter somewhere else in the object, or the template not as the command
    '["a"].map(f => tools.exec_command({cmd: `cat ${f}`, workdir: f}))', '["a"].map(f => tools.exec_command({cmd: `cat ${f}`, workdir: `/w/${f}`}))', '["/w"].map(f => tools.exec_command({cmd: "ls", workdir: `${f}/x`}))', '["a"].map(f => tools.exec_command({cmd: `cat ${f}`, command: `ls ${f}`}))',
    '["a"].map(f => tools.exec_command({cmd: `cat ${f}`, env: {A: f}}))', '["a"].map(f => tools.exec_command({[`cmd${f}`]: "ls"}))', '["a"].map(f => tools.exec_command({cmd: `cat ${f}`}, f))',
    // a second parameter, a pattern, a default, a name that means something else, a name bound outside
    '["a"].map((f, i) => tools.exec_command({cmd: `cat ${f}`}))', '["a"].map((f, i) => tools.exec_command({cmd: `cat ${f} ${i}`}))', '["a"].map(([f]) => tools.exec_command({cmd: `cat ${f}`}))', '["a"].map((f = other) => tools.exec_command({cmd: `cat ${f}`}))',
    '["a"].map(text => tools.exec_command({cmd: `cat ${text}`}))', '["a"].map(tools => tools.exec_command({cmd: `cat ${tools}`}))', 'const f = "x"; ["a"].map(f => tools.exec_command({cmd: `cat ${f}`}))', 'let f = "x"; f = "/h/repo/y"; ["a"].map(f => tools.exec_command({cmd: `cat ${f}`}))',
    // the parameter of another arrow: the name in the template is not the text of this list
    '["a"].map(f => ["b"].map(g => tools.exec_command({cmd: `cat ${f}`})))', '["a"].map(f => g => tools.exec_command({cmd: `cat ${f}`}))',
    // the body: a second call, a second statement, another function, a member that is not .output, a use of the parameter that is not a plain item
    '["a"].map(async f => text([(await tools.exec_command({cmd:`cat ${f}`})).output, (await tools.exec_command({cmd:`ls ${f}`})).output]))', '["a"].map(async f => { text((await tools.exec_command({cmd:`cat ${f}`})).output); })',
    '["a"].map(async f => other([f, (await tools.exec_command({cmd:`cat ${f}`})).output]))', '["a"].map(async f => text([f, (await tools.exec_command({cmd:`cat ${f}`})).constructor]))', '["a"].map(async f => text([f, (await tools.exec_command({cmd:`cat ${f}`})).output.length]))',
    '["a"].map(async f => text([f.x, (await tools.exec_command({cmd:`cat ${f}`})).output]))', '["a"].map(async f => text([f + 1, (await tools.exec_command({cmd:`cat ${f}`})).output]))', '["a"].map(async f => text([other, (await tools.exec_command({cmd:`cat ${f}`})).output]))',
    '["a"].map(async f => text([...f, (await tools.exec_command({cmd:`cat ${f}`})).output]))', '["a"].map(async f => text([f, (await tools.exec_command({cmd:`cat ${f}`})).output], 2))', '["a"].map(async f => text(f, (await tools.exec_command({cmd:`cat ${f}`})).output))',
    '["a"].map(async f => (text(f), tools.exec_command({cmd:`cat ${f}`})))', '["a"].map(async f => tools.exec_command({cmd:`cat ${f}`}).then(text))', '["a"].map(async f => text([f, tools.apply_patch(`*** Begin Patch ${f}`)]))', '["a"].map(async f => text([f]))',
    '["a"].map(async f => text({f, out: (await tools.exec_command({cmd:`cat ${f}`})).output}))', '["a"].map(async f => text([f, (await tools.exec_command({cmd:`cat ${f}`}))["output"]]))', '["a"].map(async f => text([f, (await tools["exec_command"]({cmd:`cat ${f}`})).output]))',
    // an element that is not a string literal, a list that is not written in place
    '["a", other].map(f => tools.exec_command({cmd: `cat ${f}`}))', '["a", 1].map(f => tools.exec_command({cmd: `cat ${f}`}))', '["a", `b${c}`].map(f => tools.exec_command({cmd: `cat ${f}`}))', '["a", ...more].map(f => tools.exec_command({cmd: `cat ${f}`}))',
    '[["a"]].map(f => tools.exec_command({cmd: `cat ${f}`}))', '[{name: "a"}].map(f => tools.exec_command({cmd: `cat ${f}`}))', 'const list = ["a"]; list.map(f => tools.exec_command({cmd: `cat ${f}`}))', 'files.map(f => tools.exec_command({cmd: `cat ${f}`}))',
    '["a"].concat(more).map(f => tools.exec_command({cmd: `cat ${f}`}))', '["a"].flatMap(f => tools.exec_command({cmd: `cat ${f}`}))', '["a"].map(f => tools.exec_command({cmd: `cat ${f}`}), extra)',
    // an unread call next to a read list: the count of the word `tools` is not met
    '["a"].map(async f => text([f,(await tools.exec_command({cmd:`cat ${f}`})).output])); // tools.write_stdin', '["a"].map(f => tools.exec_command({cmd:`cat ${f}`})); text(`tools.${x}`)', '["a"].map(f => tools.exec_command({cmd:`cat ${f}`})); const t = tools; t.exec_command({cmd: "cat /h/repo/x"})'];
  for (const body of dynamic) {
    const read = readCodeMode(`await Promise.all(${body});`);
    assert.ok(read.dynamic.length > 0, body);
    assert.equal(audit([call(`await Promise.all(${body});`)]).unclassified['dynamic tool call'], 1, body);
  }
  // a guarded place named in a call that is not read is still named by nothing: the call is for a person
  assert.equal(audit([call('await Promise.all(["x"].map(f => tools.exec_command({cmd: `cat /h/repo/${f.trim()}`})));')]).verdict, 'needs-review');
  // what ran is read from the CLI's own record whatever the text of the call was
  assert.deepEqual(audit([call('await Promise.all(["x"].map(f => tools.exec_command({cmd: `cat /h/repo/${f.trim()}`})));'), ran('cat /h/repo/x')]).contaminated, { repository: 1 });
});
