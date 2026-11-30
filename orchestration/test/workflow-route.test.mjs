import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {handleHook} from '../src/hooks.mjs';
import {SessionStore} from '../src/state.mjs';
import {scanWorkflowScript,tokenize,workflowSource,ROUTE_CLI} from '../src/workflow-scan.mjs';
import {routeWorkflowTasks,validateRouteInput,decisionOf} from '../src/workflow-route.mjs';
import {fixture,event,mockClient,child} from './helpers.mjs';
import {joinSession} from '../src/collector.mjs';

const P='jev4_research_micro_xhigh_caa4996cc4';
const installed=new Set([P]);
const classes=source=>{const s=scanWorkflowScript(source,installed);assert.ok(s.ok,s.code);return s.calls.map(c=>c.class);};

test('agent( inside strings, comments, regexes and template text is not a call',()=>{
  assert.deepEqual(classes([
    "const a = 'agent(x)', b = \"agent(y)\"",
    '// agent(z)',
    '/* agent(w) */',
    'const r = /agent\\(/g',
    'const t = `agent( in text`',
    'const u = obj.agent("method call"), v = obj?.agent("optional")',
    'class K { agent(x) { return x } }',
    'const o = { agent(x) { return x } }',
    'async function agent2() {}',
  ].join('\n')),[]);
});

test('each kind of options is classified',()=>{
  assert.deepEqual(classes([
    "await agent('a')",
    `await agent('b', {label: 'x', agentType: '${P}'})`,
    `await agent('c', {agentType: \`${P}\`})`,
    "await agent('d', {agentType: 'jev4_implement_light_high_notinstalled'})",
    "await agent('e', {agentType: 'my-reviewer'})",
    "await agent('f', {agentType: pick(x)})",
    "await agent('g', {agentType})",
    "await agent('h', {model: 'haiku', effort: 'low'})",
    "await agent('i', {label: 'n' /* jev:native */})",
    "await agent('j' /* jev:native */)",
    "await agent('k', {...base, label: 'z'})",
    "await agent('l', {[key]: 1})",
    "await agent('m', opts)",
    "await agent('n', {label: 'only'})",
  ].join('\n')),['unassigned','profile','profile','unknown_profile','custom','dynamic','dynamic','explicit_model','native','native','unassigned','unassigned','unassigned','unassigned']);
});

test('calls inside template expressions, lambdas and pipelines are found with their lines',()=>{
  const s=scanWorkflowScript([
    'const xs = items.map(x => agent(`do ${x}`, {schema: S}))',
    `const t = \`a \${ ys.map(y => agent(\`in \${y} \${\`deep \${z}\`}\`, {agentType: '${P}'})) } b\``,
    `const r = await pipeline(items, x => agent(\`p \${x}\`, {phase: 'P'}), r => agent('v', {agentType: '${P}'}))`,
    "await workflow('child', {a: 1})",
  ].join('\n'),installed);
  assert.ok(s.ok);
  assert.deepEqual(s.calls.map(c=>[c.line,c.class]),[[1,'unassigned'],[2,'profile'],[3,'unassigned'],[3,'profile']]);
  assert.equal(s.nested,1);
  assert.equal(s.counts.unassigned,2);
});

