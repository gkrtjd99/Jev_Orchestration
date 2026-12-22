import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {defaults,validateConfig} from '../src/config.mjs';
import {defaultRegistry,validateRegistry,profileCatalog,applyModelEnvironment} from '../src/catalog.mjs';
import {profileDefinitions,assertInstalledProfile} from '../src/profiles.mjs';
import {taskFeatures,taskClass,eligibleProfiles,optimizeCandidates,summarizeEvidence,wilsonLower} from '../src/optimizer.mjs';
import {readEvidence,importEvaluations,validateEvaluation} from '../src/feedback.mjs';
import {routeTask,classificationBrief} from '../src/router.mjs';
import {recoveryCandidates} from '../src/recovery.mjs';
import {routeQuestions} from '../src/questions.mjs';
import {handleHook} from '../src/hooks.mjs';
import {SessionStore} from '../src/state.mjs';
import {JevClient} from '../src/jev.mjs';
import {hash} from '../src/util.mjs';
import {fixture,event,answer,mockClient,server} from './helpers.mjs';
const cfg=()=>{const c=defaults('/tmp/jev-router-policy-tests');for(const m of c.registry.models)m.availability='confirmed';return c;};
const features=(overrides={})=>({role:'implement',complexity:'bounded',reasoning:'routine',risk:'normal',information:'sufficient',reading:'targeted',uncertain:false,...overrides});
function records(config,profile,f,n=50,extra={}){
 return Array.from({length:n},(_,i)=>({schema:1,kind:'live-evaluation',taskId:`fixture-task-${i}`,taskClass:taskClass(f),context:config.optimization.evaluationContext,
  projectHash:hash('/fixture'),profileId:profile.profileId,profileFingerprint:profile.fingerprint,runtime:profile.runtime,
  createdAt:Date.now()-1000,effective:{confirmed:true,model:profile.backend,effort:profile.effort,source:'native-transcript'},
  verification:{source:'independent-validator',passed:true,artifactSha256:hash(`fixture-report-${i}`),validatorVersion:'fixture-tests-1'},
  durationMs:1000,costUsd:.02,attempts:1,accounting:'all-attempts-including-failures-and-router',...extra}));
}
function prepared(){const c=cfg();c.optimization.evaluationContext='fixture-runtime-tools-tests-v1';const f=features();const ps=eligibleProfiles(c.registry,'claude',f,c).candidates;return {c,f,ps};}
const summarize=(c,f,ps,rows)=>summarizeEvidence(rows,ps,{context:c.optimization.evaluationContext,projectHash:hash('/fixture'),classKey:taskClass(f)});

