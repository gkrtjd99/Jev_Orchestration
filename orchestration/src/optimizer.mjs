/** Constraint-first selection. Scores below are policy distances, not measured costs. */
import { SLOTS, profileCatalog } from './catalog.mjs';
import { fixedRole } from './adapters.mjs';
import { hash } from './util.mjs';
export const ROUTER_VERSION='quality-native-router-3.0.0';
/** An option other than the chosen one counts as a real alternative from this probability on. */
export const ALTERNATIVE_PROBABILITY=0.2;
// The tier the answers lead to when every answer is taken at face value (no uncertainty raise).
function plainSlot(f){
  if(f.role==='plan')return 'strategic';
  if(f.risk!=='normal'||f.role==='review'||(f.role==='implement'&&f.complexity==='broad'))return 'standard';
  if(f.role==='research'&&f.reasoning==='mechanical'&&f.complexity==='small'&&!f.needsTools)return 'micro';
  return 'light';
}
/** A yes/no answer is taken as yes from 0.5; from UNSURE_FROM up to there it is a 'no' the judge hesitates over. */
export const UNSURE_FROM=0.3,SETTLED_FROM=0.7;
/**
 * The features the router works with, from the classification answers: the role (a choice) and four yes/no
 * answers (questions.mjs): hard, sensitive, trivial, missing. The feature names and values are the ones the
 * rest of the router, the stored routes and the evidence store have always used:
 *   hard       -> complexity 'broad', reasoning 'deep'
 *   trivial    -> complexity 'small', reasoning 'mechanical' (a task that is also hard is not trivial)
 *   otherwise  -> complexity 'bounded', reasoning 'routine'
 *   sensitive  -> risk 'sensitive'
 *   missing    -> information 'missing' (settled from SETTLED_FROM; below that it is `informationUnclear`)
 */