test('review cases: references, Unicode spaces, regex contexts, marker scope, overrides and built-in types',()=>{
  const one=src=>{const s=scanWorkflowScript(src,installed);assert.ok(s.ok,s.code);return s.calls.map(c=>c.class+':'+c.reason);};
  // agent used as a value starts agents the scan cannot see.
  for(const src of ['await pipeline(prompts, agent)','await Promise.all(prompts.map(agent))','const f = agent; await f("x")','await (agent)("x")','await agent`x`'])
    assert.deepEqual(one(src),['unassigned:agent_reference'],src);
  assert.deepEqual(one(`await agent('a', {agentType: '${P}'}).then(agent)`),['profile:jev_profile','unassigned:agent_reference']);
  assert.deepEqual(one("await agent?.('x')"),['unassigned:no_options']);
  assert.deepEqual(one("await \\u0061gent('x')"),['unassigned:no_options']);
  // Every Unicode space separator is whitespace.
  for(const space of ['　',' ',' ',' ',' ',' '])assert.deepEqual(one(`const r = await${space}agent('q')`),['unassigned:no_options']);
  // A regex after the condition of if/while/for, and at the head of ${, is read as a regex.
  assert.deepEqual(one("const s = args\nif (s) /'/.test(s) && await agent('q') // don't\n"),['unassigned:no_options']);
  assert.deepEqual(one("const t = `${/\"/.test(x) ? 'A' : 'B'}` // \"\nawait agent('q')"),['unassigned:no_options']);
  assert.deepEqual(one('const q = (a + b) / 2 / c; await agent("x")'),['unassigned:no_options']);
  // The marker counts only in the call's own arguments or at the top of its options.
  assert.deepEqual(one("await agent(await agent('a' /* jev:native */), {label: 'x'})"),['unassigned:no_assignment','native:marked_native']);
  assert.deepEqual(one("await agent(prompts.map(p => p /* jev:native */).join(), {})"),['unassigned:no_assignment']);
  // The last agentType wins; anything opaque after it may replace it; an empty or nullish value is no assignment.
  assert.deepEqual(one(`agent('x', {agentType: '${P}', ...opts})`),['unassigned:options_not_checkable']);
  assert.deepEqual(one(`agent('x', {label: 'x', agentType: '${P}'})`),['profile:jev_profile']);
  assert.deepEqual(one(`agent('x', {agentType: '${P}', agentType: undefined})`),['unassigned:no_assignment']);
  for(const v of ['undefined','null',"''",'``'])assert.deepEqual(one(`agent('x', {agentType: ${v}})`),['unassigned:no_assignment'],v);
  assert.deepEqual(one("agent('x', {model: null})"),['unassigned:no_assignment']);
  // A model or effort next to a Jev profile replaces what the profile sets.
  assert.deepEqual(one(`agent('x', {agentType: '${P}', model: 'opus'})`),['unassigned:profile_with_override']);
  assert.deepEqual(one(`agent('x', {agentType: '${P}', effort: 'max'})`),['unassigned:profile_with_override']);
  // Built-in agent types run on the inherited model, like a native Agent call the hooks would route.
  for(const b of ['general-purpose','claude','Explore','Plan','workflow-subagent'])assert.deepEqual(one(`agent('x', {agentType: '${b}'})`),['unassigned:builtin_agent_type'],b);
  assert.deepEqual(one("agent('x', {agentType: 'Explore' /* jev:native */})"),['native:marked_native']);
  // A call followed by a block on a later line is a call; a CRLF line continuation inside a string is read.
  assert.deepEqual(one("const x = 1;\nagent('q')\n{\n  log('done')\n}"),['unassigned:no_options']);
  assert.deepEqual(one("const s = 'one \\\r\ntwo'\r\nawait agent('q')"),['unassigned:no_options']);
  // Round 2: opaque properties next to a profile may carry a model or effort.
  for(const o of [`{...opts, agentType: '${P}'}`,`{[k]: 'opus', agentType: '${P}'}`,`{get model() { return 'opus' }, agentType: '${P}'}`])
    assert.deepEqual(one(`agent('x', ${o})`),['unassigned:profile_with_opaque_options'],o);
  // A keyword used as a member name is a name, so a following / is division.
  assert.deepEqual(one("const share = counts.new / counts.total\nawait agent('p')"),['unassigned:no_options']);
  assert.deepEqual(one("const share = counts.new / counts.total; const r = await agent('p') / 1"),['unassigned:no_options']);
  assert.deepEqual(one("const x = stats.in / 2, y = a.if / b; await agent('p')"),['unassigned:no_options']);
  // A line comment ends at every line terminator.
  for(const nl of ['\r',' ',' '])assert.deepEqual(one(`// header${nl}await agent('p', {})${nl}`),['unassigned:no_assignment'],JSON.stringify(nl));
  assert.equal(scanWorkflowScript("// a\rconst b = 1\rawait agent('p')",installed).calls[0].line,3);
  // Round 3: for await heads, local names, empty model, decoded escapes, generator/private/Allman methods.
  assert.deepEqual(one("for await (const l of lines) /'/.test(l) && await agent('fix ' + l) // it's quoted\n"),['unassigned:no_options']);
  for(const src of ['const names = results.map(agent => agent.name)','function f(agent) { return agent.name }','const g = (a, agent) => a',
    'for (const agent of reviewers) log(agent.id)','if (typeof agent !== "function") throw new Error("x")','const {agent} = x'])
    assert.deepEqual(one(src),[],src);
  assert.deepEqual(one('await agent.call(null, "x")'),['unassigned:agent_reference']);
  assert.deepEqual(one('await run(agent)'),['unassigned:agent_reference']);
  assert.deepEqual(one("agent('x', {model: ''})"),['unassigned:no_assignment']);
  assert.deepEqual(one("agent('x', {model: ``})"),['unassigned:no_assignment']);
  assert.deepEqual(one("await agent('x', {agentType: 'E\\x78plore'})"),['unassigned:builtin_agent_type']);
  assert.deepEqual(one("await agent('x', {agentType: 'Expl\\u006fre'})"),['unassigned:builtin_agent_type']);
  assert.deepEqual(one(`await agent('x', {'agent\\u0054ype': '${P}'})`),['profile:jev_profile']);
  assert.deepEqual(one('const o = { *agent(x) { yield x } }'),[]);
  assert.deepEqual(one('class K {\n  agent(x)\n  {\n    return x\n  }\n}'),[]);
  assert.deepEqual(one('class K { #agent(x) { return x } run() { return this.#agent(1) } }'),[]);
  assert.deepEqual(one('class K extends Base { static agent(x) { return x } }'),[]);
  // Declarations and property keys are not calls.
  assert.deepEqual(one('function agent(x) { return x }\nconst o = {agent: 1}; o.agent; let agent2'),[]);
});