test('catalog has all four tiers on both runtimes, with the ids that were measured',()=>{const c=cfg();for(const rt of ['claude','codex'])assert.deepEqual(c.registry.models.filter(x=>x.runtime===rt).map(x=>x.slot),['micro','light','standard','strategic']);assert.deepEqual(c.registry.models.map(x=>x.model),['claude-haiku-5-5','claude-sonnet-5-5','claude-opus-5-5','claude-fable-5-2','gpt-6-luna','gpt-6.1-terra','gpt-6.2-sol','gpt-6.2-astra']);assert.ok(c.registry.models.every(x=>x.enabled));});
test('the micro tier runs at one effort only: Haiku xhigh, Luna max',()=>{const c=cfg();for(const [rt,effort] of [['claude','xhigh'],['codex','max']]){const ps=profileCatalog(c.registry,rt).filter(p=>p.slot==='micro');assert.ok(ps.length>0);assert.ok(ps.every(p=>p.effort===effort));}});
// One starting effort per model and the efforts a failed attempt climbs to, in order (decided 2026-11-27).
test('the default registry declares one effort ladder per model',()=>{
  const r=defaultRegistry(),ladder=id=>Object.values(r.models.find(x=>x.id===id).effortByIntent);
  assert.deepEqual(ladder('codex-micro'),['max']);assert.deepEqual(ladder('claude-micro'),['xhigh']);
  assert.deepEqual(ladder('codex-light'),['xhigh','max']);assert.deepEqual(ladder('claude-light'),['high','xhigh','max']);
  for(const rt of ['claude','codex']){assert.deepEqual(ladder(rt+'-standard'),['high','xhigh']);assert.deepEqual(ladder(rt+'-strategic'),['medium','high','xhigh']);}
  for(const rt of ['claude','codex'])for(const p of profileCatalog(r,rt))assert.equal(p.rung,ladder(p.modelKey).indexOf(p.effort),p.profileId);
});
for(const runtime of ['claude','codex'])test(runtime+': a first attempt is offered starting efforts only, whatever the task',()=>{
  const c=cfg(),start={micro:runtime==='codex'?'max':'xhigh',light:runtime==='codex'?'xhigh':'high',standard:'high',strategic:'medium'};
  for(const role of ['plan','research','documentation','implement','review'])for(const complexity of ['small','bounded','broad'])for(const reasoning of ['mechanical','routine','deep','novel'])for(const risk of ['normal','sensitive']){
    const all=eligibleProfiles(c.registry,runtime,features({role,complexity,reasoning,risk}),c).candidates;
    const first=recoveryCandidates(all,null,c,runtime);
    assert.equal(first.action,'none');assert.ok(first.candidates.length>0,[role,complexity,reasoning,risk].join('/'));
    for(const p of first.candidates)assert.equal(p.effort,start[p.slot],[role,complexity,reasoning,risk,p.profileId].join('/'));}
});
// The first rung is whatever the registry declares: a user registry that starts light at high is given that.
test('a user registry decides the starting effort of its own models',()=>{
  const c=cfg();for(const m of c.registry.models.filter(x=>x.slot==='light')){m.effortByIntent.brief='high';m.supportedEfforts=['high',...m.supportedEfforts];}
  // 'high' now holds the first rung and 'xhigh' no longer has an intent of its own in this registry.
  for(const m of c.registry.models.filter(x=>x.slot==='light'))m.effortByIntent={brief:'high',balanced:'xhigh',deep:'max'};
  const all=eligibleProfiles(c.registry,'claude',features({role:'implement',complexity:'small',reasoning:'routine'}),c).candidates;
  const first=recoveryCandidates(all,null,c,'claude').candidates;
  assert.deepEqual([first[0].slot,first[0].effort],['light','high']);
});
test('same backend setting for two intents creates one execution profile',()=>{const r=defaultRegistry();r.models.find(x=>x.id==='codex-strategic').effortByIntent={brief:'high',balanced:'high',deep:'xhigh'};r.models.find(x=>x.id==='codex-strategic').supportedEfforts=['high','xhigh'];const ps=profileCatalog(r,'codex').filter(p=>p.role==='plan');assert.equal(ps.filter(p=>p.effort==='high').length,1);assert.deepEqual(ps.find(p=>p.effort==='high').intents,['brief','balanced']);});
for(const [name,change]of [
 ['unsupported effort',r=>r.models[1].effortByIntent.deep='ultracode'],
 ['unknown supported level',r=>r.models[1].supportedEfforts=['ultracode']],
 ['duplicate model identity',r=>r.models.push(r.models[0])],
 ['missing capability provenance',r=>r.models[0].capabilitySource=''],
 ['unknown role',r=>r.models[0].roles=['superuser']],
 ['Claude unsupported frontmatter field value',r=>{r.models[1].supportedEfforts=['ultra'];r.models[1].effortByIntent={deep:'ultra'};}],
 ['invalid runtime',r=>r.models[0].runtime='unknown']])test(`registry rejects ${name}`,()=>{const r=defaultRegistry();change(r);assert.throws(()=>validateRegistry(r));});
