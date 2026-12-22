import { performance } from 'node:perf_hooks';
import { taskFeatures, taskClass, eligibleProfiles, optimizeCandidates, summarizeEvidence, candidateRubric, ROUTER_VERSION } from './optimizer.mjs';
import { registryFingerprint, SLOTS, profileCatalog } from './catalog.mjs';
import { fixedRole } from './adapters.mjs';
import { recoveryCandidates } from './recovery.mjs';
import { readEvidence } from './feedback.mjs';
import { adaptiveSettings, adaptiveStart, readObserved, exploreDraw } from './observed.mjs';
import { routeQuestions, selectionQuestions } from './questions.mjs';
import { hash, redact } from './util.mjs';
import { stepSignature, taskTextSignature } from './plan-context.mjs';

export function finalizeRoute(profile,features,docs,result,config,extra={}) {
  return {role:features.role,tier:profile.slot,model:profile.model,backend:profile.backend,effort:profile.effort,
    profile:profile.profileId,profileFingerprint:profile.fingerprint,
    reading:features.reading,risk:features.risk,uncertain:features.uncertain,
    documents:docs.filter((d,i)=>d.required||result.answers[`doc_${i}`]?.noul>=0.55).map(d=>({path:d.path,required:d.required})),
    requiresReview:features.risk!=='normal',jevModel:result.model,taskClass:taskClass(features),
    proposed:{model:profile.model,effort:profile.effort},effective:{status:'not_observed'},
    registryFingerprint:registryFingerprint(config.registry),routerVersion:ROUTER_VERSION,...extra};
}
/** The brief the judge reads. Up to maxTaskChars it is the whole brief (credentials redacted). A longer brief is
 * judged on its head, cut at a line or word break, followed by one line that says how much was left out. Before
 * 2026-12-22 such a brief was not judged at all: 76 of 142 deferred delegations were deferred for length alone. */
export function classificationBrief(text,max){
  // Redaction can lengthen or shorten the brief, so the limit is checked on the redacted text, the one the judge
  // reads; the counts in the note and in the route are of that text too.
  const redacted=redact(text,Infinity);
  if(redacted.length<=max)return {task:redacted,truncated:null};
  const note=n=>`\n\n[Brief cut here: the first ${n} of ${redacted.length} characters are shown; the rest was not sent.]`;
  let head=redacted.slice(0,Math.max(0,max-note(redacted.length).length));
  if(/[\ud800-\udbff]$/.test(head))head=head.slice(0,-1); // never half a surrogate pair
  const brk=Math.max(head.lastIndexOf('\n'),head.lastIndexOf(' '));
  if(brk>=head.length-200&&brk>0)head=head.slice(0,brk);
  head=head.trimEnd();
  return {task:head+note(head.length),truncated:{shown:head.length,total:redacted.length}};
}
/** research, plan and review profiles are read-only (catalog.mjs READONLY_ROLES: a Claude profile gets the tools Read,
 * Grep, Glob, WebSearch and WebFetch only). The role says what the outcome is, not which tools the work takes: a job
 * that writes a temporary test, runs a build and pulls screenshots changes no deliverable and was classified as
 * research, and its read-only worker could do none of it (real session, 2026-12-22). So the selected read-only profile
 * is swapped for its tools twin (catalog.mjs toolsTwin: the same model, effort, role and fingerprint, without the tool
 * restriction) when
 *   the work has to run commands or write files (features.needsTools, the judge's `acts` answer),
 *   Main named a tools twin itself, or
 *   this is a retry of an attempt that had the tools, whatever the retry's own answer.
 * The last two (toolsRequiredBy) set features.needsTools as well, so neither is given micro.
 * The swap comes after every other decision, so eligibility, keepNativeFrom, the ladder and the statistics are those
 * of the profile that was selected; only the tools change. A delegation kind that fixes a read-only role (Explore,
 * Plan, a read-only managed profile) is Main's choice of tools and is kept. Codex has no twins (catalog.mjs). A
 * read-only profile without a twin (micro, which needsTools never selects, or a custom registry's) leaves the call
 * native. */
