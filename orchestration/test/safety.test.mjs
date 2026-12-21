import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {defaults,parseEnv,validateConfig,loadConfig} from '../src/config.mjs';
import {readPrivateEnv} from '../src/safety.mjs';
import {eligibleProfiles,candidateRubric,summarizeEvidence,optimizeCandidates,taskClass} from '../src/optimizer.mjs';
import {profileCatalog} from '../src/catalog.mjs';
import {handleHook} from '../src/hooks.mjs';
import {revisionFingerprint,inventory} from '../src/documents.mjs';
import {SessionStore} from '../src/state.mjs';
import {JevClient} from '../src/jev.mjs';
import {hash,writeJSON} from '../src/util.mjs';
import {fixture,event,mockClient,answer,server} from './helpers.mjs';
const fts={role:'implement',complexity:'bounded',reasoning:'routine',risk:'normal',information:'sufficient',reading:'targeted',uncertain:false};
const deps=f=>({config:f.config,client:mockClient(),runtimeEnv:{}});

test('production defaults require egress consent and confirmed capabilities',()=>{const c=defaults('/tmp/fresh');assert.equal(c.mode,'shadow');assert.equal(c.safety.allowEgress,false);assert.equal(c.safety.codexRewriteApproved,false);assert.equal(c.safety.retainPromptText,false);assert.equal(eligibleProfiles(c.registry,'claude',fts,c).candidates.length,0);});
for(const mode of ['shadow','advisory','active'])test('no egress consent makes zero Jev calls in '+mode,async t=>{const f=await fixture(t),d=deps(f);f.config.mode=mode;f.config.safety.allowEgress=false;const o=await handleHook(event(f.project),'claude',d);assert.equal(d.client.count,0);assert.equal(o.hookSpecificOutput?.updatedInput,undefined);});
test('unconfirmed capabilities avoid even a classification request',async t=>{const f=await fixture(t),d=deps(f);f.config.registry.models.forEach(m=>m.availability='declared');await handleHook(event(f.project),'claude',d);assert.equal(d.client.count,0);});
for(const rt of ['claude','codex'])test(rt+' advisory evaluates but never changes the pending tool',async t=>{const f=await fixture(t),d=deps(f);f.config.mode='advisory';const o=await handleHook(event(f.project,rt),rt,d);assert.equal(d.client.count,2);assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.equal(o.hookSpecificOutput.permissionDecision,undefined);assert.match(o.hookSpecificOutput.additionalContext,/UNCHANGED/);});
test('Codex active rewrite requires separate acknowledgement of allow semantics',async t=>{const f=await fixture(t),d=deps(f);f.config.safety.codexRewriteApproved=false;const o=await handleHook(event(f.project,'codex'),'codex',d);assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.equal(o.hookSpecificOutput.permissionDecision,undefined);assert.equal(d.client.count,2);});

test('Codex rejects a higher-tier explicit worker before project and egress checks',async t=>{
 const f=await fixture(t),d=deps(f);
 f.config.mode='off';
 f.config.safety.codexMainModelCeiling=true;
 f.config.safety.allowEgress=false;
 const raw=event(f.home,'codex',{model:'gpt-6.2-sol'});
 raw.tool_input.agent_type='owner-specialist';
 raw.tool_input.model='gpt-6.2-astra';
 for(const tool_name of ['spawn_agent','agents.spawn_agent','multi_agent.spawn_agent','collaborationspawn_agent']){
  const out=await handleHook({...raw,tool_name},'codex',d);
  assert.equal(out.hookSpecificOutput.permissionDecision,'deny');
  assert.equal(out.hookSpecificOutput.updatedInput,undefined);
 }
 raw.tool_input.model='gpt-6.1-terra';
 assert.deepEqual(await handleHook(raw,'codex',d),{});
 raw.tool_input.model='unknown-worker';
 assert.equal((await handleHook(raw,'codex',d)).hookSpecificOutput.permissionDecision,'deny');
 assert.equal(d.client.count,0);
});