test('model alias override without capability declaration is rejected',()=>assert.throws(()=>applyModelEnvironment(cfg(),{JEV_CLAUDE_STRATEGIC_MODEL:'different-backend'}),/EFFORT_MAP/));
test('explicit backend mapping overrides labels without heuristic family guessing',()=>{const c=cfg();applyModelEnvironment(c,{JEV_CLAUDE_STRATEGIC_MODEL:'my-proxy-id',JEV_CLAUDE_STRATEGIC_BACKEND:'gpt-6-astra',JEV_CLAUDE_STRATEGIC_EFFORT_MAP:'{"brief":"low","balanced":"low","deep":"medium"}'});const p=profileCatalog(c.registry,'claude').find(p=>p.role==='plan'&&p.effort==='low');assert.equal(p.model,'my-proxy-id');assert.equal(p.backend,'gpt-6-astra');assert.ok(!profileCatalog(c.registry,'claude').some(p=>p.role==='plan'&&p.effort==='max'));});
test('effort map can change while model alias stays the same',()=>{const c=cfg();applyModelEnvironment(c,{JEV_CLAUDE_STANDARD_MODEL:'opus',JEV_CLAUDE_STANDARD_EFFORT_MAP:'{"brief":"low"}'});assert.deepEqual(c.registry.models.find(x=>x.id==='claude-standard').supportedEfforts,['low']);});
test('mechanical low-risk lookup goes to the micro tier at its one effort',()=>{const c=cfg();const f=features({role:'research',complexity:'small',reasoning:'mechanical'});const {candidates}=eligibleProfiles(c.registry,'claude',f,c);assert.equal(candidates[0].slot,'micro');assert.equal(candidates[0].effort,'xhigh');assert.equal(eligibleProfiles(c.registry,'codex',f,c).candidates[0].effort,'max');});
for(const overrides of [{risk:'sensitive'},{risk:'destructive'},{uncertain:true}])test('risk or uncertainty excludes light models: '+JSON.stringify(overrides),()=>{const c=cfg(),f=features({complexity:'small',...overrides});assert.ok(eligibleProfiles(c.registry,'claude',f,c).candidates.every(p=>['standard','strategic'].includes(p.slot)));});
test('planning is restricted to strategic models but effort remains variable',()=>{const c=cfg();const {candidates}=eligibleProfiles(c.registry,'claude',features({role:'plan'}),c);assert.ok(candidates.every(p=>p.slot==='strategic'));assert.ok(new Set(candidates.map(p=>p.effort)).size>1);});
test('unavailable models are removed rather than inferred available by name',()=>{const c=cfg();c.registry.models.find(x=>x.id==='claude-standard').availability='unavailable';assert.ok(eligibleProfiles(c.registry,'claude',features(),c).candidates.every(p=>p.slot!=='standard'));});
test('explicit context requirement excludes unknown context limits',()=>{const c=cfg();assert.equal(eligibleProfiles(c.registry,'claude',features(),c,{contextTokens:8000}).candidates.length,0);});
test('confirmed-availability policy does not pretend starter entries are tested',()=>{const c=defaults('/tmp/unconfirmed');c.optimization.requireConfirmedAvailability=true;assert.equal(eligibleProfiles(c.registry,'claude',features(),c).candidates.length,0);});
test('cold start marks distances as policy, not fake cost or success measurements',()=>{const {c,ps}=prepared();const o=optimizeCandidates(ps,{},c.optimization);assert.equal(o.basis,'policy_prior_not_measured');assert.equal(o.baseline.slot,'light');assert.equal(o.baseline.effort,'high');assert.ok(o.pool.length<=8);});
test('Wilson lower bound is conservative and null for absent evidence',()=>{assert.equal(wilsonLower(0,0),null);assert.ok(wilsonLower(50,50)<1&&wilsonLower(50,50)>.9);assert.ok(wilsonLower(1,1)<.3);});
for(const [label,patch] of [
 ['different project',{projectHash:hash('/other')}],['different runtime/tool context',{context:'other'}],
 ['different task class',{taskClass:'other'}],['wrong model',{effective:{confirmed:true,model:'wrong',effort:'medium'}}],
 ['wrong effort',{effective:{confirmed:true,model:'opus',effort:'high'}}],['unconfirmed effective setting',{effective:{confirmed:false}}],
 ['stale profile revision',{profileFingerprint:hash('stale')}],['old data',{createdAt:Date.now()-40*86400000}],
 ['worker self-report',{verification:{source:'worker',passed:true}}]
])test('ineligible observations cannot train routing: '+label,()=>{const {c,f,ps}=prepared();const rows=records(c,ps[0],f,50,patch);assert.deepEqual(summarize(c,f,ps,rows),{});});
test('repeated rows from one task cannot manufacture sample size',()=>{const {c,f,ps}=prepared();const row=records(c,ps[0],f,1)[0];assert.equal(summarize(c,f,ps,Array(50).fill(row))[ps[0].profileId].n,1);});
test('unknown costs remain unknown and cannot establish a cheapest profile',()=>{const {c,f,ps}=prepared();const stats=summarize(c,f,ps,records(c,ps[0],f,50,{costUsd:null}));assert.equal(stats[ps[0].profileId].meanCostUsd,null);assert.equal(optimizeCandidates(ps,stats,c.optimization).basis,'policy_prior_not_measured');});
test('small samples cannot override startup policy',()=>{const {c,f,ps}=prepared();assert.equal(optimizeCandidates(ps,summarize(c,f,ps,records(c,ps[1],f,2)),c.optimization).basis,'policy_prior_not_measured');});
test('a cheap failing profile cannot cross the quality gate',()=>{const {c,f,ps}=prepared();const cheap=records(c,ps[1],f,60,{costUsd:0});cheap.forEach((r,i)=>r.verification.passed=i<30);assert.equal(optimizeCandidates(ps,summarize(c,f,ps,cheap),c.optimization).basis,'policy_prior_not_measured');});
test('enough independent correct observations can change model and effort together',()=>{const {c,f,ps}=prepared();const fast=ps.find(p=>p.slot==='standard'&&p.effort==='high');const rows=[...records(c,ps[0],f,60,{durationMs:3000,costUsd:.08}),...records(c,fast,f,60,{durationMs:1200,costUsd:.03})];const o=optimizeCandidates(ps,summarize(c,f,ps,rows),c.optimization);assert.equal(o.basis,'observed_quality_gated');assert.equal(o.baseline.profileId,fast.profileId);});
test('changing the objective can change the chosen measured profile',()=>{const {c,f,ps}=prepared();const a=ps[0],b=ps.find(p=>p.slot==='standard'&&p.effort==='high');const rows=[...records(c,a,f,60,{durationMs:400,costUsd:.1}),...records(c,b,f,60,{durationMs:1400,costUsd:.02})];const stats=summarize(c,f,ps,rows);assert.equal(optimizeCandidates(ps,stats,{...c.optimization,objective:'latency'}).baseline.profileId,a.profileId);assert.equal(optimizeCandidates(ps,stats,{...c.optimization,objective:'cost'}).baseline.profileId,b.profileId);});
test('evidence import is explicit, idempotent, atomic, and detects conflicting task totals',async t=>{const f=await fixture(t);f.config.optimization.evaluationContext='fixture-runtime-v1';const p=profileCatalog(f.config.registry,'claude')[0];const row=records(f.config,p,features(),1)[0];await assert.rejects(importEvaluations(f.config,[row]),/ACCEPTANCE/);assert.equal((await importEvaluations(f.config,[row],{acceptEvidence:true})).added,1);assert.equal((await importEvaluations(f.config,[row],{acceptEvidence:true})).duplicate,1);await assert.rejects(importEvaluations(f.config,[{...row,costUsd:100}],{acceptEvidence:true}),/CONFLICTING/);assert.equal((await readEvidence(f.config)).rows.length,1);});
for(const [label,patch] of [['self scored',{verification:{source:'worker',passed:true}}],['not live',{kind:'synthetic'}],['unknown cost accounting',{accounting:'successful-attempt-only'}],['negative cost',{costUsd:-1}],['missing effective proof',{effective:{confirmed:false}}]])test('invalid evaluation ingestion: '+label,()=>{const {c,f,ps}=prepared();assert.throws(()=>validateEvaluation({...records(c,ps[0],f,1)[0],...patch},c));});