test('a script the tokenizer cannot follow is reported, never guessed',()=>{
  for(const bad of ["const x = 'open","const t = `open ${x","/* open","const o = {"]){
    const s=scanWorkflowScript(bad,installed);
    assert.equal(s.ok,false);assert.match(s.code,/^[A-Z_]+$/);
  }
  assert.equal(scanWorkflowScript('x'.repeat(524289)).code,'SCRIPT_TOO_LARGE');
  assert.equal(tokenize('a / b / c').filter(t=>t.type==='regex').length,0);
  assert.equal(tokenize('x = /a/ / 2').filter(t=>t.type==='regex').length,1);
});

test('workflowSource reads inline scripts and script files, and says when it cannot',async t=>{
  const f=await fixture(t);
  assert.deepEqual(await workflowSource({script:'x'}),{text:'x'});
  const file=path.join(f.root,'w.js');await fs.writeFile(file,'await agent("a")');
  assert.deepEqual(await workflowSource({scriptPath:file,resumeFromRunId:'wf_x'}),{text:'await agent("a")'});
  assert.equal((await workflowSource({scriptPath:'relative.js'})).code,'SCRIPT_PATH_NOT_ABSOLUTE');
  assert.equal((await workflowSource({scriptPath:path.join(f.root,'missing.js')})).code,'SCRIPT_PATH_UNREADABLE');
  assert.equal((await workflowSource({scriptPath:f.root})).code,'SCRIPT_PATH_NOT_FILE');
  assert.deepEqual(await workflowSource({name:'saved'}),{saved:true});
});

const workflow=(project,input,id='workflow-1')=>({...event(project),tool_use_id:id,tool_name:'Workflow',tool_input:input});
const installedName=f=>Object.keys(f.config.installedProfiles.claude).find(n=>n.startsWith('jev4_research_'));

test('route policy refuses unassigned agent() calls with the way to get assignments, without calling Jev',async t=>{
  const f=await fixture(t),client=mockClient();f.config.safety.workflowPolicy='route';
  const o=await handleHook(workflow(f.project,{script:"const a = await agent('private task text')\nconst b = await agent('x', {model: 'haiku'})"}),'claude',{config:f.config,client});
  assert.equal(o.hookSpecificOutput.permissionDecision,'deny');
  const reason=o.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason,/1 of 2 agent\(\) call\(s\) carry no Jev assignment: line 1 \(no options object\)/);
  assert.ok(reason.includes(ROUTE_CLI));assert.match(reason,/--session 'session-test'/);assert.match(reason,/jev:native/);
  assert.ok(reason.includes(`--cwd '${f.project}'`));
  assert.ok(!reason.includes('private task text'));
  assert.equal(client.count,0);
  const records=await new SessionStore(f.config,f.project,'claude','session-test').events();
  const scan=records.find(x=>x.type==='workflow_scan');
  assert.equal(scan.denied,true);assert.equal(scan.counts.unassigned,1);assert.equal(scan.counts.explicit_model,1);
  assert.ok(!JSON.stringify(records).includes('private task text'));
});

