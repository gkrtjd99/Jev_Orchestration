import path from 'node:path';
import {applicationGuard,codexModelCeiling,isSolAstraRequest,secretLike} from './safety.mjs';
import { performance } from 'node:perf_hooks';
import { eventInput, isDelegation, delegation, isRead, contextOutput, denyOutput, rewrite } from './adapters.mjs';
import { projectFor } from './config.mjs';
import { trustedCodexProject } from './codex-projects.mjs';
import { codexAstraEscalationEvidence } from './codex-escalation.mjs';
import { SessionStore, WORKFLOW_ROUTE_PREFIX, BRIEF_CHARS } from './state.mjs';
import { inventory, revisionFingerprint, readDocumentMetadata } from './documents.mjs';
import { routeQuestions, failureQuestions, readQuestions, QUESTION_VERSION } from './questions.mjs';
import { routeContext, policyFingerprint, splitRoutingTail } from './policy.mjs';
import { routeTask, classificationBrief } from './router.mjs';
import { assertInstalledProfile, assertNotShadowed } from './profiles.mjs';
import { profileCatalog, isModelId } from './catalog.mjs';
import { createKernel } from './kernel/kernel.mjs';
import { adaptiveSettings, observedClass, recordObserved } from './observed.mjs';
import { DecisionLog, decisionLogDir } from './kernel/log.mjs';
import { loadSkillCatalog, selectSkills, skillContext, localSkillResolver, SKILLS_POINT } from './kernel/skills.mjs';
import { SUPERVISOR_POINT, supervisorQuestions, supervisorAdvice, supervisorSentence, reportText,
  goalQuestions, goalVerdict, goalSentence, goalFailureCategory, RETRY_FILED_SENTENCE, closeQuestion, CLOSE_MIN, KEPT_OPEN_SENTENCE } from './kernel/supervisor.mjs';
import { HandbackLedger, handbackId, handbackPromptAgent, handbackPromptWellFormed, handbackPromptMatch, handbackPromptRecords, handbackReportBinding, validAgentId,
  HANDBACK_WAIT_MS, HANDBACK_HOOK_BUDGET_MS, HANDBACK_GRACE_MS, HANDBACK_POLL_MS, HANDBACK_STALE_MS, HANDBACK_PROMPT_WINDOW_MS,
  HANDBACK_DELIVERY_MAX_AGE_MS, HANDBACK_MAX_JUDGED_PER_TASK } from './kernel/handback.mjs';
import { parseTaskNotification } from './kernel/notification.mjs';
import { planContext, stepMarker, stepSignature, taskTextSignature, stepGoalsText, validStepId } from './plan-context.mjs';
import { handleControllerHook,controllerManagedTool } from './controller-hooks.mjs';
import { hash, object, redact, sleep, taskTargets, withLock } from './util.mjs';
import { scanWorkflowScript, workflowSource, routeDenial, routeNotice, DENY_CLASSES as WORKFLOW_DENY_CLASSES } from './workflow-scan.mjs';

// Told to Main when a delegation is routed as another attempt at the open failed job (router.mjs `continued`). The
// judge cannot always tell that job from the same fix on another area named only in words (continuation-eval,
// 2026-11-30), so Main sees the decision and can recognise a wrong one. `label` is Main's own description of the
// failed delegation (redacted, at most 160 characters).
export function continuedNotice(label,route){
  return `Jev treated this delegation as another attempt at the unfinished job ${JSON.stringify(String(label))} (${route.recoveryAction}, effort=${route.effort??'not requested'}). If it is a different job, that judgment was wrong: its only effects are the higher effort and that a report judged complete also closes the failure of that job.`;
}
function withNotice(output,notice){
  const h=output?.hookSpecificOutput;if(!notice||!h)return output;
  return {...output,hookSpecificOutput:{...h,additionalContext:h.additionalContext?h.additionalContext+'\n\n'+notice:notice}};
}