test('Jev receives separate explicit candidate criteria after classification',async t=>{const f=await fixture(t);const calls=[];const client={async evaluate(s,q){calls.push({s,q});return {response:answer(q),cached:false};}};const o=await handleHook(event(f.project),'claude',{config:f.config,client});assert.ok(o.hookSpecificOutput.updatedInput);assert.equal(calls.length,2);assert.ok(calls[1].s.candidates.every(x=>Object.hasOwn(x,'effort')&&Object.hasOwn(x,'backend')));assert.match(calls[1].q.profile.instructions,/model-specific/);});
test('missing critical context passes original call with advice instead of buying a larger model',async t=>{const f=await fixture(t),client=mockClient({information:'missing'});const o=await handleHook(event(f.project),'claude',{config:f.config,client});assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.match(o.hookSpecificOutput.additionalContext,/gather_missing_context/);assert.equal(client.count,1);});
test('a brief over maxTaskChars is judged on its head, with a note on the cut, and the route records it',async t=>{
 const f=await fixture(t),seen=[];
 const client={async evaluate(state,questions){seen.push(state.task);return {response:answer(questions),cached:false};}};
 const e=event(f.project);const body='Implement the notification toggle. '.repeat(400);
 e.tool_input.prompt=body;
 const o=await handleHook(e,'claude',{config:f.config,client});
 assert.ok(seen.length>=1);
 for(const task of seen){
  assert.ok(task.length<=f.config.maxTaskChars,`${task.length}`);
  assert.ok(body.startsWith(task.slice(0,task.indexOf('\n\n[Brief cut here'))));
  assert.match(task,new RegExp(`\\[Brief cut here: the first \\d+ of ${body.length} characters are shown; the rest was not sent\\.\\]$`));
 }
 assert.ok(o.hookSpecificOutput.updatedInput,'routed, not deferred');
 const route=(await new SessionStore(f.config,f.project,'claude','session-test').getTask('tool-1')).route;
 assert.equal(route.briefTruncated.total,body.length);
 assert.ok(route.briefTruncated.shown<f.config.maxTaskChars);
});
test('a cut brief never takes the cheapest tier or the mechanical fast path',async t=>{
 const f=await fixture(t);
 const client={async evaluate(state,questions){return {response:answer(questions,{role:'research',complexity:'small',reasoning:'mechanical'}),cached:false};}};
 const short=event(f.project,'claude',{tool_use_id:'short'});short.tool_input.prompt='Find where the toggle is defined.';
 const long=event(f.project,'claude',{tool_use_id:'long'});long.tool_input.prompt='Find where the toggle is defined. '.repeat(300);
 await handleHook(short,'claude',{config:f.config,client});await handleHook(long,'claude',{config:f.config,client});
 const store=new SessionStore(f.config,f.project,'claude','session-test');
 const a=(await store.getTask('short')).route,b=(await store.getTask('long')).route;
 assert.equal(a.classification.complexity,'small');
 assert.equal(a.tier,'micro');assert.equal(a.decisionReason,'bounded_mechanical_policy_fast_path');
 assert.equal(b.classification.complexity,'bounded');
 assert.notEqual(b.decisionReason,'bounded_mechanical_policy_fast_path');
 assert.notEqual(b.tier,'micro');
});
test('a cut brief is not started one tier lower by adaptive exploration',async t=>{
 const f=await fixture(t);
 f.config.optimization.adaptive={mode:'active',exploreRate:1,minimumSamples:10,passFloor:0.8,failCeiling:0.5,window:40};
 const client={async evaluate(state,questions){return {response:answer(questions,{role:'research',complexity:'small',reasoning:'mechanical'}),cached:false};}};
 const e=event(f.project,'claude',{tool_use_id:'long'});e.tool_input.prompt='Find where the toggle is defined. '.repeat(300);
 await handleHook(e,'claude',{config:f.config,client});
 const r=(await new SessionStore(f.config,f.project,'claude','session-test').getTask('long')).route;
 assert.ok(r.briefTruncated);assert.notEqual(r.tier,'micro');assert.notEqual(r.decisionReason,'exploring_lower_tier');
});
test('classificationBrief keeps a short brief whole and cuts a long one at a break',()=>{
 assert.deepEqual(classificationBrief('short brief',100),{task:'short brief',truncated:null});
 // Words of 7 letters plus a space: a plain slice at the head length would end inside a word.
 const long='abcdefg '.repeat(100);const {task,truncated}=classificationBrief(long,200);
 assert.ok(task.length<=200);assert.equal(truncated.total,800);
 const head=task.slice(0,task.indexOf('\n\n[Brief cut here'));
 assert.equal(head.length,truncated.shown);assert.match(head,/(^| )abcdefg$/,'cut at a word break');
 assert.ok(long.slice(0,200-(task.length-head.length)).length%8!==0,'the naive cut would split a word');
 // The limit applies to the redacted text: redaction can push a brief over it or bring it back under.
 const grows='Call with header Bearer ab and retry. '.repeat(5);
 assert.ok(grows.length<=200&&classificationBrief(grows,200).truncated,'a brief that redaction lengthens past the limit is cut with the note');
 const shrinks='see jev-'+'a'.repeat(300)+' now';
 assert.deepEqual(classificationBrief(shrinks,200),{task:'see [REDACTED_KEY] now',truncated:null});
 const key=classificationBrief('api_key=abcdefgh1234 '+'x '.repeat(200),150).task;
 assert.ok(!key.includes('abcdefgh1234'));
});
test('selector outage retains a valid policy incumbent, not an invented choice',async t=>{const f=await fixture(t);let n=0;const client={async evaluate(s,q){if(n++)throw new Error('test outage');return {response:answer(q),cached:false};}};const o=await handleHook(event(f.project,'codex'),'codex',{config:f.config,client});assert.equal(o.hookSpecificOutput.updatedInput.model,'gpt-6.1-terra');const task=await new SessionStore(f.config,f.project,'codex','session-test').getTask('tool-1');assert.equal(task.route.decisionReason,'selector_unavailable_incumbent');});
test('low selector confidence retains the incumbent rather than escalating blindly',async t=>{const f=await fixture(t);const client={async evaluate(s,q){return {response:answer(q,q.profile?{profile:Object.keys(q.profile.criteria).at(-2),confidence:.1}:{}),cached:false};}};const o=await handleHook(event(f.project,'codex'),'codex',{config:f.config,client});assert.equal(o.hookSpecificOutput.updatedInput.model,'gpt-6.1-terra');});
test('Claude uses declared effort frontmatter and never invents a tool effort field',async t=>{const f=await fixture(t);const o=await handleHook(event(f.project),'claude',{config:f.config,client:mockClient()});const input=o.hookSpecificOutput.updatedInput;assert.equal(input.effort,undefined);assert.equal(input.model,undefined);const rec=f.config.installedProfiles.claude[input.subagent_type];assert.match(await fs.readFile(rec.path,'utf8'),/effort: high/);});
test('Codex carries model and effort while preserving task_name and fork settings',async t=>{const f=await fixture(t);const o=await handleHook(event(f.project,'codex'),'codex',{config:f.config,client:mockClient()});const x=o.hookSpecificOutput.updatedInput;assert.equal(x.reasoning_effort,'xhigh');assert.equal(x.model,'gpt-6.1-terra');assert.equal(x.task_name,'toggle');assert.equal(x.fork_turns,'none');});
test('tampered installed definitions prevent falsely reporting requested effort as applied',async t=>{const f=await fixture(t);const p=eligibleProfiles(f.config.registry,'claude',features(),f.config).candidates[0];await fs.appendFile(f.config.installedProfiles.claude[p.profileId].path,'changed');const o=await handleHook(event(f.project),'claude',{config:f.config,client:mockClient()});assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.match(o.hookSpecificOutput.additionalContext,/PROFILE_DEFINITION_CHANGED/);});
test('project definitions cannot silently shadow a user profile even under another filename',async t=>{const f=await fixture(t);const p=profileCatalog(f.config.registry,'claude')[0];const dir=path.join(f.project,'.claude','agents');await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'innocent-name.md'),`---\nname: ${p.profileId}\nmodel: other\n---`);await assert.rejects(assertInstalledProfile(f.config,p,f.project),/SHADOWS/);});
test('native resume keeps the running model without reevaluating a new effort',async t=>{const f=await fixture(t),client=mockClient();const e=event(f.project);e.tool_input.resume='existing-agent-id';assert.deepEqual(await handleHook(e,'claude',{config:f.config,client}),{});assert.equal(client.count,0);});
test('native worker stop is only an observation and never accepted training evidence',async t=>{const f=await fixture(t);await handleHook(event(f.project,'claude',{hook_event_name:'SubagentStop',agent_id:'a',last_assistant_message:'All tests passed.'}),'claude',{config:f.config,client:mockClient()});assert.equal((await readEvidence(f.config)).rows.length,0);});
test('request circuit opens after repeated failures and blocks extra HTTP calls',async t=>{const f=await fixture(t),s=await server(t,async(req,res)=>{res.writeHead(503);res.end();});f.config.endpoint=s.endpoint;f.config.allowLoopback=true;f.config.circuit.failureThreshold=2;const c=new JevClient(f.config,'fixture-key');for(let i=0;i<2;i++)await assert.rejects(c.evaluate({task:i},routeQuestions([]),'circuit-fixture'));await assert.rejects(c.evaluate({task:3},routeQuestions([]),'circuit-fixture'),/CIRCUIT_OPEN/);assert.equal(s.requests.length,2);});
test('session request cap is persisted across client instances',async t=>{const f=await fixture(t),s=await server(t);f.config.endpoint=s.endpoint;f.config.allowLoopback=true;f.config.circuit.maxRequestsPerSession=1;await new JevClient(f.config,'fixture-key').evaluate({task:1},routeQuestions([]),'cap');await assert.rejects(new JevClient(f.config,'fixture-key').evaluate({task:2},routeQuestions([]),'cap'),/REQUEST_CAP/);assert.equal(s.requests.length,1);});
test('cache is separated by account identity without persisting the key',async t=>{const f=await fixture(t),s=await server(t);f.config.endpoint=s.endpoint;f.config.allowLoopback=true;for(const key of ['account-A','account-B'])await new JevClient(f.config,key).evaluate({task:'x'},routeQuestions([]),'same');assert.equal(s.requests.length,2);});