test('Codex candidates and rewritten model stay at or below the active caller tier',async t=>{
 // A route only moves work down from the native tier, so the ceiling matters when Main itself runs a low tier.
 const f=await fixture(t);
 f.config.safety.codexMainModelCeiling=true;
 const inspected=[];
 const client={async evaluate(state,questions){
  if(state.candidates)inspected.push(...state.candidates.map(p=>p.model));
  return {response:answer(questions),cached:false};
 }};
 const sol=event(f.project,'codex',{model:'gpt-6.2-sol',tool_use_id:'call_sol'});
 const routed=await handleHook(sol,'codex',{config:f.config,client});
 assert.equal(routed.hookSpecificOutput.updatedInput.model,'gpt-6.1-terra');
 assert.equal(routed.hookSpecificOutput.updatedInput.message,sol.tool_input.message);
 assert.equal(routed.hookSpecificOutput.updatedInput.agent_type,sol.tool_input.agent_type);
 const luna=event(f.project,'codex',{model:'gpt-6-luna',tool_use_id:'call_luna'});
 const held=await handleHook(luna,'codex',{config:f.config,client});
 assert.equal(held.hookSpecificOutput?.updatedInput,undefined,'no worker above a micro Main');
 assert.match(held.hookSpecificOutput.additionalContext,/no_compatible_profile/);
 // The second Jev judgment between tiers is off by default (optimization.jevSelectProfile); candidates sent
 // to it must stay within the ceiling as well.
 assert.ok(inspected.every(model=>['gpt-6.2-sol','gpt-6.1-terra','gpt-6-luna'].includes(model)));
 f.config.safety.codexMainModelCeiling=false;
 const open=await handleHook({...luna,tool_use_id:'call_luna_open'},'codex',{config:f.config,client});
 assert.equal(open.hookSpecificOutput.updatedInput.model,'gpt-6.1-terra','without the ceiling the light tier is used');
});

test('trusted Codex folders expand routing only with the scope flag and egress',async t=>{
 const f=await fixture(t),d=deps(f);
 const codexHome=path.join(f.home,'.codex');
 const project=path.join(f.root,'new-trusted-project');
 await fs.mkdir(codexHome);
 await fs.mkdir(project);
 const trust=level=>fs.writeFile(path.join(codexHome,'config.toml'),`[projects.${JSON.stringify(project)}]\ntrust_level = ${JSON.stringify(level)}\n`);
 await trust('trusted');
 d.runtimeEnv.CODEX_HOME=codexHome;
 const raw=event(project,'codex');
 assert.deepEqual(await handleHook(raw,'codex',d),{});
 f.config.safety.codexTrustedProjects=true;
 f.config.safety.allowEgress=false;
 assert.deepEqual(await handleHook(raw,'codex',d),{});
 assert.equal(d.client.count,0);
 f.config.safety.allowEgress=true;
 const routed=await handleHook(raw,'codex',d);
 assert.ok(routed.hookSpecificOutput.updatedInput.model);
 assert.equal(d.client.count,2);
 await trust('untrusted');
 assert.deepEqual(await handleHook({...raw,tool_use_id:'after-revocation'},'codex',d),{});
 assert.deepEqual(await handleHook(event(project),'claude',d),{});
 assert.equal(d.client.count,2);
});