function errorCode(error){return /^[A-Z0-9_]+$/.test(error.code||error.message||'')?(error.code||error.message):'JEV_UNAVAILABLE';}
function warning(event,code){
  if(['PreToolUse','SessionStart','UserPromptSubmit','PostToolUse','PostToolUseFailure','SubagentStart'].includes(event))
    return contextOutput(event,`Jev hooks: ${code}. No worker was started by this extension. The native runtime retains control.`);
  return {};
}
// Covers the default kernel.skills.maxJudged; when more skills were judged, retrieval.judged still gives the total.
const SKILL_EVENT_TRACE=64;
/** Skill selection for one delegation. Never rejects and never outlives the route deadline. */
async function routeSkills(kernel,cfg,project,task,scope){
  const settings=kernel.kernel.skills;
  let timer;
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve({status:'unavailable',code:'SKILLS_DEADLINE'}),cfg.optimization.routeDeadlineMs);});
  const work=(async()=>{
    const catalog=await loadSkillCatalog({project,dirs:settings.dirs});
    return selectSkills({task,catalog,judge:kernel.forPoint(SKILLS_POINT),scope,config:settings,
      limits:{timeoutMs:kernel.budget(SKILLS_POINT,cfg.optimization.routeDeadlineMs)}});
  })().catch(error=>({status:'unavailable',code:errorCode(error)}));
  try{return await Promise.race([work,deadline]);}finally{clearTimeout(timer);}
}
// Names, stages and probabilities only: skill descriptions and the task text stay out of session state.
function skillsEvent(taskId,mode,result,injected){
  const slim=list=>(Array.isArray(list)?list:[]).map(s=>({name:s.name,probability:s.probability}));
  // partial: some of a wide decision's requests failed and the rest answered (failedCode says how).
  return {taskId,mode,status:result.status,code:result.code||null,...(result.partial===true?{partial:true,failedCode:result.failedCode||null}:{}),need:result.need??null,candidates:result.candidates??0,
    decisionId:result.decisionId??null,decisionIds:Array.isArray(result.decisionIds)?result.decisionIds:[],
    // Per logged decision, the ordered skill names its skill_<i> questions were about (names are validated identifiers).
    asked:(Array.isArray(result.asked)?result.asked:[]).filter(a=>typeof a?.decisionId==='string'&&Array.isArray(a.names)).map(a=>({decisionId:a.decisionId,names:a.names.filter(n=>typeof n==='string')})),retrieval:result.retrieval??null,cached:result.cached===true,catalog:result.catalogFingerprint??null,injected,
    load:slim(result.load),suggest:slim(result.suggest),
    trace:(result.trace||[]).filter(t=>t.stage!=='retrieval').slice(0,SKILL_EVENT_TRACE).map(t=>({name:t.name,stage:t.stage,probability:t.probability}))};
}
function failedResponse(e){return e.event==='PostToolUseFailure'||e.tool_response?.is_error===true||e.tool_response?.success===false;}
export async function handleHook(raw,runtime,{config:cfg,apiKey='',client=null,runtimeEnv=process.env}={}){
  const began=performance.now();const e=eventInput(raw,runtime);
  if(!cfg.enabledRuntimes.includes(runtime))return {};
  const codexHome=runtimeEnv.CODEX_HOME;
  let modelCeiling;
  if(runtime==='codex'&&cfg.safety.codexMainModelCeiling&&e.event==='PreToolUse'&&isDelegation(e)){
    modelCeiling=codexModelCeiling(e,cfg.registry);
    if(modelCeiling.denial){
      if(!cfg.safety.codexSolAstraEscalation||!isSolAstraRequest(e,cfg.registry))return denyOutput(modelCeiling.denial);
      const evidence=await codexAstraEscalationEvidence(e,{codexHome});
      if(!evidence)return denyOutput('Jev: Sol may delegate to Astra after five minutes and a recorded work failure in this same turn.');
      try{
        // Recorded with the project's own session events; a folder outside the allowlist gets no state.
        const auditProject=cfg.mode==='off'?null:await projectFor(cfg,e.cwd);
        if(!auditProject)throw new Error('NO_AUDIT_PROJECT');
        const store=new SessionStore(cfg,auditProject,runtime,e.session_id);
        await store.record('codex_astra_escalation',{taskId:e.tool_use_id??null,turnId:e.turn_id,
          elapsedMs:evidence.elapsedMs,failedAttempts:evidence.failedAttempts},e.tool_use_id);
      }catch{/* The native decision does not depend on local audit writes. */}
      return contextOutput(e.event,'Jev: the current Sol turn met the delay and failed-attempt requirements for an explicit Astra delegation.');
    }
    cfg={...cfg,registry:modelCeiling.registry};
  }
  if(cfg.mode==='off')return {};
  const project=await projectFor(cfg,e.cwd)??(runtime==='codex'&&cfg.safety.codexTrustedProjects&&cfg.safety.allowEgress
    ?await trustedCodexProject(e.cwd,{codexHome,pythonPath:cfg.safety.codexTrustPython??undefined}):null);
  if(!project)return {};
  const store=new SessionStore(cfg,project,runtime,e.session_id);
  const visible=['active','advisory'].includes(cfg.mode);const active=cfg.mode==='active';
  // One kernel per hook call, built on first use so events that never judge pay nothing.
  let built=null;
  const kernel=()=>built??=createKernel(cfg,{apiKey,client,runtimeEnv,log:new DecisionLog(decisionLogDir(cfg)),
    localResolvers:{[SKILLS_POINT]:localSkillResolver()}});
  const scope=hash({project,session:e.session_id,runtime});
  // The plan step a routed delegation named, read again from the plan when its report arrives. Null when the
  // route named no step, plan sharing is off, the goal is no longer eligible, or the plan no longer has the step.
  const stepOf=async route=>{
    try{
      if(!validStepId(route?.step)||!cfg.safety.sharePlanContext)return null;
      const snap=await store.snapshot();
      if(!snap.goalEligible)return null;
      return (await planContext(project,snap.goalHash,apiKey))?.steps?.[route.step]??null;
    }catch{return null;}
  };
  // The unfinished job a continued delegation was routed as another attempt at, while its failure is still open:
  // what the judge is told about it (Main's description and the start of its brief). Null otherwise.
  const continuedJob=async(prior,step)=>{
    if(step||prior.route.continued!==true||!prior.route.taskSignature)return null;
    try{
      const open=await store.openFailure();
      if(!open||open.signature!==prior.route.taskSignature||!open.label)return null;
      return {description:open.label,...(open.brief?{brief:open.brief}:{})};
    }catch{return null;}
  };
  // One judge request for a report: the outcome questions, plus one question per completion goal of the step, plus,
  // for a continued delegation, whether the report shows the unfinished job's goal met (`closes`, a number or null).
  const judgeReport=async(text,prior)=>{
    const step=await stepOf(prior.route);
    const unfinished=await continuedJob(prior,step);
    const report=redact(text,kernel().kernel.supervisor.maxReportChars);
    const decision=await kernel().decide(SUPERVISOR_POINT,{state:step?{report,goals:step.doneWhen}:unfinished?{report,unfinished}:{report},
      questions:step?{...supervisorQuestions(),...goalQuestions(step.doneWhen)}:unfinished?{...supervisorQuestions(),...closeQuestion()}:supervisorQuestions(),scope,
      limits:{timeoutMs:kernel().budget(SUPERVISOR_POINT)},subject:prior.route.taskSignature||null});
    const a=supervisorAdvice(decision.response.answers,kernel().kernel.supervisor);
    const goals=step?{step:step.id,goalVerdict:goalVerdict(decision.response.answers,step.doneWhen.length).verdict}:{};
    const c=decision.response.answers?.closes_unfinished?.noul;
    return {decision,a,goals,closes:unfinished&&typeof c==='number'&&Number.isFinite(c)?c:null};
  };
  // A report that clearly does not show a completion goal is a failed attempt of that step. It is filed like a
  // host-reported failure, under the step, so the next delegation of the step is routed as a retry. Only an
  // applied (non-shadow) judgment counts. Nothing is retried or respawned here.
  // A delegation without a plan step (a job handed straight to one worker) has no goals to check. There the
  // judge is asked whether the work is finished (supervisor.mjs reportVerdict): a report that clearly is not,
  // and that names no blocker and no need to reframe the task, counts as a failed attempt and is filed under
  // the task text, so the same task delegated again is routed as a retry. Returns {filed:true}, {keptOpen:true} or {}.
  // What this delegation showed about its profile, for the self-adjusting start (observed.mjs): once per task.
  const observe=async(taskId,prior,passed)=>{
    if(adaptiveSettings(cfg).mode==='off'||!taskId||typeof prior?.route?.profileFingerprint!=='string')return;
    try{
      if(await store.getEvent('observation',taskId))return;
      const kind=observedClass(prior.route);
      await store.record('observation',{taskId,profileId:prior.route.profile||null,kind,passed},taskId);
      await recordObserved(cfg,{fingerprint:prior.route.profileFingerprint,kind,passed,profileId:prior.route.profile||null});
    }catch{/* bookkeeping only */}
  };
  const fileGoalFailure=async(taskId,prior,decision,a,goals,closes=null)=>{
    if(decision.apply!==true||!prior.route.taskSignature)return {};
    const byGoals=goals.step!==undefined;
    // A report judged finished closes the open failed attempt of its task (state.mjs): later delegations are
    // no longer asked whether they continue it. A continued delegation whose report clearly does not show the
    // unfinished job's own goal leaves it open ({keptOpen:true}); the delegation itself still counts as passed.
    if(!byGoals&&a.verdict==='passed'){
      await observe(taskId,prior,true);
      if(closes!==null&&closes<CLOSE_MIN)return {keptOpen:true};
      try{await store.record('failure_resolved',{taskSignature:prior.route.taskSignature,taskId});}catch{/* bookkeeping only */}
      return {};
    }
    if(byGoals&&goals.goalVerdict==='met')await observe(taskId,prior,true);
    if(byGoals?goals.goalVerdict!=='failed':a.verdict!=='failed')return {};
    try{
      const category=byGoals?goalFailureCategory(a.outcome):'implementation';
      // A replan or a missing-context report says nothing about the model that ran the step.
      if(category==='implementation')await observe(taskId,prior,false);
      await store.record('failure',{category,taskId,taskSignature:prior.route.taskSignature,...(prior.label?{label:prior.label}:{}),...(prior.targets?{targets:prior.targets}:{}),...(prior.brief?{brief:prior.brief}:{}),
        profileId:prior.route.profile||null,...(byGoals?{source:'report_goals',step:goals.step}:{source:'report_outcome'})},taskId);
      return byGoals?{}:{filed:true};
    }catch{return {};/* advisory bookkeeping only */}
  };
  // Advisory report check for a delegation this extension routed. Returns hook output or null; never retries, respawns or blocks.
  const supervise=async response=>{
    const mode=kernel().point(SUPERVISOR_POINT).mode;
    if(mode==='off')return null;
    // A background launch acknowledgement is not a worker report.
    if(response.isAsync===true||response.status==='async_launched'||e.input?.run_in_background===true)return null;
    const prior=e.tool_use_id?await store.getTask(e.tool_use_id):null;
    if(!prior?.route)return null; // custom, nested and otherwise preserved delegations were never sent to a judge
    const text=reportText(e.tool_response).trim();
    if(!text)return null;
    const note=async data=>{try{await store.record('supervisor',{taskId:e.tool_use_id,mode,...data},e.tool_use_id);}catch{/* advisory bookkeeping only */}};
    if(secretLike(text,apiKey)||secretLike(text,runtimeEnv?.OPENAI_API_KEY||'')){await note({status:'skipped',reason:'secret_guard'});return null;}
    try{
      const {decision,a,goals,closes}=await judgeReport(text,prior);
      const filed=await fileGoalFailure(e.tool_use_id,prior,decision,a,goals,closes);
      await note({status:'judged',outcome:a.outcome,confidence:a.confidence,evidence:a.evidence,advisory:a.advisory,finished:a.finished,decisionId:decision.decisionId,...goals,...filed,...(closes!==null?{closes}:{})});
      // The goal sentence is shown whenever a step was checked; the outcome sentence only when the judge is confident.
      const shown=[a.advisory?a.text:null,filed.filed?RETRY_FILED_SENTENCE:null,filed.keptOpen?KEPT_OPEN_SENTENCE:null,goals.step?goalSentence(goals.step,goals.goalVerdict):null].filter(Boolean).join(' ');
      return decision.apply&&visible&&shown?contextOutput(e.event,shown):null;
    }catch(error){
      await note({status:'unavailable',code:errorCode(error)});
      return null;
    }
  };
  // The same check for a report that arrives as a SubagentHandback PostToolUse (runtimes that launch every
  // Agent call asynchronously). This event fires in the finishing subagent's context, so nothing is returned
  // from it: the advice is parked in the session's private hand-back record and delivered to Main by
  // promptHandback/deliverAdvice below. Never throws, never denies; every outcome is recorded.
  const superviseHandback=async()=>{
    let mode='off',id=null,agentId=null,taskId=null,ledger=null,base=null;
    const note=async data=>{try{await store.record('supervisor',{taskId,mode,...data,source:'handback',agentId},'handback:'+id);}catch{/* advisory bookkeeping only */}};
    try{
      mode=kernel().point(SUPERVISOR_POINT).mode;
      if(mode==='off')return;
      const message=typeof e.input?.message==='string'?e.input.message:'';
      agentId=validAgentId(e.agent_id)?e.agent_id:null;
      id=handbackId(e.tool_use_id,agentId,message);
      if(!agentId){await note({status:'skipped',reason:'missing_agent_id'});return;}
      if(failedResponse(e)){await note({status:'skipped',reason:'handback_failed'});return;}
      ledger=new HandbackLedger(store.dir);
      // One judgment per hand-back: a replayed event finds the marker and changes nothing. The one exception is
      // a hand-back whose hook process died after the marker and before a terminal record (no record, or still
      // in_flight, longer than the hook watchdog allows): the first replay after that takes it over, once.
      if(!await ledger.claim(id,'claim')){
        // "Finished" is read from the file in any record format: a hand-back judged under an earlier format is final too.
        if(await ledger.settled(agentId,id))return;
        const left=await ledger.get(agentId,id);
        if(left&&left.status!=='in_flight')return;
        const since=left?left.seenAt:Number(await ledger.claimed(id,'claim'));
        if(!Number.isFinite(since)||Date.now()-since<HANDBACK_STALE_MS||!await ledger.claim(id,'retry'))return;
      }
      // The in-flight record is written before any lookup or judge call: the hand-back prompt hook starts
      // about 70 ms after this one and waits only while it can see this record. reportHash and the line
      // hashes bind the record to the one prompt that carries this report (hashes only, no text).
      base={schema:2,agentId,handbackId:id,...handbackReportBinding(message,agentId,id),seenAt:Date.now()};
      await ledger.write(agentId,{...base,status:'in_flight'});
      await ledger.prune(agentId);
      const skip=async reason=>{await ledger.write(agentId,{...base,status:'skipped',reason});await note({status:'skipped',reason});};
      if(!cfg.safety.allowEgress){await skip('egress_not_approved');return;}
      const task=await store.taskForAgent(agentId);
      if(!task){await skip('unknown_agent');return;}
      // custom, nested, resumed and otherwise preserved delegations have no stored route and were never sent to a judge
      const prior=await store.getTask(task.taskId);
      if(!prior?.route){await skip('unrouted_delegation');return;}
      taskId=task.taskId;
      if(task.status==='spawn_failed'){await skip('spawn_failed');return;}
      // A runtime that also returned this report inline was already judged on the Agent PostToolUse.
      if((await store.getEvent('supervisor',taskId))?.status==='judged'){await skip('judged_inline');return;}
      const text=message.trim();
      if(!text){await skip('empty_report');return;}
      if(secretLike(text,apiKey)||secretLike(text,runtimeEnv?.OPENAI_API_KEY||'')){await skip('secret_guard');return;}
      // A continued agent can hand back many times; the judge requests they spend come out of the session
      // budget routing depends on, so one routed delegation gets a fixed number of judged hand-backs.
      if(!await ledger.slot(taskId,HANDBACK_MAX_JUDGED_PER_TASK)){await skip('handback_limit');return;}
      const {decision,a,goals,closes}=await judgeReport(text,prior);
      // The session event is written first: delivery requires it next to the record, so a prompt hook that
      // sees the judged record must also be able to see the event.
      const filed=await fileGoalFailure(taskId,prior,decision,a,goals,closes);
      await note({status:'judged',outcome:a.outcome,confidence:a.confidence,evidence:a.evidence,advisory:a.advisory,finished:a.finished,decisionId:decision.decisionId,...goals,...filed,...(closes!==null?{closes}:{})});
      // No advice text is stored; deliverAdvice rebuilds the sentence from these fields.
      await ledger.write(agentId,{...base,status:'judged',taskId,mode,apply:decision.apply===true,outcome:a.outcome,confidence:a.confidence,
        evidence:a.evidence,advisory:a.advisory,finished:a.finished,decisionId:decision.decisionId,...goals,...filed,time:Date.now()});
    }catch(error){
      const code=errorCode(error);
      // Ends the wait of a hand-back prompt hook that is polling the in-flight marker.
      if(ledger&&base){try{await ledger.write(agentId,{...base,status:'unavailable',code});}catch{/* the waiter stops at its own cap */}}
      await note({status:'unavailable',code});
    }
  };
  // A Main prompt that is the harness's hand-back block for agent X, while supervisor.outcome is active.
  // Returns the hand-back record this prompt belongs to, or null; null means "handle this prompt exactly as before".
  // The agent id is taken from the header; the body is only hashed, line by line, and compared with the hashes
  // of the report the runtime's SubagentHandback event carried (handbackPromptMatch: the report's lines in
  // order, optionally behind one indented '[harness:' notice). A record belongs to this prompt when it is the same agent,
  // the same report, the same session epoch (not from before a /clear) and it has not vouched for a
  // different prompt. Another hand-back of the same agent (an earlier one, or one already used) is not this
  // prompt's record: the hook then waits the same short grace as when there is no record at all, because the
  // SubagentHandback hook process for this prompt may not have written its record yet. Never throws.
  const promptHandback=async()=>{
    try{
      const agentId=handbackPromptAgent(e.prompt);
      if(!agentId||kernel().point(SUPERVISOR_POINT).mode!=='active')return null;
      if(!handbackPromptWellFormed(e.prompt))return null; // not exactly one agent-message element: no record can belong to it
      const matched=new Map(); // a record's binding never changes, so each hand-back is compared with this prompt once
      const carries=record=>{
        if(!matched.has(record.handbackId))matched.set(record.handbackId,handbackPromptMatch(e.prompt,record));
        return matched.get(record.handbackId);
      };
      const promptHash=hash(e.prompt);
      const ledger=new HandbackLedger(store.dir);
      const limit=began+HANDBACK_HOOK_BUDGET_MS;
      const epoch=(await store.snapshot()).epoch||0;
      const find=async()=>{
        const all=[];
        for(const record of await ledger.records(agentId)){
          const match=record.seenAt<epoch?null:carries(record);
          if(!match)continue;
          const vouched=await ledger.claimed(record.handbackId,'prompt');
          all.push({record,match,vouched,fresh:vouched===null&&await ledger.claimed(record.handbackId,'delivered')===null});
        }
        // One prompt can match two different reports of this agent through the notice / '<\' tolerances
        // ('A' and '[harness: x]\nA'). The choice is made over EVERY record the prompt matches, used or not:
        // an exact match wins, and tolerated matches of different forms bind nothing.
        const mine=handbackPromptRecords(all).filter(x=>x.vouched===null||x.vouched===promptHash);
        // What is left holds the same report: the oldest hand-back that is still unused goes first.
        return (mine.filter(x=>x.fresh).at(-1)??mine[0])?.record??null;
      };
      let record=await find();
      const grace=Math.min(limit,performance.now()+HANDBACK_GRACE_MS);
      while(!record&&performance.now()<grace){await sleep(HANDBACK_POLL_MS);record=await find();}
      return record?{agentId,ledger,record,limit,promptHash}:null;
    }catch{return null;}
  };
  // True once per trusted SubagentHandback event: same session, same agent id, same report, processed by the
  // hand-back hook (its claim marker exists), seen at most HANDBACK_PROMPT_WINDOW_MS ago.
  // A replay of the very prompt that was corroborated (same hash) stays corroborated; any other prompt does not.
  const corroborated=async h=>{
    try{
      const id=h.record.handbackId;
      if(await h.ledger.claimed(id,'claim')===null)return false;
      if(await h.ledger.claimed(id,'prompt')===h.promptHash)return true;
      const age=Date.now()-h.record.seenAt;
      if(age<0||age>HANDBACK_PROMPT_WINDOW_MS)return false;
      // Losing the race for the marker to a concurrent delivery of the same prompt is still that prompt.
      return await h.ledger.claim(id,'prompt',h.promptHash)||await h.ledger.claimed(id,'prompt')===h.promptHash;
    }catch{return false;}
  };
  // The parked advice of this prompt's own hand-back, at most once. Waits a bounded time for a judgment that
  // is still running; an expired wait, a quiet judgment (shadow at judgment time, low confidence), a record
  // that is too old, or any error is null. The sentence is rebuilt from the record's validated option name
  // and numbers (stored text is never returned), and only when the session's own 'supervisor' event for this
  // hand-back says the same and the hand-back's claim marker exists: a lone ledger file delivers nothing.
  const deliverAdvice=async h=>{
    try{
      if(!visible)return null;
      const id=h.record.handbackId;
      let record=h.record;
      const until=Math.min(h.limit,performance.now()+HANDBACK_WAIT_MS);
      while(record?.status==='in_flight'&&Date.now()-record.seenAt<HANDBACK_STALE_MS&&performance.now()<until){
        await sleep(HANDBACK_POLL_MS);record=await h.ledger.get(h.agentId,id);
      }
      if(!record||record.status!=='judged'||record.apply!==true||record.reportHash!==h.record.reportHash)return null;
      // A checked step is delivered even when the outcome judgment is too unsure to show.
      const checked=record.step!==undefined||record.goalVerdict!==undefined;
      const goalText=checked?goalSentence(record.step,record.goalVerdict):null;
      if(checked&&!goalText)return null;
      if(record.advisory!==true&&record.filed!==true&&record.keptOpen!==true&&!goalText)return null;
      const age=Date.now()-record.seenAt;
      if(age<0||age>HANDBACK_DELIVERY_MAX_AGE_MS)return null;
      const text=supervisorSentence(record.outcome,record.confidence,record.evidence);
      if(!text||typeof record.decisionId!=='string'||!record.decisionId)return null;
      if(await h.ledger.claimed(id,'claim')===null)return null;
      const vouched=await h.ledger.claimed(id,'prompt');
      if(vouched!==null&&vouched!==h.promptHash)return null;
      const logged=await store.getEvent('supervisor','handback:'+id);
      if(!object(logged)||logged.status!=='judged'||logged.source!=='handback'||logged.agentId!==h.agentId||logged.decisionId!==record.decisionId
        ||logged.outcome!==record.outcome||logged.confidence!==record.confidence||logged.evidence!==record.evidence||logged.advisory!==record.advisory||(logged.finished??null)!==(record.finished??null)
        ||(logged.step??null)!==(record.step??null)||(logged.goalVerdict??null)!==(record.goalVerdict??null)||(logged.filed===true)!==(record.filed===true)||(logged.keptOpen===true)!==(record.keptOpen===true))return null;
      if(!await h.ledger.claim(id,'delivered'))return null;
      try{await store.record('supervisor_delivered',{taskId:record.taskId??null,agentId:h.agentId,decisionId:record.decisionId,event:e.event},'handback:'+id);}catch{/* advisory bookkeeping only */}
      return [record.advisory===true?text:null,record.filed===true?RETRY_FILED_SENTENCE:null,record.keptOpen===true?KEPT_OPEN_SENTENCE:null,goalText].filter(Boolean).join(' ');
    }catch{return null;}
  };
  // A Main prompt that is the host's task-notification for a background worker. It belongs to this session's
  // own delegation when the launch acknowledgement named this agent for this Agent call and the SubagentStop
  // event of that agent carried a report with the same hash; the stop hook runs just before this prompt, so a
  // short grace covers a record that is still being written. Returns the parsed notification, or null (the
  // prompt is then handled exactly as any other later prompt). Never throws.
  const promptNotification=async()=>{
    try{
      const n=parseTaskNotification(e.prompt);
      if(!n)return null;
      const until=performance.now()+HANDBACK_GRACE_MS;
      for(;;){
        const task=await store.taskForAgent(n.agentId);
        const stop=await store.getEvent('agent_stopped',n.agentId);
        if(task?.taskId===n.toolUseId&&object(stop)&&stop.agentId===n.agentId&&stop.reportHash===n.reportHash)return n;
        if(performance.now()>=until)return null;
        await sleep(HANDBACK_POLL_MS);
      }
    }catch{return null;}
  };
  // The report check for a corroborated task-notification, once per report. Returns the text for Main or null.
  // A replay of the same notification rebuilds the same text from the recorded numbers; nothing is judged twice.
  const superviseNotification=async n=>{
    const taskId=n.toolUseId;let mode='off';
    const note=async data=>{try{await store.record('supervisor',{taskId,mode,...data,source:'task_notification',agentId:n.agentId,reportHash:n.reportHash},taskId);}catch{/* advisory bookkeeping only */}};
    const shown=(r)=>[r.advisory===true?supervisorSentence(r.outcome,r.confidence,r.evidence):null,
      r.filed===true?RETRY_FILED_SENTENCE:null,
      r.keptOpen===true?KEPT_OPEN_SENTENCE:null,
      r.step!==undefined?goalSentence(r.step,r.goalVerdict):null].filter(Boolean).join(' ');
    try{
      mode=kernel().point(SUPERVISOR_POINT).mode;
      if(mode==='off'||n.status!=='completed'||!cfg.safety.allowEgress)return null;
      const prior=await store.getTask(taskId);
      if(!prior?.route)return null; // custom, nested and otherwise preserved delegations were never sent to a judge
      const logged=await store.getEvent('supervisor',taskId);
      if(object(logged)&&logged.reportHash===n.reportHash){
        if(logged.status!=='judged'||logged.apply!==true||!visible)return null;
        return shown(logged)||null;
      }
      const text=n.report.trim();
      if(!text)return null;
      if(secretLike(text,apiKey)||secretLike(text,runtimeEnv?.OPENAI_API_KEY||'')){await note({status:'skipped',reason:'secret_guard'});return null;}
      // A resumed agent notifies again with a new report; one routed delegation gets a fixed number of judged reports.
      if(!await new HandbackLedger(store.dir).slot(taskId,HANDBACK_MAX_JUDGED_PER_TASK)){await note({status:'skipped',reason:'handback_limit'});return null;}
      const {decision,a,goals,closes}=await judgeReport(text,prior);
      const filed=await fileGoalFailure(taskId,prior,decision,a,goals,closes);
      const record={status:'judged',outcome:a.outcome,confidence:a.confidence,evidence:a.evidence,advisory:a.advisory,finished:a.finished,decisionId:decision.decisionId,apply:decision.apply===true,...goals,...filed,...(closes!==null?{closes}:{})};
      await note(record);
      return decision.apply===true&&visible?shown(record)||null:null;
    }catch(error){
      await note({status:'unavailable',code:errorCode(error)});
      return null;
    }
  };
  try{
    if(cfg.mode==='controller')return runtime==='claude'?await handleControllerHook(e,cfg,store,{project,apiKey,client,runtimeEnv}):{};
    if(e.event==='SessionStart'){
      if(e.source==='clear')await store.record('session_reset');
      await store.record('session_started',{source:e.source||'unknown',runtime});
      if(!visible)return {};
      const restored=await store.restoreContext();
      const escalation='A Sol Main may explicitly request Astra only after five minutes and a recorded work failure in the same turn.';
      const showEscalation=runtime==='codex'&&cfg.safety.codexMainModelCeiling&&cfg.safety.codexSolAstraEscalation
        &&restored.length+escalation.length+1<=cfg.maxContextChars;
      return contextOutput('SessionStart',showEscalation?restored+'\n'+escalation:restored);
    }
    if(e.event==='UserPromptSubmit'){
      if(e.agent_id||e.agent_type)return {}; // Child prompts must not replace the parent goal.
      // Native child prompts may omit agent_id and share the parent's session_id.
      const submitted=async()=>{
        const before=await store.snapshot();
        if(before.goalHash){
          if(before.goalHash!==hash(e.prompt||''))await store.record('unverified_prompt',{promptHash:hash(e.prompt||'')});
          return visible?contextOutput(e.event,'Jev cannot prove whether a later prompt in this session came from Main or a worker. The original parent goal is preserved, but plan and stored goal text will not be sent to Jev for subsequent routes. Start a new native session to establish a new goal.'):{};
        }
        if(before.tasks.length||before.agents.length){await store.record('unverified_prompt',{promptHash:hash(e.prompt||'')});return {};}
        await store.record('user_prompt',{prompt:cfg.safety.retainPromptText?redact(e.prompt,700):'',goalHash:hash(e.prompt||''),actor:e.agent_id||'first-prompt-unreported'});
        const planHint=cfg.safety.sharePlanContext?` If safe and useful, Main may write a concise private .jev/routing-plan.json (schema=1, goalHash=${hash(e.prompt||'')}, summary, acceptance, delegations, and optionally steps: [{id, task, doneWhen: [1-3 checkable goals], parent?}] with at most one level of sub-steps) before delegating. Put a line "JEV-STEP: <id>" in the task of the delegation that carries out a step: its report is then checked against that step's goals, and a failed step is recognised when it is delegated again even if the task text changed. Do not include secrets. Jev reads it only for supported native Agent/Task or Codex spawn calls; Workflow's internal agents cannot be routed by these hooks.`:'';
        return visible?contextOutput(e.event,'Match the structure to the size of the job; use the shallowest that fits. (0) A small direct answer: answer it yourself. (1) A job one worker can finish: delegate it to one native Agent/Task call and take its report; no plan is needed. (2) A job with several parts: first delegate the planning to a native planning agent and take back a plan whose steps each state a completion goal that can be checked, then delegate each step. (3) Only when a step is still too large for one worker: split that step into sub-steps, once; never deeper. These hooks choose the model tier of each call from the task itself, so do not set a model or effort; they do not choose a tier for a delegation made by a worker, so Main does the splitting. Check each report against its goal; when a job or step fails, delegate it again and the hooks move it one step up (more effort on the same model, then the next model). Hooks evaluate supported calls. Active mode applies verified eligible profiles; advisory mode only advises and leaves the pending call unchanged. No Skill command is required. Parent Main owns sequencing, integration and real verification.'+planHint):{};
      };
      // null unless supervisor.outcome is active and this session holds the hand-back record of the report this prompt carries.
      // A background worker's report delivered as a task-notification: like a corroborated hand-back it is a
      // worker report, not a new instruction. It never becomes the goal and does not mark the session unverified.
      const notification=await promptNotification();
      if(notification){
        await store.record('task_notification_prompt',{promptHash:hash(e.prompt||''),agentId:notification.agentId,taskId:notification.toolUseId});
        const checked=await superviseNotification(notification);
        return checked?contextOutput(e.event,checked):{};
      }
      const handback=await promptHandback();
      let output;
      if(handback&&await corroborated(handback)){
        // A hand-back the runtime itself just reported for this agent is a worker report being delivered, not a
        // new instruction of unknown origin. It is recorded as such: it never becomes the goal, never changes
        // goal or goalHash, and does not mark the session's prompt provenance unverified.
        await store.record('handback_prompt',{promptHash:hash(e.prompt||''),agentId:handback.agentId});
        output={};
      }else output=await submitted();
      const advice=handback?await deliverAdvice(handback):null;
      if(!advice)return output;
      const shown=output.hookSpecificOutput?.additionalContext||'';
      return contextOutput(e.event,shown&&shown.length+2+advice.length<=cfg.maxContextChars?shown+'\n\n'+advice:advice);
    }
    if(e.event==='PreCompact'){
      await store.record('compaction_observed',{trigger:e.trigger||'unknown'});
      return {};
    }
    if(e.event==='SessionEnd'){
      await store.record('session_ended',{reason:redact(e.reason,100)});
      // Never kill, resume, or respawn native agents from a lifecycle hook.
      return {};
    }
    if(e.event==='SubagentStart'){
      if(typeof e.agent_id==='string')await store.record('agent_started',{agentId:e.agent_id,agentType:e.agent_type||'unknown',runtimeReportedModel:e.model||null,modelScope:'not_assumed_child'},e.agent_id);
      return visible?contextOutput(e.event,'You are a native subagent. Keep your assigned scope and existing tool restrictions. Follow the original task and routing packet. Return concrete evidence; the parent Main owns integration. Do not start an external CLI orchestrator.'):{};
    }
    if(e.event==='SubagentStop'){
      if(typeof e.agent_id==='string')await store.record('agent_stopped',{agentId:e.agent_id,agentType:e.agent_type||'unknown',reportHash:hash(e.last_assistant_message||''),verification:'not_inferred'},e.agent_id);
      // Stop != successful implementation. Handback may hold the actual report on recent Claude builds.
      return {};
    }
    if(e.tool_name==='Workflow'&&runtime==='claude'&&['PreToolUse','PostToolUse','PostToolUseFailure'].includes(e.event)){
      const blocked=active&&cfg.safety.workflowPolicy==='block'&&e.event==='PreToolUse';
      // Logging is best-effort here: a broken state directory must not turn an opted-in deny into approval.
      try{await store.record('workflow_boundary',{event:e.event,scriptHash:hash(e.input?.script||''),routed:false,blocked});}catch{}
      if(blocked)return denyOutput('Jev Workflow policy blocked this call: internal agent() workers have no individually routable native PreToolUse boundary. Main: delegate through native Agent/Task for Jev evaluation, then verify the resulting work independently. No worker was started by this extension. Native delegation may still be preserved unchanged when routing is ineligible; do not claim complete worker coverage.');
      // 'route': the assignment must already be written into the script (agentType per agent() call), because
      // nothing at or after this boundary can change the model of an agent the Workflow starts. Calls without
      // one are refused with the way to get them from Jev. Any failure here leaves the Workflow alone.
      if(active&&cfg.safety.workflowPolicy==='route'&&e.event==='PreToolUse'&&cfg.safety.allowEgress){
        const source=await workflowSource(e.input);
        const scan=source.text!==undefined?scanWorkflowScript(source.text,new Set(Object.keys(cfg.installedProfiles?.claude||{}))):null;
        const denied=!!scan?.ok&&scan.calls.some(c=>WORKFLOW_DENY_CLASSES.includes(c.class));
        try{await store.record('workflow_scan',{scanned:!!scan?.ok,code:source.saved?'SAVED_WORKFLOW':source.code||(scan&&!scan.ok?scan.code:null),
          calls:scan?.ok?scan.calls.length:null,counts:scan?.ok?scan.counts:null,nested:scan?.ok?scan.nested:null,denied});}catch{/* bookkeeping only */}
        if(denied)return denyOutput(routeDenial(scan,e.session_id,e.cwd,process.execPath));
        if(scan?.ok)return contextOutput(e.event,routeNotice(scan));
        return contextOutput(e.event,source.saved?'Jev cannot check a saved Workflow called by name: its agent() calls were not checked for a Jev assignment and run as the script sets them. The Workflow is unchanged.'
          :`Jev could not check this Workflow script (${source.code||scan?.code}): its agent() calls were not checked for a Jev assignment. The Workflow is unchanged.`);
      }
      return visible&&e.event==='PreToolUse'?contextOutput(e.event,'Jev cannot route agents started inside Workflow scripts: no per-agent native PreToolUse boundary is exposed. This pending Workflow is unchanged. If Jev routing must apply, use native Agent/Task calls instead; do not count these Workflow workers as Jev-routed.'):{};
    }
    if(e.event==='PreToolUse'&&isDelegation(e)){
      if(!cfg.safety.allowEgress){await store.record('routing_skipped',{reason:'egress_not_approved'});return visible?warning(e.event,'EGRESS_NOT_APPROVED'):{};}
      if(modelCeiling&&!cfg.registry.models.some(m=>m.runtime===runtime&&m.enabled))return visible?warning(e.event,'NO_MODEL_WITHIN_CODEX_CEILING'):{};
      if(cfg.optimization.requireConfirmedAvailability&&!cfg.registry.models.some(m=>m.runtime===runtime&&m.enabled&&m.availability==='confirmed'))return visible?warning(e.event,'CAPABILITIES_UNCONFIRMED'):{};
      if(runtime==='claude'&&(runtimeEnv.CLAUDE_CODE_SUBAGENT_MODEL_FORCE==='1'||runtimeEnv.CLAUDE_CODE_SUBAGENT_MODEL)){
        await store.record('forced_model_override_detected');return visible?warning(e.event,'NATIVE_FORCED_MODEL_OVERRIDE'):{};
      }
      const d=delegation(e);
      if(!d){await store.record('unsupported_input',{tool:e.tool_name});return visible?warning(e.event,'UNSUPPORTED_NATIVE_INPUT'):{};}
      if(e.input.resume){await store.record('native_resume_preserved');return {};}
      if(d.managed&&!Object.hasOwn(cfg.installedProfiles[runtime]||{},d.kind)){await store.record('unknown_managed_identity_preserved');return visible?warning(e.event,'UNREGISTERED_PROFILE_IDENTITY'):{};}
      // A project definition with the name of the profile Main named runs instead of the installed one, with its own
      // tools. The call is Main's choice of that definition: rewriting it to another profile could give the worker
      // tools the project took away (a read-only copy of a tools twin, say), so it is left exactly as issued.
      if(d.managed){
        const named=profileCatalog(cfg.registry,runtime).find(p=>p.profileId===d.kind);
        // Any other refusal is left to the check of the profile the call is routed to, as before.
        if(named)try{await assertNotShadowed(named,project,e.cwd);}catch(error){
          if(error?.code==='PROJECT_AGENT_SHADOWS_PROFILE'){await store.record('shadowed_managed_identity_preserved',{agentType:d.kind});return {};}
        }
      }
      if(d.custom){await store.record('custom_agent_preserved',{agentType:d.kind});return {};}
      let guard=applicationGuard(e,d,cfg);
      // A Codex rewrite sets model and reasoning_effort, so when Main issues the call again with exactly the input
      // this extension returned, it looks like explicit native settings. When that rewrite was made under the
      // current policy (so the re-issue or repeat check below links the call and nothing routes it again), only
      // the explicit-settings check is skipped; plan mode, unreviewed keys and an encrypted brief still apply.
      if(guard==='EXPLICIT_NATIVE_SETTINGS_PRESERVED'&&runtime==='codex'){
        const origin=await store.rewriteOrigin(hash(e.input));
        if(origin&&origin.task.policy===policyFingerprint(cfg))guard=applicationGuard(e,d,cfg,{ownRewrite:true});
      }
      if(guard){await store.record('routing_skipped',{reason:guard});return visible?warning(e.event,guard):{};}
      if(secretLike(d.text,apiKey)){await store.record('routing_skipped',{reason:'secret_guard'});return visible?warning(e.event,'SECRET_GUARD'):{};}
      if(typeof e.tool_use_id!=='string'||!e.tool_use_id){await store.record('unsupported_input',{tool:e.tool_name});return visible?warning(e.event,'MISSING_TOOL_USE_ID'):{};}
      const inputHash=hash(e.input);const policy=policyFingerprint(cfg);
      // Permission mode auto: the host refuses a call whose input a hook changed after its review and Main
      // issues the call again, under a new tool_use_id, with exactly the input this extension returned.
      // That second call carries a decision that was already made. It is left as issued: no judge request,
      // no rewrite, the output of a preserved call. Its id is linked to the original decision so the launch
      // acknowledgement, the agent mapping and the report check apply to the call that actually runs.
      const known=await store.getTask(e.tool_use_id);
      // Replay of a call this extension already left as issued. Only the identical input is answered here;
      // the same id with another input goes to the reuse check below, like any other stored id.
      if(known&&(known.reissueOf||known.repeatOf||known.asIssued)&&known.inputHash===inputHash)
        return visible&&known.message?contextOutput(e.event,known.message):{};
      // True when the task text routed below is the prompt without a trailing routing packet nothing vouched for.
      let stripped=false;
      const strip=()=>{const tail=d.managed?splitRoutingTail(d.text):null;if(tail){d.text=tail.task;stripped=true;}};
      if(!known){
        // A problem with the rewrite index (a leftover lock, a damaged file) must not turn a call that needs
        // no decision into a hook error: the lookup is skipped and the read-only check below still applies.
        let original=null;
        try{original=await store.claimReissue(inputHash,e.tool_use_id);}
        catch(error){try{await store.record('reissue_lookup_failed',{taskId:e.tool_use_id,code:errorCode(error)});}catch{/* bookkeeping only */}}
        if(original){
          const {task}=original;
          const skills=await store.getEvent('skills',original.taskId);
          await store.putTask(e.tool_use_id,{inputHash,outputHash:inputHash,policy:task.policy,stamp:task.stamp,route:task.route,...(task.label?{label:task.label}:{}),...(task.targets?{targets:task.targets}:{}),...(task.brief?{brief:task.brief}:{}),...(task.continuedFrom?{continuedFrom:task.continuedFrom}:{}),
            ...(task.skillsText?{skillsText:task.skillsText}:{}),...(object(skills)?{skills}:{}),reissueOf:original.taskId});
          await store.record('delegation_reissued',{taskId:e.tool_use_id,reissueOf:original.taskId,decisionId:task.route.decisionId||null,
            profile:task.route.profile||null,skillsDecisionIds:Array.isArray(skills?.decisionIds)?skills.decisionIds:[],
            skillsInjected:skills?.injected===true,inputHash,ageMs:original.ageMs},e.tool_use_id);
          return {};
        }
        // Not a re-issue (the decision was already handed out, a Post hook already reported the original, the
        // look-back passed), but the input is byte for byte one this extension returned in this session under
        // the current policy: the task text, the profile and the packet are its own. The call is left as
        // issued and linked to that stored route, so the launch mapping, the report check and failure
        // attribution keep working. It is NOT routed again, so it gets no retry escalation; when a failure is
        // on record for that task, Main is told so and how to get retry routing.
        const earlier=await store.rewriteOrigin(inputHash);
        if(earlier&&earlier.task.policy===policy){
          const {task}=earlier;const route=task.route;
          const skills=await store.getEvent('skills',earlier.taskId);
          const failed=route.taskSignature?await store.failureFor(route.taskSignature):null;
          const message=failed?`Jev: this delegation repeats an input this extension already routed (profile ${route.profile}), and a failure (${failed.category}, ${failed.count} recorded attempt${failed.count===1?'':'s'}) is on record for that task. The call is left exactly as issued and was NOT routed again, so no retry escalation was applied. To get retry routing, ${runtime==='codex'?'issue the delegation without the model and reasoning_effort fields this extension set':'issue the delegation with the original task text (without the appended <jev-routing> block) and the original agent type'}. No worker was started by this extension.`:'';
          await store.putTask(e.tool_use_id,{inputHash,outputHash:inputHash,policy:task.policy,stamp:task.stamp,route,...(task.label?{label:task.label}:{}),...(task.targets?{targets:task.targets}:{}),...(task.brief?{brief:task.brief}:{}),...(task.continuedFrom?{continuedFrom:task.continuedFrom}:{}),
            ...(task.skillsText?{skillsText:task.skillsText}:{}),...(object(skills)?{skills}:{}),repeatOf:earlier.taskId,...(message?{message}:{})});
          await store.record('delegation_repeated',{taskId:e.tool_use_id,repeatOf:earlier.taskId,decisionId:route.decisionId||null,
            profile:route.profile||null,role:route.role,tier:route.tier,model:route.model,effort:route.effort,inputHash,
            priorFailure:failed?.category||null,priorAttempts:failed?.count||0},e.tool_use_id);
          return visible&&message?contextOutput(e.event,message):{};
        }
        // Nothing in this session's state vouches for the call (state lost, another session, or a packet Main
        // typed itself). A packet is a shape, not provenance, so it skips nothing: a managed call whose prompt
        // ends in the appended tail is routed like any other call, on the task text in front of that tail.
        // Classification, profile choice, skills, minimumConfidence and retry escalation all run, and the
        // rewrite carries one packet, not two.
        strip();
        if(stripped){try{await store.record('routing_packet_unverified',{taskId:e.tool_use_id,inputHash});}catch{/* bookkeeping only */}}
      }else if(known.stripped&&known.inputHash===inputHash)strip(); // replay: the same text the stored route was made for
      const docs=await inventory(project,cfg);const snap=await store.snapshot();
      const revision=await revisionFingerprint(project,docs);
      const plan=cfg.safety.sharePlanContext&&snap.goalEligible?await planContext(project,snap.goalHash,apiKey):null;
      const stamp=hash({revision,goal:snap.goalEligible?snap.goalHash:null,
        goalEligible:snap.goalEligible,plan:plan?.revision||null,turn:e.turn_id||null});
      const canRewrite=active&&(runtime!=='codex'||(cfg.safety.codexRewriteApproved&&
        (e.tool_name!=='collaborationspawn_agent'||cfg.safety.codexCollaborationRewriteApproved)));
      // The skills block is optional context: it is dropped, never truncated, when the budget is exceeded.
      const fits=(base,skills)=>typeof skills==='string'&&skills.length>0&&base.length+2+skills.length<=cfg.maxContextChars;
      const withSkills=(base,skills)=>fits(base,skills)?base+'\n\n'+skills:base;
      // Codex workers keep their message, so selected skills are not injected (recorded as such); the routing
      // context goes to Main instead (adapters.mjs).
      const workerText=(base,skills)=>runtime==='claude'?withSkills(base,skills):base;
      const adviceText=route=>'Jev advisory: consider native profile '+route.profile+' ('+route.model+', '+route.effort+'). The pending tool call is UNCHANGED; do not create a duplicate worker. '+routeContext(route,cfg);
      const advice=(route,skills='')=>contextOutput(e.event,withSkills(adviceText(route),skills));
      return await withLock(store.taskFile(e.tool_use_id)+'.lock',async()=>{
        const previous=await store.getTask(e.tool_use_id);
        if(previous){
          if(previous.route&&modelCeiling&&!modelCeiling.permits(previous.route.model))
            return denyOutput('The pending Codex worker model exceeds the current model ceiling. Start a new delegation.');
          if(previous.stamp!==stamp)return visible?warning(e.event,'WORKSPACE_OR_GOAL_CHANGED'):{};
          if(previous.policy!==policy)return visible?warning(e.event,'POLICY_CHANGED_DURING_PENDING_CALL'):{};
          if(previous.deferred&&previous.inputHash===inputHash)return visible?contextOutput(e.event,previous.message):{};
          if([previous.inputHash,previous.outputHash].includes(inputHash)){
            if(canRewrite){
              const p=profileCatalog(cfg.registry,runtime).find(x=>x.profileId===previous.route.profile);
              await assertInstalledProfile(cfg,p,project,e.cwd);
              return withNotice(rewrite(e,d,previous.route,workerText(routeContext(previous.route,cfg),previous.skillsText),cfg,inputHash===previous.outputHash),previous.continuedFrom?continuedNotice(previous.continuedFrom,previous.route):'');
            }
            return visible?withNotice(advice(previous.route,previous.skillsText),previous.continuedFrom?continuedNotice(previous.continuedFrom,previous.route):''):{};
          }
          return visible?warning(e.event,'TOOL_ID_REUSED_WITH_DIFFERENT_INPUT'):{};
        }
        // A classification point that is off disables routing on purpose. It is not an outage:
        // no judge (skills included) is called and failureMode 'block' does not apply.
        if(kernel().point('delegation.classify').mode==='off'){
          await store.record('routing_skipped',{reason:'classification_point_off'});
          return {};
        }
        const routeGoal=snap.goalEligible?snap.goalHash:'';
        // A delegation that names a plan step (a `JEV-STEP: <id>` line) is filed under that step.
        const step=plan?.steps?.[stepMarker(d.text)]??null;
        const retry=await store.failureFor(step?stepSignature(routeGoal,step.id):taskTextSignature(d.text));
        const parentGoal=cfg.safety.sharePlanContext&&cfg.safety.retainPromptText&&snap.goalEligible?snap.goal:'';
        if(secretLike(parentGoal,apiKey)){await store.record('routing_skipped',{reason:'secret_guard'});return visible?warning(e.event,'SECRET_GUARD'):{};}
        // A failed attempt of a plan-less job that no later report has closed: this delegation may be that job again.
        // Only a failure that says in a few words what the job was (every failure filed since delegations carry a
        // label does). Without it the judge took unrelated new work for the unfinished job: 9 of 10 times in the
        // Jev-only measurement of 2026-11-30 (qa/kernel/results/jev-only-eval-20261130).
        let openRetry=null;
        if(!retry&&!step){try{const open=await store.openFailure();if(open&&open.category==='implementation'&&open.label)openRetry=open;}catch{/* routing goes on without it */}}
        const state={retry,...(openRetry?{unfinished:{attempts:openRetry.count,description:openRetry.label,...(openRetry.targets?.length?{targets:openRetry.targets}:{}),...(openRetry.brief?{brief:openRetry.brief}:{})},description:d.label}:{}),task:classificationBrief(d.text,cfg.maxTaskChars).task,native_role:d.kind,documents:docs,revision,
          promptRevision:routeGoal,...(plan?{plan:plan.context,planRevision:plan.revision}:{}),
          ...(parentGoal?{parentGoal}:{})};
        const judges=kernel();
        const skillsMode=judges.point(SKILLS_POINT).mode;
        // Every preservation guard above has already returned. A brief over maxTaskChars is classified on its head,
        // but skills are chosen only for a brief shown whole.
        const skillsWork=skillsMode!=='off'&&!classificationBrief(d.text,cfg.maxTaskChars).truncated?routeSkills(judges,cfg,project,d.text,scope):null;
        const [decision,skills]=await Promise.all([routeTask({state,docs,delegation:d,config:cfg,runtime,project,client:judges,scope,step:step?.id??null,openRetry,explore:!String(e.tool_use_id).startsWith(WORKFLOW_ROUTE_PREFIX)}),skillsWork]);
        const selectedSkills=skills&&skillsMode==='active'&&skills.status==='selected'?skillContext(skills):'';
        // The step's completion goals travel in the same optional tail as the skills block (stored once, replayed identically).
        const skillsText=[selectedSkills,step?stepGoalsText(step):''].filter(Boolean).join('\n\n');
        const recordSkills=async injected=>{
          if(!skills)return;
          try{await store.record('skills',skillsEvent(e.tool_use_id,skillsMode,skills,injected),e.tool_use_id);}catch{/* skill bookkeeping never fails a route */}
        };
        if(decision.deferred){
          // Shadow classification is log-only: nothing is shown to Main and no deferred task is stored.
          // So is a task kept on its native tier (optimization.keepNativeFrom), and one that needs tools its read-only
          // profile has no twin for (router.mjs keepTools readonly_role_needs_tools): the call is simply left alone.
          if(['classification_point_shadow_only','kept_native_tier','readonly_role_needs_tools'].includes(decision.reason)){
            await recordSkills(false);
            await store.record('routing_skipped',{reason:decision.reason});
            return {};
          }
          const notice=`Jev did not select a model/effort (${decision.reason}). Main should gather missing evidence or inspect the model registry. No replacement execution was started. The original native call is unchanged.`;
          // No model/effort was chosen, but a selected skill still applies to the unchanged call. Main is told
          // (as in advisory mode); the pending input is never rewritten here. The stored message makes the replay identical.
          const told=visible&&fits(notice,skillsText);
          const message=told?notice+'\n\n'+skillsText:notice;
          await recordSkills(told);
          await store.putTask(e.tool_use_id,{inputHash,policy,stamp,deferred:true,message});
          await store.record('route_deferred',{taskId:e.tool_use_id,reason:decision.reason},e.tool_use_id);
          return visible?contextOutput(e.event,message):{};
        }
        const currentDocs=await inventory(project,cfg);
        const currentSnapshot=await store.snapshot();
        const currentPlan=cfg.safety.sharePlanContext&&currentSnapshot.goalEligible?await planContext(project,currentSnapshot.goalHash,apiKey):null;
        const currentStamp=hash({revision:await revisionFingerprint(project,currentDocs),
          goal:currentSnapshot.goalEligible?currentSnapshot.goalHash:null,goalEligible:currentSnapshot.goalEligible,
          plan:currentPlan?.revision||null,turn:e.turn_id||null});
        if(currentStamp!==stamp){await store.record('routing_skipped',{reason:'workspace_or_goal_changed_in_flight'});return visible?warning(e.event,'WORKSPACE_OR_GOAL_CHANGED'):{};}
        const route=decision.route;
        let output=visible?advice(route,skillsText):{};
        let injected=visible&&fits(adviceText(route),skillsText);
        if(canRewrite){
          if(!cfg.nativeProfiles)throw Object.assign(new Error('NATIVE_PROFILES_REQUIRED_FOR_EFFORT'),{code:'NATIVE_PROFILES_REQUIRED_FOR_EFFORT'});
          route.application=await assertInstalledProfile(cfg,decision.profile,project,e.cwd);
          const context=routeContext(route,cfg);
          injected=runtime==='claude'&&fits(context,skillsText);
          output=rewrite(e,d,route,workerText(context,skillsText),cfg);
        }
        // The exact skills text is stored so an idempotent replay reproduces the identical rewrite.
        const outputHash=hash(output.hookSpecificOutput?.updatedInput||e.input);
        // The fresh decision for a call that arrived with an unverified tail reproduced that input exactly:
        // there is nothing to change, so nothing is returned (an unchanged updatedInput would only invite the
        // host's refusal round). The route is stored, so the call is checked like any routed call.
        const asIssued=stripped&&canRewrite&&outputHash===inputHash;
        // The files and code names the task names, and the start of its brief, kept in case it fails: the
        // continuation judge tells another attempt from a similar job by them (questions.mjs, continuation-eval).
        const targets=taskTargets(d.text).filter(x=>!secretLike(x,apiKey));
        const brief=redact(d.text,BRIEF_CHARS);
        if(asIssued)output={};
        const continuedFrom=route.continued&&openRetry?.label?openRetry.label:null;
        if(continuedFrom)output=withNotice(output,continuedNotice(continuedFrom,route));
        await store.putTask(e.tool_use_id,{inputHash,outputHash,policy,stamp,route,label:d.label,...(targets.length?{targets}:{}),...(brief&&!secretLike(brief,apiKey)?{brief}:{}),...(continuedFrom?{continuedFrom}:{}),...(skillsText?{skillsText}:{}),...(stripped?{stripped:true}:{}),...(asIssued?{asIssued:true}:{})});
        // Lets a later call with this returned input be recognised under its new tool_use_id (claimReissue, rewriteOrigin).
        if(canRewrite&&(outputHash!==inputHash||asIssued)){try{await store.noteRewrite(outputHash,e.tool_use_id);}catch{/* without the index the next call with this input is routed again, on the text in front of its packet */}}
        await recordSkills(injected);
        await store.record('route',{taskId:e.tool_use_id,inputHash,route,label:d.label,mode:cfg.mode,judgeDecisionIds:decision.judgeDecisionIds??null,cached:decision.cached,latencyMs:decision.latencyMs,hookMs:performance.now()-began,questionVersion:QUESTION_VERSION},e.tool_use_id);
        return output;
      },Math.min(cfg.optimization.routeDeadlineMs+400,5800));
    }
    if(e.event==='PreToolUse'&&isRead(e)&&cfg.readAdvice&&cfg.safety.allowEgress){
      const document=await readDocumentMetadata(project,e.input);if(!document)return {};
      if(kernel().point('read.advice').mode==='off')return {};
      const s=await store.snapshot();
      const decision=await kernel().forPoint('read.advice').evaluate({document,task:s.goal},readQuestions(),scope);
      if(decision.apply===false)return {}; // shadow: logged by the kernel, never shown
      await store.record('read_advice',{document:document.path,kind:decision.response.answers.kind.choice,reading:decision.response.answers.reading.choice,cached:decision.cached});
      // Never block reads or silently replace a requested file with a summary.
      return visible?contextOutput(e.event,`Document hint: ${decision.response.answers.kind.choice}; reading=${decision.response.answers.reading.choice}. Metadata-only classification. Read the requested source; this is not permission or a replacement for exact requirements.`):{};
    }
    if(['PostToolUse','PostToolUseFailure'].includes(e.event)){
      if(e.tool_name==='SubagentHandback'){
        await store.record('handback_observed',{agentId:e.agent_id||null,reportHash:hash(e.input?.message||''),verification:'not_inferred'});
        // Hook output of this event would reach the finishing subagent, not Main, so it is always empty.
        if(e.event==='PostToolUse')await superviseHandback();
        return {};
      }
      if(!isDelegation(e))return {};
      const failed=failedResponse(e);
      const response=object(e.tool_response)?e.tool_response:{};
      const agentId=response.agent_id||response.agentId||null;
      // The model id the host says it resolved for the launch (Claude Code's Agent result carries `resolvedModel`).
      // Stored only when it is a plain model id, for the outcome collector to cross-check against the transcript.
      // It is recorded, never acted on: no hook output depends on it.
      const resolved=isModelId(response.resolvedModel)?{resolvedModel:response.resolvedModel}:{};
      await store.record('spawn_observed',{taskId:e.tool_use_id||'unknown',failed,agentId,taskName:typeof response.task_name==='string'?response.task_name:null,...resolved},e.tool_use_id||null);
      if(failed&&cfg.classifyFailures&&cfg.safety.allowEgress&&kernel().point('failure.classify').mode!=='off'){
        const evidence=redact(e.error||JSON.stringify(e.tool_response||{}),1600);
        const decision=await kernel().forPoint('failure.classify').evaluate({failure:evidence},failureQuestions(),scope);
        // A shadow point is logged by the kernel only; it must not feed retry routing or Main.
        if(decision.apply!==false){
          const category=decision.response.answers.failure.choice;
          const prior=e.tool_use_id?await store.getTask(e.tool_use_id):null;
          await store.record('failure',{category,taskId:e.tool_use_id||null,taskSignature:prior?.route?.taskSignature||null,...(prior?.label?{label:prior.label}:{}),...(prior?.targets?{targets:prior.targets}:{}),...(prior?.brief?{brief:prior.brief}:{}),profileId:prior?.route?.profile||null},e.tool_use_id||null);
          if(category==='implementation')await observe(e.tool_use_id,prior,false);
          return visible?contextOutput(e.event,`Jev failure category: ${category}. Native Main must decide the next step using the actual error. No automatic retry, respawn, or permission escalation was performed.`):{};
        }
      }
      if(!failed&&cfg.safety.allowEgress){
        const advisory=await supervise(response);
        if(advisory)return advisory;
      }
      return visible?contextOutput(e.event,'Native delegation result observed. A spawn acknowledgement is not task completion, and a worker report is not proof of test success. Reconcile native status and verify evidence before integration.'):{};
    }
    return {};
  }catch(error){
    const code=errorCode(error);
    // A workspace snapshot that gave up says how big the tree was and where, so the cause can be found from state.
    const raw=error?.detail,detail=raw&&typeof raw==='object'&&Number.isInteger(raw.limit)?{limit:raw.limit,
      reason:['entries','time'].includes(raw.reason)?raw.reason:null,entries:Number.isInteger(raw.entries)?raw.entries:null,
      largestTopLevelEntries:Number.isInteger(raw.largestTopLevelEntries)?raw.largestTopLevelEntries:null,
      largestTopLevel:typeof raw.largestTopLevel==='string'&&/^[\w.\- ]{1,64}$/.test(raw.largestTopLevel)?raw.largestTopLevel:null}:null;
    try{await store.record('hook_error',{code,event:e.event,tool:e.tool_name||null,...(detail?{detail}:{})});}catch{}
    if(cfg.mode==='controller'&&e.event==='PreToolUse'&&controllerManagedTool(e))
      return denyOutput(`Controller unavailable (${code}); no fallback worker or Main work authorized. Fix hook health or explicitly change mode.`);
    if(active&&runtime==='claude'&&e.event==='PreToolUse'&&e.tool_name==='Workflow'&&cfg.safety.workflowPolicy==='block')
      return denyOutput(`Jev Workflow policy blocked this call despite a hook error (${code}). Use native Agent/Task for individually observable delegation; inspect hook health before claiming routing coverage.`);
    if(!visible)return {};
    if(active&&e.event==='PreToolUse'&&isDelegation(e)&&cfg.failureMode==='block')return denyOutput(`Jev routing unavailable (${code}); strict delegation policy blocked this call. Resolve the configuration or switch the explicit failure policy.`);
    return warning(e.event,code);
  }
}