test('registry rejects absent model strings rather than matching the string undefined',()=>{const r=defaultRegistry();delete r.models[0].model;assert.throws(()=>validateRegistry(r));});
test('mechanical fast path uses one Jev stage and the micro profile',async t=>{const f=await fixture(t),client=mockClient({role:'research',complexity:'small',reasoning:'mechanical'});const o=await handleHook(event(f.project),'claude',{config:f.config,client});assert.equal(client.count,1);assert.match(o.hookSpecificOutput.updatedInput.subagent_type,/research_micro_xhigh/);});
test('idempotent replay rechecks profile integrity without making another API call',async t=>{const f=await fixture(t),client=mockClient(),e=event(f.project);const first=await handleHook(e,'claude',{config:f.config,client});const id=first.hookSpecificOutput.updatedInput.subagent_type;await fs.appendFile(f.config.installedProfiles.claude[id].path,'tamper');const o=await handleHook(e,'claude',{config:f.config,client});assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.equal(client.count,2);});
test('project symlinked agent definitions require review instead of bypassing shadow checks',async t=>{const f=await fixture(t);const p=profileCatalog(f.config.registry,'claude')[0],dir=path.join(f.project,'.claude','agents');await fs.mkdir(dir,{recursive:true});await fs.symlink(f.config.installedProfiles.claude[p.profileId].path,path.join(dir,'alias.md'));await assert.rejects(assertInstalledProfile(f.config,p,f.project),/SYMLINK/);});
test('incremental snapshot can be read without replaying event files',async t=>{const f=await fixture(t),s=new SessionStore(f.config,f.project,'claude','projection');await s.record('user_prompt',{prompt:'goal',goalHash:'g'});s.events=()=>{throw new Error('should not replay');};assert.equal((await s.snapshot()).goal,'goal');});
test('concurrent projection updates do not lose independent native agents',async t=>{const f=await fixture(t),s=new SessionStore(f.config,f.project,'codex','projection-concurrency');await Promise.all(Array.from({length:8},(_,i)=>s.record('agent_started',{agentId:'agent-'+i,agentType:'worker'},'agent-'+i)));assert.equal((await s.snapshot()).agents.length,8);});
test('starter configuration cannot claim measured calibration before environment binding',()=>{const {c,f,ps}=prepared();const rs=records(c,ps[0],f);c.optimization.evaluationContext='native-default-unvalidated';assert.throws(()=>validateEvaluation(rs[0],c),/CONTEXT_NOT_CONFIGURED/);});
test('explicit install mode is written even when provided env omits JEV_MODE',async t=>{const f=await fixture(t);const {install}=await import('../src/install.mjs');const {loadConfig}=await import('../src/config.mjs');const file=path.join(f.root,'source.env');await fs.writeFile(file,'TYPESAFE_API_KEY=fixture-key\n');await install({home:f.home,project:f.project,envFile:file,mode:'shadow',yes:true});assert.equal((await loadConfig(path.join(f.home,'.config','jev-hooks','config.json'),{})).config.mode,'shadow');});