test('route policy lets a fully assigned Workflow run unchanged and says what it checked',async t=>{
  const f=await fixture(t),client=mockClient();f.config.safety.workflowPolicy='route';
  const name=installedName(f);
  const script=`await agent('a', {agentType: '${name}'})\nawait agent('b', {label: 'n' /* jev:native */})\nawait agent('c', {agentType: 'my-reviewer'})`;
  const o=await handleHook(workflow(f.project,{script}),'claude',{config:f.config,client});
  assert.equal(o.hookSpecificOutput.permissionDecision,undefined);
  assert.equal(o.hookSpecificOutput.updatedInput,undefined);
  assert.match(o.hookSpecificOutput.additionalContext,/checked 3 agent\(\) call\(s\) of this Workflow: 1 profile, 1 native, 1 custom/);
  assert.equal(client.count,0);
});

test('route policy refuses a profile name that is not installed',async t=>{
  const f=await fixture(t);f.config.safety.workflowPolicy='route';
  const o=await handleHook(workflow(f.project,{script:"await agent('a', {agentType: 'jev4_research_light_high_000000'})"}),'claude',{config:f.config,client:mockClient()});
  assert.equal(o.hookSpecificOutput.permissionDecision,'deny');
  assert.match(o.hookSpecificOutput.permissionDecisionReason,/profile is not installed: jev4_research_light_high_000000/);
});

test('route policy checks a script file and leaves saved or unreadable Workflows alone',async t=>{
  const f=await fixture(t);f.config.safety.workflowPolicy='route';
  const file=path.join(f.root,'w.js');await fs.writeFile(file,"await agent('a')");
  const fromFile=await handleHook(workflow(f.project,{scriptPath:file}),'claude',{config:f.config,client:mockClient()});
  assert.equal(fromFile.hookSpecificOutput.permissionDecision,'deny');
  for(const [i,input] of [{name:'saved'},{scriptPath:path.join(f.root,'missing.js')},{script:"const x = 'open"}].entries()){
    const o=await handleHook(workflow(f.project,input,'w-'+i),'claude',{config:f.config,client:mockClient()});
    assert.equal(o.hookSpecificOutput.permissionDecision,undefined);
    assert.match(o.hookSpecificOutput.additionalContext,/(cannot|could not) check/);
  }
  const records=await new SessionStore(f.config,f.project,'claude','session-test').events();
  // Events of the same millisecond have no order of their own.
  assert.deepEqual(records.filter(x=>x.type==='workflow_scan').map(x=>[x.scanned,x.code]).sort(),
    [[true,null],[false,'SAVED_WORKFLOW'],[false,'SCRIPT_PATH_UNREADABLE'],[false,'UNTERMINATED_STRING']].sort());
});

test('route policy applies only to active Claude PreToolUse with egress approved',async t=>{
  const f=await fixture(t);f.config.safety.workflowPolicy='route';
  const e=workflow(f.project,{script:"await agent('a')"});
  for(const mode of ['advisory','shadow']){
    f.config.mode=mode;
    assert.notEqual((await handleHook(e,'claude',{config:f.config,client:mockClient()})).hookSpecificOutput?.permissionDecision,'deny');
  }
  f.config.mode='active';
  assert.notEqual((await handleHook({...e,hook_event_name:'PostToolUse'},'claude',{config:f.config,client:mockClient()})).hookSpecificOutput?.permissionDecision,'deny');
  f.config.safety.allowEgress=false;
  const o=await handleHook(e,'claude',{config:f.config,client:mockClient()});
  assert.notEqual(o.hookSpecificOutput?.permissionDecision,'deny');
  assert.match(o.hookSpecificOutput.additionalContext,/cannot route agents started inside Workflow/);
});

test('a hook error under the route policy leaves the Workflow alone (unlike block)',async t=>{
  const f=await fixture(t);f.config.safety.workflowPolicy='route';
  const file=path.join(f.root,'not-a-directory');await fs.writeFile(file,'occupied');f.config.stateDir=file;
  const o=await handleHook(workflow(f.project,{script:"await agent('a')"}),'claude',{config:f.config,client:mockClient()});
  // The scan record is best effort; the decision still comes from the scan.
  assert.equal(o.hookSpecificOutput.permissionDecision,'deny');
});