test('only a stalled Main Sol turn may explicitly exceed its ceiling for Astra',async t=>{
 const f=await fixture(t),d=deps(f);
 f.config.safety.codexMainModelCeiling=true;
 f.config.safety.codexSolAstraEscalation=true;
 const codexHome=path.join(f.home,'.codex');
 const sessions=path.join(codexHome,'sessions','2026','12','04');
 await fs.mkdir(sessions,{recursive:true});
 d.runtimeEnv.CODEX_HOME=codexHome;
 const session_id=randomUUID(),turn_id=randomUUID();
 const transcript_path=path.join(sessions,`rollout-2026-12-04T00-00-00-${session_id}.jsonl`);
 const raw=event(f.project,'codex',{session_id,turn_id,transcript_path,model:'gpt-6.2-sol'});
 raw.tool_input.model='gpt-6.2-astra';
 const writeEvidence=(age,failed)=>{
  const started=Math.floor((Date.now()-age)/1000)*1000;
  const record=(time,type,payload)=>({timestamp:new Date(time).toISOString(),type,payload});
  const rows=[record(started-1000,'session_meta',{id:session_id,session_id,source:'exec',thread_source:'user'}),
   record(started,'event_msg',{type:'task_started',turn_id,root_turn_id:turn_id,started_at:started/1000,
    turn_attribution:{turn_id,root_turn_id:turn_id,parent_turn_id:null,initiating_agent_path:null}})];
  if(failed)rows.push(record(started+2000,'event_msg',{type:'item_completed',thread_id:session_id,turn_id,
   started_at_ms:started+1000,completed_at_ms:started+2000,item:{id:'call-1',type:'CommandExecution',status:'failed',exit_code:1}}));
  return fs.writeFile(transcript_path,rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
 };
 await writeEvidence(60_000,true);
 assert.equal((await handleHook(raw,'codex',d)).hookSpecificOutput.permissionDecision,'deny');
 await writeEvidence(360_000,false);
 assert.equal((await handleHook(raw,'codex',d)).hookSpecificOutput.permissionDecision,'deny');
 await writeEvidence(360_000,true);
 assert.equal((await handleHook({...raw,agent_id:'child'},'codex',d)).hookSpecificOutput.permissionDecision,'deny');
 const allowed=(await handleHook(raw,'codex',d)).hookSpecificOutput;
 assert.equal(allowed.permissionDecision,undefined);
 assert.equal(allowed.updatedInput,undefined);
 assert.match(allowed.additionalContext,/explicit Astra delegation/);
 const audit=(await new SessionStore(f.config,f.project,'codex',session_id).events()).find(e=>e.type==='codex_astra_escalation');
 assert.equal(audit.failedAttempts,1);
 assert.equal(d.client.count,0);
});

for(const rt of ['claude','codex'])for(const field of ['model','reasoning_effort'])test(rt+' preserves explicit '+field,async t=>{const f=await fixture(t),d=deps(f),e=event(f.project,rt);e.tool_input[field]='owner-selected';const o=await handleHook(e,rt,d);assert.equal(o.hookSpecificOutput?.updatedInput,undefined);assert.equal(d.client.count,0);});
test('unknown Codex permission-affecting fields preserve original input',async t=>{const f=await fixture(t),d=deps(f),e=event(f.project,'codex');e.tool_input.sandbox_mode='read-only';const o=await handleHook(e,'codex',d);assert.equal(d.client.count,0);assert.equal(o.hookSpecificOutput?.permissionDecision,undefined);});
test('current Claude forced subagent environment overrides routing',async t=>{const f=await fixture(t),d=deps(f);d.runtimeEnv.CLAUDE_CODE_SUBAGENT_MODEL='owner-model';await handleHook(event(f.project),'claude',d);assert.equal(d.client.count,0);});
test('nested worker delegation cannot recursively invoke Jev',async t=>{const f=await fixture(t),d=deps(f);await handleHook({...event(f.project),agent_id:'child'},'claude',d);assert.equal(d.client.count,0);});
test('nested prompts never overwrite the parent goal',async t=>{const f=await fixture(t),d=deps(f),e=event(f.project);await handleHook({...e,hook_event_name:'UserPromptSubmit',prompt:'parent goal'},'claude',d);await handleHook({...e,hook_event_name:'UserPromptSubmit',agent_id:'child',prompt:'child goal'},'claude',d);const s=await new SessionStore(f.config,f.project,'claude',e.session_id).snapshot();assert.equal(s.goalHash,hash('parent goal'));assert.equal(s.goal,'');});
test('raw prompt content is absent from default state records',async t=>{const f=await fixture(t),d=deps(f),e=event(f.project);await handleHook({...e,hook_event_name:'UserPromptSubmit',prompt:'PRIVATE_UNIQUE_USER_REQUEST'},'claude',d);const records=await new SessionStore(f.config,f.project,'claude',e.session_id).events();assert.ok(!JSON.stringify(records).includes('PRIVATE_UNIQUE_USER_REQUEST'));});
for(const value of ['A=x\nA=y','A=${HOME}','A=`whoami`'])test('private env rejects ambiguous or executable-looking syntax '+JSON.stringify(value),()=>assert.throws(()=>parseEnv(value)));
test('world-readable key files are rejected rather than silently accepted',async t=>{const f=await fixture(t),file=path.join(f.home,'unsafe.env');await fs.writeFile(file,'TYPESAFE_API_KEY=test');await fs.chmod(file,0o644);await assert.rejects(readPrivateEnv(file),/MODE_600/);});
test('unapproved HTTPS endpoint cannot receive a key through env override',async t=>{const f=await fixture(t),file=path.join(f.home,'config.json');await writeJSON(file,f.config);await assert.rejects(loadConfig(file,{TYPESAFE_BASE_URL:'https://not-approved.invalid'}),/ENDPOINT_NOT_APPROVED/);});
test('secret-bearing prompt never reaches transport',async t=>{const f=await fixture(t),d=deps(f),e=event(f.project);e.tool_input.prompt='authorization=do-not-transmit-this';await handleHook(e,'claude',d);assert.equal(d.client.count,0);});
test('dirty source content invalidates routing without a git commit',async t=>{const f=await fixture(t);await fs.mkdir(path.join(f.project,'src'));const file=path.join(f.project,'src/main.js');await fs.writeFile(file,'export const x=1');const a=await revisionFingerprint(f.project,await inventory(f.project,f.config));await fs.writeFile(file,'export const x=2');const b=await revisionFingerprint(f.project,await inventory(f.project,f.config));assert.notEqual(a,b);});
test('old pending tool decision is not applied after a workspace edit',async t=>{const f=await fixture(t),d=deps(f),e=event(f.project);assert.ok((await handleHook(e,'claude',d)).hookSpecificOutput.updatedInput);await fs.writeFile(path.join(f.project,'new-source.js'),'changed');const o=await handleHook(e,'claude',d);assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.match(o.hookSpecificOutput.additionalContext,/WORKSPACE_OR_GOAL_CHANGED/);});
test('mid-flight source edits prevent applying a stale Jev result',async t=>{const f=await fixture(t);let n=0;const client={async evaluate(s,q){n++;if(n===2)await fs.writeFile(path.join(f.project,'source.js'),'changed during selection');return {response:answer(q),cached:false,latencyMs:0};}};const o=await handleHook(event(f.project),'claude',{config:f.config,client,runtimeEnv:{}});assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.match(o.hookSpecificOutput.additionalContext,/WORKSPACE_OR_GOAL_CHANGED/);});
test('mandatory document missing is not silently omitted',async t=>{const f=await fixture(t),d=deps(f);f.config.requiredDocuments=['docs/required-contract.md'];const o=await handleHook(event(f.project),'claude',d);assert.equal(d.client.count,0);assert.match(o.hookSpecificOutput.additionalContext,/REQUIRED_DOCUMENT_MISSING/);});
test('selector abstention does not silently rewrite using the policy incumbent',async t=>{const f=await fixture(t),o=await handleHook(event(f.project),'claude',{config:f.config,client:mockClient({profile:'defer'}),runtimeEnv:{}});assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.match(o.hookSpecificOutput.additionalContext,/selector_abstained/);});
for(const rt of ['claude','codex'])test(rt+' bounded implementation starts at the light start effort; the higher rungs are kept for a failed attempt',async t=>{const f=await fixture(t),ps=eligibleProfiles(f.config.registry,rt,fts,f.config).candidates,lightStart=rt==='claude'?'high':'xhigh';assert.equal(ps[0].slot,'light');assert.equal(ps[0].effort,lightStart);assert.deepEqual(ps.filter(p=>p.start).map(p=>[p.slot,p.effort]),[['light',lightStart],['standard','high'],['strategic','medium']]);assert.ok(ps.some(p=>p.slot==='light'&&p.effort==='max'&&!p.start));});
test('a higher rung is never chosen on a first attempt, even when the selector names it',async t=>{const f=await fixture(t),ps=eligibleProfiles(f.config.registry,'claude',fts,f.config).candidates,p=ps.find(p=>p.slot==='light'&&p.effort==='max');const o=await handleHook(event(f.project),'claude',{config:f.config,client:mockClient({profile:p.profileId}),runtimeEnv:{}});assert.equal(o.hookSpecificOutput.updatedInput.subagent_type,ps[0].profileId);});
test('max has a distinct task-fit rubric, not just a different label',async t=>{const f=await fixture(t),ps=eligibleProfiles(f.config.registry,'claude',fts,f.config).candidates;assert.notEqual(candidateRubric(ps.find(p=>p.effort==='max'),fts).chooseWhen,candidateRubric(ps.find(p=>p.effort==='xhigh'),fts).chooseWhen);});
test('disallowing max removes it rather than silently mapping it to another effort',async t=>{const f=await fixture(t);f.config.safety.allowMaxEffort=false;assert.ok(eligibleProfiles(f.config.registry,'claude',fts,f.config).candidates.every(p=>p.effort!=='max'));});
test('one-line sensitive task cannot fall into the light tier',async t=>{const f=await fixture(t);const ps=eligibleProfiles(f.config.registry,'codex',{...fts,complexity:'small',risk:'sensitive'},f.config).candidates;assert.ok(ps.length);assert.ok(ps.every(p=>['standard','strategic'].includes(p.slot)));});
test('disjoint benchmark task cohorts cannot establish a measured advantage',async t=>{const f=await fixture(t),ps=eligibleProfiles(f.config.registry,'claude',fts,f.config).candidates;const evidence=Object.fromEntries(ps.slice(0,2).map((p,i)=>[p.profileId,{n:60,successLower:.95,meanCostUsd:i?.01:.1,meanDurationMs:i?100:1000,cohortHash:'different-'+i}]));const o=optimizeCandidates(ps,evidence,f.config.optimization);assert.equal(o.baseline.profileId,ps[0].profileId);});

test('a failed attempt climbs one step at a time: the next effort of its model, then the next model at its starting effort',async t=>{
 const f=await fixture(t);const {recoveryCandidates}=await import('../src/recovery.mjs');
 const walk=(runtime,features)=>{const ps=eligibleProfiles(f.config.registry,runtime,features,f.config).candidates;
  let current=recoveryCandidates(ps,null,f.config,runtime).candidates[0];const steps=[[current.slot,current.effort,'none']];
  for(;;){const r=recoveryCandidates(ps,{count:1,category:'implementation',profileId:current.profileId},f.config,runtime);
   if(r.deferred){steps.push(r.action);return steps;}
   assert.equal(new Set(r.candidates.map(p=>p.slot+p.effort)).size,1);current=r.candidates[0];steps.push([current.slot,current.effort,r.action]);}};
 const up='more_effort_same_model',next='escalate_to_next_tier',end='no_supported_escalation_remaining';
 assert.deepEqual(walk('claude',fts),[['light','high','none'],['light','xhigh',up],['light','max',up],['standard','high',next],['standard','xhigh',up],['strategic','medium',next],['strategic','high',up],['strategic','xhigh',up],end]);
 assert.deepEqual(walk('codex',fts),[['light','xhigh','none'],['light','max',up],['standard','high',next],['standard','xhigh',up],['strategic','medium',next],['strategic','high',up],['strategic','xhigh',up],end]);
 // The micro tier has one effort: its failure goes straight to the next model. Research stops at standard.
 const lookup={...fts,role:'research',complexity:'small',reasoning:'mechanical'};
 assert.deepEqual(walk('codex',lookup),[['micro','max','none'],['light','xhigh',next],['light','max',up],['standard','high',next],['standard','xhigh',up],end]);
 assert.deepEqual(walk('claude',lookup).slice(0,2),[['micro','xhigh','none'],['light','high',next]]);});

test('unknown user agent in the reserved-looking namespace is not silently replaced',async t=>{const f=await fixture(t),d=deps(f),e=event(f.project);e.tool_input.subagent_type='jev4_implement_owner_special';const o=await handleHook(e,'claude',d);assert.equal(d.client.count,0);assert.equal(o.hookSpecificOutput.updatedInput,undefined);assert.match(o.hookSpecificOutput.additionalContext,/UNREGISTERED_PROFILE/);});