test('a failed attempt climbs the effort ladder of its model first, then goes to the next model at its starting effort',async t=>{
  const f=await fixture(t);const client=mockClient({failure:'implementation'}),deps={config:f.config,client};const first=event(f.project,'codex');
  const fail=e=>handleHook({...e,hook_event_name:'PostToolUseFailure',error:'Implementation error',tool_response:{is_error:true}},'codex',deps);
  const seen=[];let e=first;
  for(const id of [first.tool_use_id,'retry-2','retry-3']){e={...first,tool_use_id:id};const o=await handleHook(e,'codex',deps);
    seen.push([o.hookSpecificOutput.updatedInput.model,o.hookSpecificOutput.updatedInput.reasoning_effort]);await fail(e);}
  assert.deepEqual(seen,[['gpt-6.1-terra','xhigh'],['gpt-6.1-terra','max'],['gpt-6.2-sol','high']]);
  const different=structuredClone(first);different.tool_use_id='unrelated';different.tool_input.message='Implement a completely different task.';
  const other=await handleHook(different,'codex',deps);
  assert.equal(other.hookSpecificOutput.updatedInput.model,'gpt-6.1-terra');assert.equal(other.hookSpecificOutput.updatedInput.reasoning_effort,'xhigh');});
test('network failures do not automatically buy a stronger model',async t=>{const f=await fixture(t),deps={config:f.config,client:mockClient({failure:'environment'})};const e=event(f.project,'codex');await handleHook(e,'codex',deps);await handleHook({...e,hook_event_name:'PostToolUseFailure',error:'timeout'},'codex',deps);const o=await handleHook({...e,tool_use_id:'again'},'codex',deps);assert.equal(o.hookSpecificOutput.updatedInput.reasoning_effort,'xhigh');});
test('context failures defer to Main rather than treating extra effort as missing information',async t=>{const f=await fixture(t),deps={config:f.config,client:mockClient({failure:'context'})};const e=event(f.project,'codex');await handleHook(e,'codex',deps);await handleHook({...e,hook_event_name:'PostToolUseFailure',error:'missing spec'},'codex',deps);const o=await handleHook({...e,tool_use_id:'again'},'codex',deps);assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.match(o.hookSpecificOutput.additionalContext,/gather_context_or_replan/);});
test('retry escalation is bounded and never launches a worker',async()=>{const {recoveryCandidates}=await import('../src/recovery.mjs');const {c,ps}=prepared();const r=recoveryCandidates(ps,{count:4,category:'implementation',profileId:ps[0].profileId},c,'claude');assert.equal(r.deferred,true);assert.equal(r.action,'retry_escalation_budget_exhausted');});

