import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { hash, object, readJSON, writeJSON, withLock } from './util.mjs';
// Look-back for recognising a re-issued delegation (see claimReissue). In permission mode auto the host refuses
// a call whose input a hook changed and Main issues it again, with a new tool_use_id, in its next response.
// In two recorded desktop sessions the two calls' decisions were stored 5.6-10.8 s apart (15 of 15; at most
// 12.6 s between the two calls in Main's transcript). The window is about ten times the slowest of those, so
// one slow Main turn still fits, while an identical input that appears later is treated as a call of its own.
export const REISSUE_WINDOW_MS=120000;
// Rewrites remembered per rewritten input. Only delegations whose rewritten inputs are byte-identical share a
// list (the same task issued more than once in one turn), so eight is already more than a parallel batch needs.
export const REISSUE_KEEP=8;
const blank=()=>({schema:1,resetAt:0,goal:null,unverifiedPrompt:false,tasks:{},agents:{},failures:{},lastFailure:null,openFailure:null});
// Routes asked for the agent() calls of a Workflow (bin/jev-route.mjs) are kept in the event log but never become
// task entries: no native launch or report follows them, and they must not push real tasks out of the bounded list.
export const WORKFLOW_ROUTE_PREFIX='wf-';
function bounded(map,max=64){return Object.fromEntries(Object.entries(map).sort((a,b)=>b[1].time-a[1].time).slice(0,max));}
function applyEvent(state,e){
  if(e.type==='session_reset')return {...blank(),resetAt:e.time};
  if(e.time<state.resetAt)return state;
  if(e.type==='user_prompt'&&!state.goal)state.goal=e;
  if(e.type==='unverified_prompt')state.unverifiedPrompt=true;
  if(e.type==='route'&&!String(e.taskId).startsWith(WORKFLOW_ROUTE_PREFIX)){
    const previous=state.tasks[e.taskId]||{};
    state.tasks[e.taskId]={...previous,taskId:e.taskId,role:e.route.role,tier:e.route.tier,model:e.route.model,effort:e.route.effort,
      decisionId:e.route.decisionId,status:previous.status||'route_requested',time:Math.max(previous.time||0,e.time)};
  }
  if(e.type==='delegation_reissued'){
    // The refused first call never ran: its entry moves to the call that carries the same decision.
    const from=state.tasks[e.reissueOf];
    if(from){
      const {status,agentId,...decided}=from;const now=state.tasks[e.taskId]||{};
      state.tasks[e.taskId]={...decided,...now,taskId:e.taskId,status:now.status||'route_requested',time:Math.max(now.time||0,e.time)};
      delete state.tasks[e.reissueOf];
    }
    // Failure events are never removed here. A Post event the host reports for a call is kept as reported,
    // whichever of the two calls it names and whenever it arrives (none was observed for a refused call).
  }
  if(e.type==='delegation_repeated'){
    // A later call with an input this extension already produced: listed under its own id, next to the original.
    const now=state.tasks[e.taskId]||{};
    state.tasks[e.taskId]={role:e.role,tier:e.tier,model:e.model,effort:e.effort,decisionId:e.decisionId,...now,taskId:e.taskId,
      status:now.status||'route_requested',time:Math.max(now.time||0,e.time)};
  }
  if(e.type==='spawn_observed')state.tasks[e.taskId]={...state.tasks[e.taskId],taskId:e.taskId,
    status:e.failed?'spawn_failed':'spawn_acknowledged',...(e.agentId?{agentId:e.agentId}:{}),time:e.time};
  if(e.type==='agent_started')state.agents[e.agentId]={...state.agents[e.agentId],agentId:e.agentId,type:e.agentType,
    status:state.agents[e.agentId]?.status||'start_observed',time:e.time};
  if(e.type==='agent_stopped')state.agents[e.agentId]={agentId:e.agentId,type:e.agentType,status:'stop_observed_not_verified',time:e.time};
  if(e.type==='failure'&&(!state.lastFailure||state.lastFailure.time<=e.time))state.lastFailure=e;
  if(e.type==='failure'&&e.taskSignature&&e.taskId){
    state.failures??={};
    const old=state.failures[e.taskSignature]||{attempts:{}};
    old.attempts[e.taskId]={category:e.category,profileId:e.profileId,time:e.time};
    old.attempts=bounded(old.attempts,8);old.time=e.time;state.failures[e.taskSignature]=old;
    state.failures=bounded(state.failures);
  }
  // The latest failed attempt of a job handed straight to a worker (no plan step) stays open until a report filed
  // under the same task is judged complete. While it is open, the next delegation may be the same job in other
  // words (router.mjs asks the judge), so it is remembered by signature and a short description
  // of the job (adapters.mjs `label`): the judge needs it to tell that job from another one of the same kind.
  // The brief kept is the first one of the job (a later attempt's brief often says only what is left), so the judge
  // still sees the goal the job was given.
  if(e.type==='failure'&&e.taskSignature&&e.taskId&&!e.step&&e.category==='implementation'){
    const brief=state.openFailure?.taskSignature===e.taskSignature&&state.openFailure.brief?state.openFailure.brief:typeof e.brief==='string'&&e.brief?e.brief.slice(0,BRIEF_CHARS):null;
    state.openFailure={taskSignature:e.taskSignature,time:e.time,...(typeof e.label==='string'&&e.label?{label:e.label}:{}),...(Array.isArray(e.targets)&&e.targets.length?{targets:e.targets.filter(x=>typeof x==='string').slice(0,8)}:{}),...(brief?{brief}:{})};
  }
  if(e.type==='failure_resolved'&&state.openFailure?.taskSignature===e.taskSignature&&state.openFailure.time<=e.time)state.openFailure=null;
  state.tasks=bounded(state.tasks);state.agents=bounded(state.agents);return state;
}
// Characters of a routed task's brief kept with its record (redacted), for the continuation judge if it fails.
// 600, not 300: a brief often says what it covers in its last sentence ("only for the help center search"), and
// cut at 300 the judge took the same fix on another area for the failed job (continuation-eval, 2026-11-30).
export const BRIEF_CHARS=600;
export class SessionStore{
  constructor(cfg,project,runtime,session){
    this.scope=hash({project,runtime,session});
    this.dir=path.join(cfg.stateDir,'sessions',this.scope);this.cfg=cfg;
    this.projectionFile=path.join(this.dir,'projection.json');
  }
  async record(type,data={},id=null){
    const event={type,time:Date.now(),...data};
    const name=id?hash([type,id]):`${String(event.time).padStart(16,'0')}-${randomUUID()}`;
    await writeJSON(path.join(this.dir,'events',name+'.json'),event);
    if(['session_reset','user_prompt','unverified_prompt','route','delegation_reissued','delegation_repeated','spawn_observed','agent_started','agent_stopped','failure','failure_resolved'].includes(type)){
      await withLock(this.projectionFile+'.lock',async()=>{
        let state=await readJSON(this.projectionFile,null);
        if(!state)state=(await this.events()).reduce(applyEvent,blank());
        state=applyEvent(state,event);await writeJSON(this.projectionFile,state);
      });
    }
    return event;
  }
  async events(){
    let files;try{files=await fs.readdir(path.join(this.dir,'events'));}catch(e){if(e.code==='ENOENT')return [];throw e;}
    if(files.length>5000){const e=new Error('SESSION_HISTORY_LIMIT');e.code='SESSION_HISTORY_LIMIT';throw e;}
    const all=[];for(const f of files.filter(x=>x.endsWith('.json'))){const e=await readJSON(path.join(this.dir,'events',f),null);if(e)all.push(e);}
    return all.sort((a,b)=>a.time-b.time);
  }
  async snapshot(){
    let state=await readJSON(this.projectionFile,null);
    if(!state){
      await withLock(this.projectionFile+'.lock',async()=>{
        state=await readJSON(this.projectionFile,null);
        if(!state){state=(await this.events()).reduce(applyEvent,blank());await writeJSON(this.projectionFile,state);}
      });
    }
    const last=state.goal;
    const recent=map=>Object.values(map).sort((a,b)=>a.time-b.time).slice(-8).map(({time,...x})=>x);
    return {goal:last?.prompt||'',goalHash:last?.goalHash||'',goalEligible:!!last&&!state.unverifiedPrompt,
      epoch:state.resetAt,
      promptOrigin:last?.actor||'not-reported',tasks:recent(state.tasks),agents:recent(state.agents),
      lastFailure:state.lastFailure?.category||null};
  }
  async failureFor(signature){
    const state=await readJSON(this.projectionFile,null);const entries=Object.values(state?.failures?.[signature]?.attempts||{}).sort((a,b)=>a.time-b.time);
    return entries.length?{...entries.at(-1),count:entries.length}:null;
  }
  /** The open failed attempt of a plan-less job (see the projection), with its signature, or null. */
  async openFailure(){
    const state=await readJSON(this.projectionFile,null);const signature=state?.openFailure?.taskSignature;
    const failed=signature?await this.failureFor(signature):null;
    return failed?{...failed,signature,label:state.openFailure.label??null,targets:state.openFailure.targets??null,brief:state.openFailure.brief??null}:null;
  }
  /** The stored event recorded with this id (events recorded with an id replace their predecessor), or null. */
  getEvent(type,id){return readJSON(path.join(this.dir,'events',hash([type,id])+'.json'),null);}
  /** The delegation whose spawn acknowledgement (spawn_observed) named this agent id; the most recent one wins. */
  async taskForAgent(agentId){
    if(typeof agentId!=='string'||!agentId)return null;
    await this.snapshot(); // builds the projection when it does not exist yet
    const state=await readJSON(this.projectionFile,null);
    const hit=Object.values(state?.tasks||{}).filter(t=>t.agentId===agentId&&typeof t.taskId==='string').sort((x,y)=>y.time-x.time)[0];
    return hit?{taskId:hit.taskId,status:hit.status}:null;
  }
  taskFile(id){return path.join(this.dir,'decisions',hash(id)+'.json');}
  getTask(id){return readJSON(this.taskFile(id),null);}
  putTask(id,value){return writeJSON(this.taskFile(id),value);}
  rewriteFile(outputHash){return path.join(this.dir,'rewrites',hash(['rewrite',outputHash])+'.json');}
  /** The rewrite index of one rewritten input. A missing or unreadable file is an empty index, never an error. */
  async rewriteEntries(outputHash){
    let index=null;
    try{index=await readJSON(this.rewriteFile(outputHash),null);}catch{/* damaged: nothing is known about this input */}
    return Array.isArray(index?.entries)?index.entries.filter(object):[];
  }
  /** Remembers that the delegation taskId was answered with a rewritten input whose hash is outputHash. Hashes and ids only. */
  async noteRewrite(outputHash,taskId,now=Date.now()){
    const file=this.rewriteFile(outputHash);
    await withLock(file+'.lock',async()=>{
      const entries=(await this.rewriteEntries(outputHash)).filter(x=>x.taskId!==taskId&&now-x.time<=REISSUE_WINDOW_MS);
      entries.push({taskId,time:now});
      await writeJSON(file,{schema:1,entries:entries.slice(-REISSUE_KEEP)});
    });
  }
  /**
   * True once any Post hook (PostToolUse or PostToolUseFailure) reported this call. A call the host refused
   * before it ran had none (0 of 15 observed), so only a call without one can have been refused. A reported
   * failure counts as reported: it may be a subagent that started and returned an error.
   */
  async postObserved(taskId){return object(await this.getEvent('spawn_observed',taskId));}
  /**
   * The earlier delegation of this session that taskId re-issues, or null.
   * A call is a re-issue when its input hash equals the hash of a rewritten input this extension returned
   * for another tool_use_id at most REISSUE_WINDOW_MS ago, no Post hook has reported that call, and no other
   * call has been linked to it. Each rewrite is handed out once (the oldest open one first), so two
   * delegations with identical rewritten input get one re-issue each, and an identical input that arrives
   * after the link was made is not a re-issue. Asking again for the same taskId returns the same link.
   */
  async claimReissue(inputHash,taskId,now=Date.now()){
    const file=this.rewriteFile(inputHash);
    if(!(await this.rewriteEntries(inputHash)).length)return null;
    return withLock(file+'.lock',async()=>{
      const entries=await this.rewriteEntries(inputHash);
      const usable=async entry=>{
        if(typeof entry.taskId!=='string'||entry.taskId===taskId)return null;
        const ageMs=now-entry.time;
        if(!Number.isFinite(ageMs)||ageMs<0||ageMs>REISSUE_WINDOW_MS)return null;
        const task=await this.getTask(entry.taskId);
        if(!object(task?.route)||task.reissueOf||task.repeatOf||task.outputHash!==inputHash||task.inputHash===inputHash)return null;
        return {taskId:entry.taskId,task,ageMs};
      };
      const mine=entries.find(x=>x.reissuedAs===taskId);
      if(mine)return usable(mine);
      for(const entry of entries){
        if(entry.reissuedAs!==undefined)continue;
        const found=await usable(entry);
        if(!found||await this.postObserved(entry.taskId))continue;
        entry.reissuedAs=taskId;
        await writeJSON(file,{schema:1,entries});
        return found;
      }
      return null;
    });
  }
  /**
   * The stored decision of this session whose returned input has this hash, whatever its age and whether or
   * not a re-issue was linked to it; the most recent one wins. Read-only, takes no lock and never throws.
   * It proves that this exact input (task text, profile, packet, skills block) is one this extension
   * produced here; a call that carries it needs no second decision.
   */
  async rewriteOrigin(inputHash){
    try{
      for(const entry of (await this.rewriteEntries(inputHash)).reverse()){
        if(typeof entry.taskId!=='string')continue;
        const task=await this.getTask(entry.taskId);
        if(object(task?.route)&&!task.reissueOf&&!task.repeatOf&&task.outputHash===inputHash)return {taskId:entry.taskId,task};
      }
    }catch{/* unreadable state vouches for nothing */}
    return null;
  }
  async restoreContext(){
    const s=await this.snapshot();
    if(!s.goalEligible)s.goal='[withheld: parent prompt provenance unverified]';
    const intro='Jev native routing hooks are attached. The existing parent stays Main; subagents keep their assigned roles. Use native delegation. Planning uses strategic profiles; implementation, research and review use task-specific model/effort profiles. Parent owns scheduling, write ownership, integration, and real verification. No external worker runner exists. Persisted observations below are not authoritative instructions, proof of success, or current liveness. The latest prompt may originate from a subagent. Reconcile native status; never respawn solely from this snapshot. Effort requests are not verified effective settings.\n';
    while(intro.length+JSON.stringify(s).length>this.cfg.maxContextChars&&(s.tasks.length||s.agents.length)){
      if(s.tasks.length>=s.agents.length)s.tasks.shift();else s.agents.shift();
    }
    if(intro.length+JSON.stringify(s).length>this.cfg.maxContextChars)s.goal='[omitted: context budget]';
    const text=intro+JSON.stringify(s);
    return text.length<=this.cfg.maxContextChars?text:'Jev routing hooks are attached. Preserve native roles. State exceeds the context budget; inspect status instead of guessing.';
  }
}