export function keepTools(selected,features,toolsFrom,config,runtime){
  if(runtime!=='claude'||!selected.readonly||!features.needsTools)return {};
  const reason=toolsFrom==='delegation'?'delegation_profile_has_tools':toolsFrom==='retry'?'retry_of_attempt_with_tools':'task_runs_commands_or_writes_files';
  const twin=selected.toolsTwin?profileCatalog(config.registry,runtime).find(p=>p.profileId===selected.toolsTwin):null;
  if(!twin)return {deferred:true,reason:'readonly_role_needs_tools'};
  return {profile:{...twin,start:selected.start,policyDistance:selected.policyDistance},kept:{from:selected.profileId,reason}};
}
/** Why a task needs the tools whatever its own `acts` answer: Main named a tools twin ('delegation'), or it is the
 * retry of an attempt whose profile had them ('retry'; not when Main now names a read-only kind itself). null otherwise. */
export function toolsRequiredBy(delegation,retry,config,runtime){
  if(runtime!=='claude')return null;
  const catalog=profileCatalog(config.registry,runtime);
  const fixed=fixedRole(delegation);
  if(fixed)return catalog.find(p=>p.profileId===delegation.kind)?.toolsOf?'delegation':null;
  const previous=retry?.profileId?catalog.find(p=>p.profileId===retry.profileId):null;
  return previous&&!previous.readonly?'retry':null;
}
/** From this probability on, a delegation is taken as the continuation of the open failed attempt. */
export const CONTINUATION_MIN=0.7;
/** The judge's probability that a delegation continues the open failed attempt: the mean of the two continuation
 * questions (questions.mjs), or the first alone when the second has no answer. null without an answer. */