test('legacy custom mappings cannot silently reset when only an API key file is supplied',async t=>{const f=await fixture(t);const {install}=await import('../src/install.mjs');const dir=path.join(f.home,'.config','jev-hooks');await fs.mkdir(dir,{recursive:true});const legacy={...f.config,schema:3,models:{claude:{standard:'custom-provider-model'}}};await fs.writeFile(path.join(dir,'config.json'),JSON.stringify(legacy));const env=path.join(f.root,'key-only.env');await fs.writeFile(env,'TYPESAFE_API_KEY=test-key\n');await assert.rejects(install({home:f.home,project:f.project,envFile:env,yes:true}),/LEGACY_CUSTOM_MAPPING_REQUIRES_EXPLICIT/);});
test('feedback template is deliberately not importable as real validation evidence',async()=>{const c=cfg();const template=JSON.parse(await fs.readFile(new URL('../config/evaluation.template.json',import.meta.url),'utf8'));assert.throws(()=>validateEvaluation(template,c),/LIVE_EVALUATION_REQUIRED/);});
test('shadow mode stays observational when a pending call policy changes',async t=>{const f=await fixture(t);f.config.mode='shadow';const e=event(f.project);const deps={config:f.config,client:mockClient()};assert.deepEqual(await handleHook(e,'claude',deps),{});f.config.optimization.objective='cost';assert.deepEqual(await handleHook(e,'claude',deps),{});});
