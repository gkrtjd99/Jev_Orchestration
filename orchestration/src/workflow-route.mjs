// Jev assignments for the agent() calls of a Workflow, asked for before the script is written.
// Each task goes through the same hook path as a native Agent call of the same session (classification,
// keep-native tiers, retry escalation, installed-profile checks), as a synthetic PreToolUse event. Only the
// chosen profile name is returned: the Workflow author writes it into agent(..., {agentType}).
// It never starts a worker and never prints credentials.
// Limitation: an agent a Workflow starts reports to the Workflow, not through Agent Post hooks, so its failure is
// never filed. Routing the same task again therefore does not escalate as a failed native delegation would.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { handleHook } from './hooks.mjs';
import { projectFor } from './config.mjs';
import { WORKFLOW_ROUTE_PREFIX } from './state.mjs';
import { profileCatalog } from './catalog.mjs';
import { assert, object } from './util.mjs';
import { BUILTIN_AGENT_TYPES } from './workflow-scan.mjs';

export const ROUTE_LIMITS=Object.freeze({inputBytes:262144,tasks:32,descriptionChars:200,promptChars:65536,concurrency:4,reasonChars:300});
const ID=/^[a-z0-9][a-z0-9-]{0,31}$/;

export function validateRouteInput(value){
  assert(object(value)&&Array.isArray(value.tasks)&&value.tasks.length>=1&&value.tasks.length<=ROUTE_LIMITS.tasks,'INVALID_ROUTE_INPUT');
  const seen=new Set();
  return value.tasks.map(t=>{
    assert(object(t)&&typeof t.id==='string'&&ID.test(t.id)&&!seen.has(t.id),'INVALID_ROUTE_INPUT');seen.add(t.id);
    assert(typeof t.prompt==='string'&&t.prompt.trim()&&t.prompt.length<=ROUTE_LIMITS.promptChars,'INVALID_ROUTE_INPUT');
    assert(t.description===undefined||(typeof t.description==='string'&&t.description.length<=ROUTE_LIMITS.descriptionChars),'INVALID_ROUTE_INPUT');
    // A call written with a built-in agentType keeps it for routing (Explore and Plan fix the role, as natively).
    assert(t.agentType===undefined||(typeof t.agentType==='string'&&BUILTIN_AGENT_TYPES.has(t.agentType)&&t.agentType!=='workflow-subagent'),'INVALID_ROUTE_INPUT');
    assert(Object.keys(t).every(k=>['id','description','prompt','agentType'].includes(k)),'INVALID_ROUTE_INPUT');
    return {id:t.id,prompt:t.prompt,...(t.description?{description:t.description}:{}),...(t.agentType?{agentType:t.agentType}:{})};
  });
}

export async function readRouteInput(file){
  assert(typeof file==='string'&&path.isAbsolute(file),'ABSOLUTE_INPUT_REQUIRED');
  const stat=await fs.stat(file);
  assert(stat.isFile()&&stat.size<=ROUTE_LIMITS.inputBytes,'INVALID_ROUTE_INPUT');
  let value;
  try{value=JSON.parse(await fs.readFile(file,'utf8'));}catch{assert(false,'INVALID_ROUTE_INPUT');}
  return validateRouteInput(value);
}

const clip=text=>text.replace(/\s+/g,' ').trim().slice(0,ROUTE_LIMITS.reasonChars);

/** One task's decision from the hook's answer to its synthetic Agent call. */
export function decisionOf(output,catalog){
  const out=output?.hookSpecificOutput;
  const agentType=out?.updatedInput?.subagent_type;
  if(typeof agentType==='string'&&agentType){
    const p=catalog.find(x=>x.profileId===agentType);
    return {decision:'profile',agentType,...(p?{model:p.model,effort:p.effort??null}:{})};
  }
  // A strict failure policy refuses the call when routing is unavailable: that is no decision to keep it native.
  if(out?.permissionDecision==='deny')return {decision:'blocked',reason:clip(out.permissionDecisionReason||'denied')};
  if(typeof out?.additionalContext==='string'&&out.additionalContext)return {decision:'native',reason:clip(out.additionalContext)};
  return {decision:'native',reason:'kept_native_or_skipped'};
}

/**
 * Routes each task as the hooks would route a native Agent call with that prompt in session `session`.
 * deps: {config, apiKey, client, runtimeEnv} as loadConfig returns them (client only in tests).
 */
export async function routeWorkflowTasks({session,cwd,tasks},deps){
  assert(typeof session==='string'&&/^[A-Za-z0-9._-]{1,128}$/.test(session),'INVALID_SESSION');
  const cfg=deps.config;
  assert(cfg.mode==='active','ROUTING_REQUIRES_ACTIVE_MODE');
  assert(cfg.enabledRuntimes.includes('claude'),'CLAUDE_RUNTIME_NOT_ENABLED');
  const project=await projectFor(cfg,cwd);
  assert(project,'PROJECT_NOT_ALLOWED');
  const catalog=profileCatalog(cfg.registry,'claude');
  const results=new Array(tasks.length);let next=0;
  const worker=async()=>{
    while(next<tasks.length){
      const i=next++,t=tasks[i];
      const event={hook_event_name:'PreToolUse',session_id:session,cwd,permission_mode:'default',
        tool_name:'Agent',tool_use_id:WORKFLOW_ROUTE_PREFIX+randomUUID(),
        tool_input:{prompt:t.prompt,...(t.description?{description:t.description}:{}),...(t.agentType?{subagent_type:t.agentType}:{})}};
      let output;
      try{output=await handleHook(event,'claude',deps);}
      catch(error){results[i]={id:t.id,decision:'blocked',reason:`routing failed (${/^[A-Z0-9_]+$/.test(error?.code||'')?error.code:'JEV_UNAVAILABLE'})`};continue;}
      results[i]={id:t.id,...decisionOf(output,catalog)};
    }
  };
  await Promise.all(Array.from({length:Math.min(ROUTE_LIMITS.concurrency,tasks.length)},worker));
  return {status:results.some(r=>r.decision==='blocked')?'PARTIAL':'OK',project,results};
}