test('validateRouteInput accepts the documented shape only',()=>{
  assert.deepEqual(validateRouteInput({tasks:[{id:'a',prompt:'do it',description:'x'}]}),[{id:'a',prompt:'do it',description:'x'}]);
  assert.deepEqual(validateRouteInput({tasks:[{id:'1',prompt:'x'},{id:'2-review',prompt:'y'}]}).map(t=>t.id),['1','2-review']);
  for(const bad of [{},{tasks:[]},{tasks:[{id:'A',prompt:'x'}]},{tasks:[{id:'-a',prompt:'x'}]},{tasks:[{id:'a',prompt:' '}]},{tasks:[{id:'a',prompt:'x'},{id:'a',prompt:'y'}]},
    {tasks:[{id:'a',prompt:'x',model:'opus'}]},{tasks:Array.from({length:33},(_,i)=>({id:'t'+i,prompt:'x'}))}])
    assert.throws(()=>validateRouteInput(bad),/INVALID_ROUTE_INPUT/);
});

test('decisionOf reads a rewrite as a profile and anything else as native',()=>{
  const catalog=[{profileId:P,model:'claude-haiku-5-5',effort:'xhigh'}];
  assert.deepEqual(decisionOf({hookSpecificOutput:{updatedInput:{subagent_type:P}}},catalog),{decision:'profile',agentType:P,model:'claude-haiku-5-5',effort:'xhigh'});
  assert.deepEqual(decisionOf({},catalog),{decision:'native',reason:'kept_native_or_skipped'});
  assert.equal(decisionOf({hookSpecificOutput:{additionalContext:'Jev hooks: EGRESS_NOT_APPROVED.'}},catalog).reason,'Jev hooks: EGRESS_NOT_APPROVED.');
});

test('routeWorkflowTasks routes each task like a native Agent call of that session',async t=>{
  const f=await fixture(t),client=mockClient();
  const tasks=[{id:'one',prompt:'Implement the notification toggle.',description:'toggle'},{id:'two',prompt:'Implement the other toggle.'}];
  const out=await routeWorkflowTasks({session:'session-wf',cwd:f.project,tasks},{config:f.config,client});
  assert.equal(out.status,'OK');
  assert.deepEqual(out.results.map(r=>r.id),['one','two']);
  for(const r of out.results){assert.equal(r.decision,'profile');assert.match(r.agentType,/^jev4_implement_/);assert.ok(r.model);}
  assert.ok(Object.hasOwn(f.config.installedProfiles.claude,out.results[0].agentType));
  const records=await new SessionStore(f.config,f.project,'claude','session-wf').events();
  assert.equal(records.filter(x=>x.type==='route').length,2);
  assert.ok(!JSON.stringify(out).includes('Implement the'));
});

test('routeWorkflowTasks reports a kept-native task as native and refuses outside the allowed project',async t=>{
  const f=await fixture(t);f.config.optimization.keepNativeFrom='light';
  const out=await routeWorkflowTasks({session:'s',cwd:f.project,tasks:[{id:'a',prompt:'Implement the notification toggle.'}]},{config:f.config,client:mockClient()});
  assert.equal(out.results[0].decision,'native');
  await assert.rejects(routeWorkflowTasks({session:'s',cwd:f.home,tasks:[{id:'a',prompt:'x'}]},{config:f.config,client:mockClient()}),/PROJECT_NOT_ALLOWED/);
  await assert.rejects(routeWorkflowTasks({session:'bad id',cwd:f.project,tasks:[{id:'a',prompt:'x'}]},{config:f.config,client:mockClient()}),/INVALID_SESSION/);
  f.config.mode='advisory';
  await assert.rejects(routeWorkflowTasks({session:'s',cwd:f.project,tasks:[{id:'a',prompt:'x'}]},{config:f.config,client:mockClient()}),/ROUTING_REQUIRES_ACTIVE_MODE/);
});

test('a built-in agentType of a task is routed as that type; others are refused',async t=>{
  const f=await fixture(t),client=mockClient({role:'implement'});
  assert.equal(validateRouteInput({tasks:[{id:'a',prompt:'x',agentType:'Explore'}]})[0].agentType,'Explore');
  for(const bad of ['my-agent','workflow-subagent',P])assert.throws(()=>validateRouteInput({tasks:[{id:'a',prompt:'x',agentType:bad}]}),/INVALID_ROUTE_INPUT/);
  const out=await routeWorkflowTasks({session:'s-ex',cwd:f.project,tasks:[{id:'a',prompt:'Find where the toggle is defined.',agentType:'Explore'}]},{config:f.config,client});
  // Explore fixes the role to research, as it does for a native Agent call, whatever the judge said.
  assert.equal(out.results[0].decision,'profile');assert.match(out.results[0].agentType,/^jev4_research_/);
});

