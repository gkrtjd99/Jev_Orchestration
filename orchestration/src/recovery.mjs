/**
 * Bounded retry guidance for the exact same task, never a worker execution loop.
 * After an implementation failure the next attempt goes ONE TIER UP: a larger model, not more effort on the
 * model that just failed. More effort on the same model is offered only when no higher tier can take the role
 * (the task already ran at the top tier, or the registry has no higher entry for this role).
 */
import {SLOTS,INTENTS,profileCatalog} from './catalog.mjs';
export function recoveryCandidates(candidates,retry,config,runtime){
  if(!retry||!retry.count)return {candidates,action:'none'};
  if(['context','design'].includes(retry.category))return {candidates:[],deferred:true,action:'gather_context_or_replan'};
  if(retry.category!=='implementation')return {candidates,action:'keep_profile_for_non_implementation_failure'};
  if(retry.count>config.optimization.maxRetryEscalations)return {candidates:[],deferred:true,action:'retry_escalation_budget_exhausted'};
  const previous=profileCatalog(config.registry,runtime).find(p=>p.profileId===retry.profileId);
  if(!previous)return {candidates:[],deferred:true,action:'unknown_previous_profile'};
  const level=p=>Math.max(...p.intents.map(i=>INTENTS.indexOf(i)));
  const sameModel=candidates.filter(p=>p.modelKey===previous.modelKey&&level(p)>level(previous));
  sameModel.sort((a,b)=>level(a)-level(b)||a.policyDistance-b.policyDistance);
  const higher=candidates.filter(p=>SLOTS.indexOf(p.slot)>SLOTS.indexOf(previous.slot));
  higher.sort((a,b)=>SLOTS.indexOf(a.slot)-SLOTS.indexOf(b.slot)||a.policyDistance-b.policyDistance);
  if(higher.length){
    const next=SLOTS.indexOf(higher[0].slot);
    return {candidates:higher.filter(p=>SLOTS.indexOf(p.slot)===next),action:'escalate_to_next_tier'};
  }
  if(sameModel.length)return {candidates:sameModel,action:'more_effort_no_higher_tier'};
  return {candidates:[],deferred:true,action:'no_supported_escalation_remaining'};
}