export function taskFeatures(response,delegation,config,runtime=null,{toolsRequired=false}={}) {
  const a=response.answers;
  const p=k=>typeof a[k]?.noul==='number'?a[k].noul:0;
  const yes=k=>p(k)>=0.5,unsure=k=>p(k)>=UNSURE_FROM&&p(k)<0.5;
  const fixed=fixedRole(delegation);
  // 'trivial' opens the cheapest tier, so it must be settled; a 'yes' the judge hesitates over is an ordinary task.
  const hard=yes('hard'),trivial=p('trivial')>=SETTLED_FROM&&!hard;
  // The work has to run commands or write files (questions.mjs acts). It does not change the role; router.mjs keepTools
  // uses it to give a read-only profile's tools twin (catalog.mjs), and it keeps the work off the micro tier, which is
  // for read-only research only. The costs are lopsided, so a 'no' the judge hesitates over counts as a yes: a wrong
  // yes gives the worker the tools Main's own call had, a wrong no leaves it unable to do the job. Claude only: a
  // Codex rewrite keeps agent_type, so a profile never takes tools away there. A role fixed by the delegation kind
  // (Explore, Plan, a managed profile) is Main's own choice of tools and is left alone. `toolsRequired`
  // (router.mjs toolsRequiredBy): Main named a tools twin, or this retries an attempt that had the tools.
  const needsTools=runtime==='claude'&&(toolsRequired||(!fixed&&p('acts')>=UNSURE_FROM));
  const chosen={role:fixed||a.role?.choice||'implement',complexity:hard?'broad':trivial?'small':'bounded',risk:yes('sensitive')?'sensitive':'normal',
    reasoning:hard?'deep':trivial?'mechanical':'routine',information:yes('missing')?'missing':'sufficient',reading:a.reading?.choice??'targeted',needsTools};
  // `uncertain` raises the tier. An unsure answer counts only when it could change the tier: a 'no' the judge
  // hesitates over whose 'yes' leads to a HIGHER tier (a hard implementation, a sensitive task), or a role
  // answer that hesitates towards a role of a higher tier. Hesitating over anything that leaves the tier where
  // it is is no reason for a larger model: in the real sessions of 2026-11-27 that alone sent the easiest task
  // to the standard tier. For the role, the alternatives are the other options from ALTERNATIVE_PROBABILITY on;
  // when the answer names none (no distribution, or the rest is spread thin) every other option is one.
  // The role answer is not used when the delegation kind fixes the role. An unsure `missing` answer is kept
  // apart: a larger model does not supply missing context (qa/kernel/results/routing-exp-20261126).
  const base=SLOTS.indexOf(plainSlot(chosen));
  const higher=change=>SLOTS.indexOf(plainSlot({...chosen,...change}))>base;
  const roleRaises=()=>{
    if(!a.role||!(a.role.confidence<config.minimumConfidence))return false;
    const others=Object.entries(a.role.probabilities||{}).filter(([option])=>option!==a.role.choice);
    if(!others.length)return true; // no distribution to read: unsure is unsure
    const named=others.filter(([,q])=>q>=ALTERNATIVE_PROBABILITY);
    return (named.length?named:others).some(([option])=>higher({role:option}));
  };
  // By default every answer is taken at face value; only optimization.raiseOnUncertainty=true lets hesitation raise the tier.
  const uncertain=config.optimization?.raiseOnUncertainty===true&&((unsure('hard')&&higher({complexity:'broad',reasoning:'deep'}))||(unsure('sensitive')&&higher({risk:'sensitive'}))||(!fixed&&roleRaises()));
  return {...chosen,uncertain,informationUnclear:p('missing')>=UNSURE_FROM&&p('missing')<SETTLED_FROM};
}
export const taskClass = f => [f.role,f.complexity,f.reasoning,f.risk,f.information,f.uncertain?'uncertain':'clear'].join('|');
export function targetPolicy(f) {
  let slot=f.role==='plan'?'strategic':f.role==='review'?'standard':
    ['research','documentation'].includes(f.role)?'light':f.complexity==='broad'?'standard':'light';
  if(f.role==='research'&&f.reasoning==='mechanical'&&f.complexity==='small'&&!f.needsTools&&!f.uncertain&&f.risk==='normal')slot='micro';
  if((f.risk!=='normal'||f.uncertain)&&SLOTS.indexOf(slot)<2)slot='standard';
  let intent=f.reasoning==='novel'?'exhaustive':f.reasoning==='deep'||f.complexity==='broad'||f.risk!=='normal'?'deep':
    f.reasoning==='mechanical'?'brief':'balanced';
  if(f.role==='plan'&&intent==='brief')intent='balanced';
  return {slot,intent};
}
// The rubric below is what the optional selector (jevSelectProfile) is shown for each starting profile.
export function candidateRubric(p,f){
  const high=p.effort==='high',deep=['xhigh','max'].includes(p.effort);
  if(p.effort==='max')return {chooseWhen:'Sufficient evidence and demanding bounded reasoning, many interacting edge cases, or an observed reasoning failure. Compare this model at full effort against the larger model at high/xhigh. No prior failed attempt is required.',avoidWhen:'Exact mechanical lookup, missing context, environment failures, unapproved compute budget or a workload that already meets acceptance at less effort. Max is a model-specific setting, not a universal performance guarantee.',verification:f.risk==='normal'?'Independent acceptance evidence; preserve failures and total work.':'Independent review and exact security/data invariants.',calibration:'Policy candidate; benefit/cost unknown without comparable observations.'};
  return {chooseWhen:p.slot==='light'?(deep?'Decided requirements; demanding bounded logic, evidence synthesis or document work. Fully use this model before assuming a larger model is needed.':'Exact extraction or deterministic transformation with direct verification.'):
    p.slot==='standard'?(high?'Integrate related module contracts and familiar invariants. Compare against light xhigh/max, not an underpowered light baseline.':'Deep causality, concurrency, sensitive invariants or a verified reasoning failure with sufficient evidence.'):
    p.slot==='strategic'?'Planning, architecture or genuinely novel competing hypotheses.':'Optional exact lookup only; no unsupported effort requested.',
    avoidWhen:'Missing information, environment errors and raw file count are not evidence that higher effort solves the problem.',
    verification:f.risk==='normal'?'Task-specific acceptance checks and evidence.':'Independent review plus exact security/data invariants; no model choice authorizes execution.',
    calibration:'Unmeasured policy prior unless comparable independent observations are supplied.'};
}
export function eligibleProfiles(registry,runtime,f,config,{contextTokens=null}={}) {
  const target=targetPolicy(f);const reasons=[];const below=[];
  let minSlot=0;
  if(f.role==='plan')minSlot=3;
  else if(f.risk!=='normal'||f.uncertain||f.role==='review'||(f.role==='implement'&&f.complexity==='broad'))minSlot=2;
  else if(f.role!=='research'||f.reasoning!=='mechanical'||f.complexity!=='small'||f.needsTools)minSlot=1;
  // The effort is not chosen per task: every model starts at the first rung of its ladder (catalog.mjs) and only
  // a failed attempt climbs (recovery.mjs). The higher rungs stay in the list for that purpose; `start` marks
  // the ones a first attempt may use.
  // A tools twin (catalog.mjs toolsOf) is never a candidate: router.mjs keepTools swaps to it after selection.
  const candidates=profileCatalog(registry,runtime).filter(p=>!p.toolsOf).filter(p=>{
    let reason=null;
    if(p.role!==f.role)reason='different-role';
    else if(!config.safety?.allowMaxEffort&&p.effort==='max')reason='max-not-authorized';
    else if(SLOTS.indexOf(p.slot)<minSlot){reason='minimum-model-policy';below.push(p);}
    else if(contextTokens!==null&&(p.contextTokens===null||p.contextTokens<contextTokens))reason='context-capability-unproven';
    else if(config.optimization.requireConfirmedAvailability&&p.availability!=='confirmed')reason='availability-unconfirmed';
    if(reason){reasons.push({profileId:p.profileId,reason});return false;}return true;
  }).map(p=>({...p,start:p.rung===0,policyDistance:Math.abs(SLOTS.indexOf(p.slot)-SLOTS.indexOf(target.slot))*4+p.rung}));
  candidates.sort((a,b)=>a.policyDistance-b.policyDistance||a.profileId.localeCompare(b.profileId));
  // The starting profile one tier below what the task policy allows, when that tier can take the role and passes
  // every other check (the filter order puts the tier check after role and effort authorisation; context and
  // availability are checked here). Used only by the self-adjusting start (observed.mjs).
  const usable=p=>p.rung===0&&SLOTS.indexOf(p.slot)===minSlot-1&&!(contextTokens!==null&&(p.contextTokens===null||p.contextTokens<contextTokens))&&
    !(config.optimization.requireConfirmedAvailability&&p.availability!=='confirmed');
  // Work that needs tools is not tried on a read-only profile without a tools twin (catalog.mjs: micro).
  const lower=below.find(p=>usable(p)&&!(f.needsTools&&p.readonly&&!p.toolsTwin))||null;
  return {candidates,target,rejected:reasons,lower:lower?{...lower,start:true,policyDistance:0}:null};
}
export function wilsonLower(successes,n,z=1.96) {
  if(!n)return null;
  const p=successes/n,z2=z*z;
  return (p+z2/(2*n)-z*Math.sqrt(p*(1-p)/n+z2/(4*n*n)))/(1+z2/n);
}
export function summarizeEvidence(rows,profiles,{context,projectHash,classKey,now=Date.now(),ttlDays=30}) {
  if(context==='native-default-unvalidated')return {};
  // A run of a profile's tools twin (catalog.mjs toolsTwin) is evidence for that profile: same model, effort and role.
  const allowed=new Map(profiles.flatMap(p=>[[p.profileId,p],...(p.toolsTwin?[[p.toolsTwin,p]]:[])]));const groups=new Map();const seen=new Set();
  for(const r of rows) {
    const p=allowed.get(r.profileId);
    if(!p||r.profileFingerprint!==p.fingerprint||r.context!==context||r.projectHash!==projectHash||r.taskClass!==classKey)continue;
    if(r.createdAt>now||now-r.createdAt>ttlDays*86400000)continue;
    if(r.verification?.source!=='independent-validator'||typeof r.verification.passed!=='boolean'||r.effective?.confirmed!==true)continue;
    // The backend itself, or an id the user declared for the profile's registry entry (catalog.mjs resolvesTo).
    if((r.effective.model!==p.backend&&!(Array.isArray(p.resolvesTo)&&p.resolvesTo.includes(r.effective.model)))||r.effective.effort!==p.effort)continue;
    const key=hash([r.context,r.projectHash,r.taskId,p.profileId]);if(seen.has(key))continue;seen.add(key);
    const g=groups.get(p.profileId)||[];g.push(r);groups.set(p.profileId,g);
  }
  // One profile is one model. Several declared ids under one entry (or the backend plus a declared id) must not
  // be pooled into one sample: if the rows of a profile in this group name more than one effective model, the
  // profile is left unmeasured here, not summarised over a mix. evidenceReport shows such profiles.
  return Object.fromEntries([...groups].filter(([,rs])=>new Set(rs.map(r=>r.effective.model)).size===1).map(([id,rs])=>{
    const successes=rs.filter(r=>r.verification.passed).length;
    const costs=rs.map(r=>r.costUsd);const times=rs.map(r=>r.durationMs);
    const fullCosts=costs.every(x=>typeof x==='number'&&Number.isFinite(x)&&x>=0);
    const fullTimes=times.every(x=>typeof x==='number'&&Number.isFinite(x)&&x>0);
    return [id,{n:rs.length,successes,successRate:successes/rs.length,successLower:wilsonLower(successes,rs.length),
      meanCostUsd:fullCosts?costs.reduce((a,b)=>a+b,0)/rs.length:null,
      meanDurationMs:fullTimes?times.reduce((a,b)=>a+b,0)/rs.length:null,
      cohortHash:hash(rs.map(r=>r.taskId).sort()),effectiveModel:rs[0].effective.model,source:'independent-validator-observations'}];
  }));
}
export function optimizeCandidates(candidates,evidence,policy) {
  if(!candidates.length)return {pool:[],baseline:null,basis:'no_eligible_profile',evidence};
  const baseline=candidates[0];
  const baseEvidence=evidence[baseline.profileId];
  const matchedBaseline=baseEvidence&&baseEvidence.n>=policy.minimumSamples;
  let measured=candidates.filter(p=>{
    const e=evidence[p.profileId];return matchedBaseline&&e&&e.cohortHash&&e.cohortHash===baseEvidence.cohortHash&&e.n>=policy.minimumSamples&&e.successLower>=policy.qualityFloor&&
      e.meanCostUsd!==null&&e.meanDurationMs!==null;
  });
  if(measured.length) {
    const base=evidence[baseline.profileId];
    if(base&&base.n>=policy.minimumSamples)measured=measured.filter(p=>evidence[p.profileId].successLower>=base.successLower-policy.nonInferiorityTolerance);
  }
  if(!measured.length)return {pool:candidates.slice(0,policy.maxCandidates),baseline,basis:'policy_prior_not_measured',evidence};
  // Normalize empirical measurements across eligible profiles, not across model effort labels.
  const maxCost=Math.max(...measured.map(p=>evidence[p.profileId].meanCostUsd),1e-9);
  const maxTime=Math.max(...measured.map(p=>evidence[p.profileId].meanDurationMs),1);
  const weights=policy.objective==='latency'?{cost:.2,time:.8}:policy.objective==='cost'?{cost:.8,time:.2}:{cost:.5,time:.5};
  measured=measured.map(p=>({...p,measuredObjective:weights.cost*evidence[p.profileId].meanCostUsd/maxCost+weights.time*evidence[p.profileId].meanDurationMs/maxTime}));
  measured.sort((a,b)=>a.measuredObjective-b.measuredObjective||a.policyDistance-b.policyDistance);
  return {pool:measured.filter(p=>p.measuredObjective<=measured[0].measuredObjective+policy.objectiveSlack).slice(0,policy.maxCandidates),
    baseline:measured[0],basis:'observed_quality_gated',evidence};
}