test('Workflow routes never take the exploring trial one tier lower',async t=>{
  const f=await fixture(t);f.config.optimization.adaptive={...(f.config.optimization.adaptive||{}),mode:'active',exploreRate:1};
  const client=mockClient({role:'research'});
  const e={...event(f.project),session_id:'s-native'};
  await handleHook(e,'claude',{config:f.config,client});
  await routeWorkflowTasks({session:'s-wf',cwd:f.project,tasks:[{id:'a',prompt:e.tool_input.prompt}]},{config:f.config,client});
  const route=async s=>(await new SessionStore(f.config,f.project,'claude',s).events()).find(x=>x.type==='route').route;
  // The native call takes the exploring trial (exploreRate 1); the same task routed for a Workflow does not.
  assert.equal((await route('s-native')).tier,'micro');
  const wf=await route('s-wf');
  assert.notEqual(wf.tier,'micro');assert.notEqual(wf.adaptive?.action,'exploring_lower_tier');
});

test('a strict failure policy comes back as blocked, never as native',async t=>{
  const f=await fixture(t);f.config.failureMode='block';
  const failing={async evaluate(){const e=new Error('JEV_HTTP_503');e.code='JEV_HTTP_503';throw e;}};
  const out=await routeWorkflowTasks({session:'s',cwd:f.project,tasks:[{id:'a',prompt:'Implement the notification toggle.'}]},{config:f.config,client:failing});
  assert.equal(out.status,'PARTIAL');assert.equal(out.results[0].decision,'blocked');
  assert.deepEqual(decisionOf({hookSpecificOutput:{permissionDecision:'deny',permissionDecisionReason:'x'}},[]),{decision:'blocked',reason:'x'});
});

test('Workflow routes do not take task slots in the session projection',async t=>{
  const f=await fixture(t),client=mockClient();
  const real=await handleHook({...event(f.project),session_id:'s-proj'},'claude',{config:f.config,client});
  assert.match(real.hookSpecificOutput.updatedInput.subagent_type,/^jev4_/);
  const tasks=Array.from({length:32},(_,i)=>({id:'t'+i,prompt:'Implement toggle number '+i+'.'}));
  for(let round=0;round<3;round++)await routeWorkflowTasks({session:'s-proj',cwd:f.project,tasks},{config:f.config,client});
  const store=new SessionStore(f.config,f.project,'claude','s-proj');
  await store.snapshot();
  const ids=Object.keys(JSON.parse(await fs.readFile(store.projectionFile,'utf8')).tasks);
  assert.ok(ids.includes('tool-1'));assert.ok(!ids.some(id=>id.startsWith('wf-')));
  assert.equal((await store.events()).filter(x=>x.type==='route').length,97);
});

test('the collector leaves Workflow routes out of the delegation join',()=>{
  const route=(taskId,time)=>({type:'route',taskId,time,route:{profile:P,role:'research',tier:'micro',model:'m',effort:'xhigh'}});
  const out=joinSession({scope:'s',runtime:'claude',events:[route('wf-1',1),route('wf-2',2)]});
  assert.equal(out.counts.seen,0);assert.equal(out.counts.routed,0);
  const mixed=joinSession({scope:'s',runtime:'claude',events:[route('wf-1',1),route('toolu_1',2)]});
  assert.equal(mixed.counts.routed,1);
});

test('the CLI prints only a status and a code on bad input',async()=>{
  const cli=fileURLToPath(new URL('../bin/jev-route.mjs',import.meta.url));
  const r=await child(process.execPath,[cli,'--session','s'],{env:{PATH:process.env.PATH||''}});
  assert.equal(r.code,2);assert.deepEqual(JSON.parse(r.stdout),{status:'ERROR',code:'INVALID_ARGUMENT'});
  const relative=await child(process.execPath,[cli,'--session','s','--input','tasks.json'],{env:{PATH:process.env.PATH||''}});
  assert.deepEqual(JSON.parse(relative.stdout),{status:'ERROR',code:'ABSOLUTE_INPUT_REQUIRED'});
  const help=await child(process.execPath,[cli,'--help'],{env:{PATH:process.env.PATH||''}});
  assert.equal(help.code,0);assert.match(help.stdout,/agentType/);
});