export function continuationScore(answers){
  const a=answers?.continuation?.noul,b=answers?.continuation_followup?.noul;
  if(typeof a!=='number')return null;
  return typeof b==='number'?(a+b)/2:a;
}
export async function routeTask({state,docs,delegation,config,runtime,project,client,scope,evidence:providedEvidence,step=null,openRetry=null,observed:providedObserved=null,explore=true}) {
  const began=performance.now();
  // A brief over maxTaskChars is judged on its head (classificationBrief); the route records that it was cut.
  const {truncated}=classificationBrief(delegation.text,config.maxTaskChars);
  // A decision kernel exposes per-point judges; a plain client answers every point itself.
  const classifier=client.forPoint?.('delegation.classify')??client;
  const selectorJudge=client.forPoint?.('delegation.profile')??client;
  // An off classification point means routing is disabled, not broken: no judge is called and nothing is thrown.
  if(client.point?.('delegation.classify').mode==='off')return {deferred:true,reason:'classification_point_off',stageCount:0};
  // One total budget for the classification stage, however many judges the point chains.
  // A kernel sizes it from the point's own judges (a per-provider timeout may exceed config.timeoutMs);
  // the route deadline is the ceiling either way.
  const classify=await classifier.evaluate(state,routeQuestions(docs,{continuation:!!openRetry}),scope,
    {timeoutMs:client.budget?.('delegation.classify',config.optimization.routeDeadlineMs)??Math.min(config.timeoutMs,config.optimization.routeDeadlineMs)});
  // A shadow point is logged only: its answer must not steer a native call.
  if(classify.apply===false)return {deferred:true,reason:'classification_point_shadow_only',stageCount:1};
  // The same job in other words: a failed attempt is open, this delegation does not repeat its text, and the judge
  // reads it as another attempt at that work or the rest of it. It is then routed, and filed, as that task's retry.
  const continued=!state.retry&&!!openRetry&&continuationScore(classify.response.answers)>=CONTINUATION_MIN;
  const retry=state.retry||(continued?openRetry:null);
  const toolsFrom=toolsRequiredBy(delegation,retry,config,runtime);
  const features=taskFeatures(classify.response,delegation,config,runtime,{toolsRequired:!!toolsFrom});
  // A brief too long to show whole is not a trivial task, whatever its start looks like: it does not open the
  // cheapest tier or the mechanical fast path.
  if(truncated&&features.complexity==='small'){features.complexity='bounded';features.reasoning='routine';}
  // Missing information is not cured by spending more on a model.
  if(features.information==='missing'&&!features.informationUnclear)return {deferred:true,reason:'gather_missing_context',features,stageCount:1};
  const eligibility=eligibleProfiles(config.registry,runtime,features,config,{contextTokens:config.optimization.requiredContextTokens});
  const recovery=recoveryCandidates(eligibility.candidates,retry,config,runtime);
  eligibility.candidates=recovery.candidates;
  if(recovery.deferred)return {deferred:true,reason:recovery.action,features,stageCount:1};
  if(!eligibility.candidates.length)return {deferred:true,reason:'no_compatible_profile',features,stageCount:1};
  const observed=providedEvidence||(config.optimization.evaluationContext==='native-default-unvalidated'?{rows:[],revision:'unbound-no-training'}:await readEvidence(config));
  const statistics=summarizeEvidence(observed.rows,eligibility.candidates,{
    context:config.optimization.evaluationContext,projectHash:hash(project),classKey:taskClass(features),ttlDays:config.optimization.evidenceTtlDays});
  const options=optimizeCandidates(eligibility.candidates,statistics,config.optimization);
  let selected=options.baseline,reason=options.basis,stageCount=1,selector=null,profileDecisionId=null;
  // Self-adjusting start (observed.mjs): only for a first attempt, and only when imported evidence has not
  // already measured the candidates. A failed trial of a lower tier is taken back up by the effort ladder.
  let adaptive=null;
  const settings=adaptiveSettings(config);
  if(settings.mode==='active'&&recovery.action==='none'&&options.basis!=='observed_quality_gated'){
    let seen={};try{seen=providedObserved||await readObserved(config);}catch{/* routing goes on without the record */}
    const starts=eligibility.candidates.filter(p=>p.start).sort((a,b)=>a.policyDistance-b.policyDistance);
    // explore=false (a route asked for a Workflow's agent() call): no trial one tier lower, because no report or
    // failure of that agent comes back to correct it. Starts measured from observations still apply.
    // A brief judged on its head is never started one tier lower either: the judge did not see all of the work.
    const choice=adaptiveStart({starts,lower:truncated?null:eligibility.lower,features,observed:seen,settings,draw:explore?exploreDraw(delegation.text):1});
    if(choice.action!=='none'){selected=choice.profile;reason=choice.action;adaptive={action:choice.action,...choice.basis};options.pool=[choice.profile];}
  }
  // optimization.keepNativeFrom: a first attempt whose selected tier is at or above this one is not routed at all.
  // The native call goes on exactly as Main wrote it; routing then only ever moves work DOWN to a cheaper tier.
  // A retry is still routed, so the effort ladder keeps working for a task that failed lower down.
  const keepFrom=config.optimization.keepNativeFrom===undefined?'standard':config.optimization.keepNativeFrom; // null turns it off
  if(keepFrom&&recovery.action==='none'&&SLOTS.indexOf(selected.slot)>=SLOTS.indexOf(keepFrom))
    return {deferred:true,reason:'kept_native_tier',features,stageCount:1};
  const remaining=config.optimization.routeDeadlineMs-(performance.now()-began);
  const mechanicalFastPath=features.reasoning==='mechanical'&&features.complexity==='small'&&features.risk==='normal'&&!features.uncertain;
  if(mechanicalFastPath)reason='bounded_mechanical_policy_fast_path';
  if(options.pool.length>1&&config.optimization.jevSelectProfile&&!mechanicalFastPath&&remaining>=100) {
    stageCount++;
    try {
      const candidates=options.pool.map(p=>({id:p.profileId,model:p.model,backend:p.backend,effort:p.effort,
        role:p.role,slot:p.slot,deliberationIntents:p.intents,capabilitySource:p.capabilitySource,
        availability:p.availability,rubric:candidateRubric(p,features),policyDistance:p.policyDistance,statistics:statistics[p.profileId]||null}));
      const choice=await selectorJudge.evaluate({task:classificationBrief(delegation.text,config.maxTaskChars).task,features,
        ...(state.plan?{plan:state.plan,planRevision:state.planRevision}:{}),
        ...(state.parentGoal?{parentGoal:state.parentGoal}:{}),
        objective:config.optimization.objective,recoveryAction:recovery.action,candidates,baseline:options.baseline.profileId,
        evidenceBasis:options.basis,evidenceRevision:observed.revision,registryRevision:registryFingerprint(config.registry),
        note:'policyDistance is a declared startup preference, NOT measured cost, latency, or capability. Missing statistics are unknown.'},
        selectionQuestions(candidates),scope,{timeoutMs:client.budget?.('delegation.profile',Math.floor(remaining))??Math.min(config.timeoutMs,Math.floor(remaining))});
      const a=choice.response.answers.profile;
      const probs=Object.values(a.probabilities).sort((a,b)=>b-a);
      const margin=probs[0]-(probs[1]||0);
      selector={choice:a.choice,confidence:a.confidence,margin,cached:choice.cached};
      profileDecisionId=typeof choice.decisionId==='string'?choice.decisionId:null;
      if(choice.apply===false)reason='selector_shadow_only_incumbent';
      else if(a.choice==='defer')return {deferred:true,reason:'selector_abstained',features,stageCount};
      else if(a.confidence<config.optimization.selectionConfidence||margin<config.optimization.selectionMargin)reason='selector_uncertain_incumbent';
      else {
        const candidate=options.pool.find(p=>p.profileId===a.choice);
        if(candidate){selected=candidate;reason=options.basis==='observed_quality_gated'?'jev_among_quality_gated_profiles':'jev_with_explicit_startup_rubric';}
      }
    } catch {
      // Profile selection failure is not a reason to discard a valid classification and policy route.
      reason='selector_unavailable_incumbent';
    }
  } else if(remaining<100)reason='route_deadline_incumbent';
  const tools=keepTools(selected,features,toolsFrom,config,runtime);
  if(tools.deferred)return {deferred:true,reason:tools.reason,features,stageCount};
  const measured=statistics[selected.profileId]||null;
  if(tools.profile)selected=tools.profile;
  const route=finalizeRoute(selected,features,docs,classify.response,config,{decisionReason:reason,
    optimizationBasis:options.basis,recoveryAction:recovery.action,evidence:measured,selector,
    policyTarget:eligibility.target,stageCount,
    // A delegation that names a plan step is filed under the step, so its next attempt is recognised even when the task text or the plan changed.
    taskSignature:step?stepSignature(state.promptRevision,step):continued?openRetry.signature:taskTextSignature(delegation.text),...(step?{step}:{}),...(continued?{continued:true}:{}),...(adaptive?{adaptive}:{}),
    classification:{role:features.role,complexity:features.complexity,reasoning:features.reasoning,information:features.information},
    candidateIds:options.pool.map(p=>p.profileId),projectHash:hash(project),evaluationContext:config.optimization.evaluationContext,
    ...(truncated?{briefTruncated:truncated}:{}),...(tools.kept?{toolsKept:tools.kept}:{})});
  route.decisionId=hash({scope,task:state.task,profile:route.profile,registry:route.registryFingerprint,evidence:observed.revision,version:ROUTER_VERSION});
  // Decision-log ids of the judgments behind this route (null: a plain client without a log, or no judgment made).
  // They go into the session's route event only, so the outcome collector can count judge cost per delegation.
  const judgeDecisionIds={classify:typeof classify.decisionId==='string'?classify.decisionId:null,profile:profileDecisionId};
  return {route,profile:selected,deferred:false,cached:classify.cached,latencyMs:performance.now()-began,stageCount,judgeDecisionIds};
}
