/**
 * Bounded retry guidance for the exact same task, never a worker execution loop.
 * After an implementation failure the next attempt climbs ONE step: the next effort on the model that just
 * failed while its ladder has one (catalog.mjs), and the next model tier at its starting effort once it has
 * not. A model declared with a single effort (the micro tier) therefore goes straight to the next model.
 * A first attempt always uses a starting effort.
 */
import {SLOTS,profileCatalog} from './catalog.mjs';
export function recoveryCandidates(candidates,retry,config,runtime){
  if(!retry||!retry.count)return {candidates:candidates.filter(p=>p.start),action:'none'};
  if(['context','design'].includes(retry.category))return {candidates:[],deferred:true,action:'gather_context_or_replan'};
  if(retry.category!=='implementation')return {candidates:candidates.filter(p=>p.start),action:'keep_profile_for_non_implementation_failure'};
  if(retry.count>config.optimization.maxRetryEscalations)return {candidates:[],deferred:true,action:'retry_escalation_budget_exhausted'};
  const previous=profileCatalog(config.registry,runtime).find(p=>p.profileId===retry.profileId);
  if(!previous)return {candidates:[],deferred:true,action:'unknown_previous_profile'};
  const sameModel=candidates.filter(p=>p.modelKey===previous.modelKey&&p.rung>previous.rung).sort((a,b)=>a.rung-b.rung);
  if(sameModel.length)return {candidates:[sameModel[0]],action:'more_effort_same_model'};
  const higher=candidates.filter(p=>p.start&&SLOTS.indexOf(p.slot)>SLOTS.indexOf(previous.slot));
  higher.sort((a,b)=>SLOTS.indexOf(a.slot)-SLOTS.indexOf(b.slot)||a.policyDistance-b.policyDistance);
  if(higher.length){
    const next=SLOTS.indexOf(higher[0].slot);
    return {candidates:higher.filter(p=>SLOTS.indexOf(p.slot)===next),action:'escalate_to_next_tier'};
  }
  return {candidates:[],deferred:true,action:'no_supported_escalation_remaining'};
}
