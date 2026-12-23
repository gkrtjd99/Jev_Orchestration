/** Model capabilities are explicit declarations, never inferred from marketing names. */
import { assert, object, hash } from './util.mjs';
export const SLOTS = ['micro', 'light', 'standard', 'strategic'];
export const ROLES = ['plan', 'research', 'documentation', 'implement', 'review'];
export const INTENTS = ['brief', 'balanced', 'deep', 'exhaustive'];
export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const idPattern = /^[A-Za-z0-9_./:[\]-]{1,160}$/;
/**
 * `resolvesTo` (optional, per model entry): the concrete model ids the USER has confirmed the host reports when
 * it runs this entry (a registry may name a Claude model by the alias the subagent frontmatter takes, while
 * the host records the id it resolved the alias to). It is a declaration, never a pattern: no wildcard, no
 * prefix, nothing learned from a transcript. Its only use is to accept imported evaluation evidence whose
 * effective model is one of these ids (src/feedback.mjs); it never changes what is requested from the host.
 */
export const RESOLVED_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,79}$/;
export const MAX_RESOLVED_IDS = 8;
/** A model id as a host may report it (the registry's own id pattern). Used to keep free text out of state. */
export const isModelId = x => typeof x === 'string' && idPattern.test(x);
/** The roles whose profiles are read-only: a Claude profile gets the tools Read, Grep, Glob, WebSearch and WebFetch only,
 * a Codex profile sandbox_mode "read-only" (profiles.mjs). */
export const READONLY_ROLES = ['plan', 'research', 'review'];
const roles = {micro:['research'], light:['research','documentation','implement'], standard:['research','documentation','implement','review'], strategic:['plan','implement','review']};

export function defaultRegistry() {
  const models = [];
  for (const runtime of ['claude','codex']) for (const slot of SLOTS) {
    // The ids are the ones that ran in the cell experiment (qa/kernel/cell-exp, stage 1, 2026-11-27).
    const model = runtime === 'claude'
      ? {micro:'claude-haiku-5-5',light:'claude-sonnet-5-5',standard:'claude-opus-5-5',strategic:'claude-fable-5-2'}[slot]
      : {micro:'gpt-6-luna',light:'gpt-6.1-terra',standard:'gpt-6.2-sol',strategic:'gpt-6.2-astra'}[slot];
    // One starting effort per model, then the efforts a failed attempt climbs on that same model, in order
    // (the intent names are the rungs: brief is where every delegation starts). Decided 2026-11-27:
    //   micro      full effort or not at all; a failure moves to the next model (Luna max, Haiku xhigh: the
    //              highest effort that was measured for Haiku)
    //   light      Terra: xhigh, then max, then the next model (ultra removed 2026-11-29: in both task sets it
    //              scored below max). Sonnet: high, then xhigh, then max (lowered 2026-11-29: the real-session
    //              comparison of 2026-11-28 that showed a saving ran Sonnet from high)
    //   standard   high, then xhigh
    //   strategic  medium, then high, then xhigh
    const effortByIntent = slot === 'micro' ? {brief:runtime === 'codex' ? 'max' : 'xhigh'}
      : slot === 'light' ? (runtime === 'codex' ? {brief:'xhigh',balanced:'max'} : {brief:'high',balanced:'xhigh',deep:'max'})
      : slot === 'standard' ? {brief:'high',balanced:'xhigh'}
      : {brief:'medium',balanced:'high',deep:'xhigh'};
    models.push({id:`${runtime}-${slot}`,runtime,slot,model,backend:model,enabled:true,
      availability:'declared',capabilitySource:'effort-ladder-2026-11-27',
      supportedEfforts:[...new Set(Object.values(effortByIntent))],effortByIntent,
      roles:roles[slot],contextTokens:null,price:null});
  }
  return {schema:1,revision:'effort-ladder-2026-11-27',models};
}
export function validateRegistry(r) {
  assert(object(r) && r.schema===1 && typeof r.revision==='string','INVALID_REGISTRY');
  assert(Array.isArray(r.models)&&r.models.length>0&&r.models.length<=24,'INVALID_MODEL_CATALOG');
  const ids=new Set();
  for (const m of r.models) {
    assert(object(m)&&typeof m.id==='string'&&/^[a-z0-9-]{1,48}$/.test(m.id)&&!ids.has(m.id),'INVALID_OR_DUPLICATE_MODEL_ID'); ids.add(m.id);
    assert(['claude','codex'].includes(m.runtime)&&SLOTS.includes(m.slot),'INVALID_MODEL_SLOT');
    assert(typeof m.model==='string'&&typeof m.backend==='string'&&idPattern.test(m.model)&&idPattern.test(m.backend),'INVALID_MODEL_ID');
    assert(typeof m.enabled==='boolean'&&['declared','confirmed','unavailable'].includes(m.availability),'INVALID_AVAILABILITY');
    assert(typeof m.capabilitySource==='string'&&m.capabilitySource.length>0,'CAPABILITY_SOURCE_REQUIRED');
    assert(Array.isArray(m.supportedEfforts)&&m.supportedEfforts.length>0&&m.supportedEfforts.every(e=>e===null||EFFORTS.includes(e)),'INVALID_SUPPORTED_EFFORTS');
    assert(object(m.effortByIntent)&&Object.keys(m.effortByIntent).length>0,'INTENT_MAPPING_REQUIRED');
    for (const [intent,e] of Object.entries(m.effortByIntent)) {
      assert(INTENTS.includes(intent)&&m.supportedEfforts.includes(e),'UNSUPPORTED_EFFORT_MAPPING');
      if(m.runtime==='claude')assert(e===null||['low','medium','high','xhigh','max'].includes(e),'EFFORT_NOT_SUPPORTED_BY_CLAUDE_FRONTMATTER');
    }
    assert(Array.isArray(m.roles)&&m.roles.length>0&&m.roles.every(x=>ROLES.includes(x)),'INVALID_MODEL_ROLES');
    assert(m.contextTokens===null||(Number.isInteger(m.contextTokens)&&m.contextTokens>0),'INVALID_CONTEXT_LIMIT');
    assert(m.price===null||object(m.price),'INVALID_PRICE_METADATA');
    // Price records, if supplied, must have a provenance and are never fabricated by Jev.
    if(m.price!==null)assert(typeof m.price.source==='string'&&typeof m.price.checkedAt==='string','PRICE_PROVENANCE_REQUIRED');
    // Absent is the only way to declare nothing: null, an empty list or a single string are refused.
    if(Object.hasOwn(m,'resolvesTo')) {
      const list=m.resolvesTo;
      assert(Array.isArray(list)&&list.length>=1&&list.length<=MAX_RESOLVED_IDS&&list.every(x=>typeof x==='string'&&RESOLVED_MODEL_ID.test(x)),'INVALID_RESOLVES_TO');
      assert(new Set(list).size===list.length,'DUPLICATE_RESOLVED_MODEL_ID');
    }
  }
  // Second pass, after every entry is known, so the result does not depend on entry order.
  // A model id belongs to a backend when an entry with that backend IS it (its backend or its model name) or
  // declares it. One id under two DIFFERENT backends of a runtime would say that one model is two models, and a
  // run of one could then be accepted as evidence for a profile of the other - the most direct form being an
  // entry that declares another entry's backend. Two entries with the same backend (one model in two slots) may
  // share an id; an id equal to the entry's own backend is redundant and harmless. Ids are compared as exact
  // strings, as everywhere else: 'X1' and 'x1' are two ids.
  const owners={claude:new Map(),codex:new Map()};
  const own=(runtime,id,backend)=>{const set=owners[runtime].get(id)??new Set();set.add(backend);owners[runtime].set(id,set);};
  for(const m of r.models){own(m.runtime,m.backend,m.backend);own(m.runtime,m.model,m.backend);for(const id of m.resolvesTo??[])own(m.runtime,id,m.backend);}
  for(const m of r.models)for(const id of m.resolvesTo??[])
    assert([...owners[m.runtime].get(id)].every(backend=>backend===m.backend),'RESOLVED_MODEL_ID_DECLARED_FOR_ANOTHER_BACKEND');
  return r;
}
export const registryFingerprint = r => hash(r);
/**
 * What ties stored evidence and an installed profile to a profile definition. The whole model entry is hashed,
 * so a declared `resolvesTo` is part of it: adding, changing or removing a declared id gives a new fingerprint,
 * and evidence imported under the old one is no longer counted. The list is hashed as a set (sorted), and an
 * entry WITHOUT the field hashes exactly as it did before the field existed. The profile id (the file name of
 * the installed profile) never depends on it.
 */
const profileFingerprint=(m,role,effort)=>hash({model:Object.hasOwn(m,'resolvesTo')?{...m,resolvesTo:[...m.resolvesTo].sort()}:m,role,effort});
export function profileCatalog(registry,runtime) {
  validateRegistry(registry);
  const profiles=[];
  for(const m of registry.models.filter(m=>m.runtime===runtime&&m.enabled&&m.availability!=='unavailable')) {
    for(const role of m.roles) {
      // Two intents may deliberately request the same setting. Keep one physical profile.
      const variants=new Map();
      for(const [intent,effort] of Object.entries(m.effortByIntent)) {
        const key=effort??'default';const old=variants.get(key)||{intents:[],effort};
        old.intents.push(intent);variants.set(key,old);
      }
      for(const {intents,effort} of variants.values()) {
        const signature=hash({runtime,model:m.model,backend:m.backend,role,effort}).slice(0,10);
        const profileId=`jev4_${role}_${m.slot}_${effort??'default'}_${signature}`;
        const readonly=READONLY_ROLES.includes(role);
        // A read-only Claude profile has a twin with the tools (toolsTwin / toolsOf): the same model, effort, role and
        // fingerprint, only without the tool restriction. router.mjs keepTools swaps to it when the work has to run
        // commands or write files. The twin is never a candidate itself (optimizer.mjs eligibleProfiles), so ladders,
        // tiers and statistics stay those of the read-only profile, and its evidence counts for that profile. The
        // micro tier has none: it is for read-only research only. Codex has none: its rewrite keeps agent_type, so a
        // profile's sandbox is never applied there (adapters.mjs rewrite).
        const twin=runtime==='claude'&&readonly&&m.slot!=='micro'
          ?`jev4_${role}_${m.slot}_${effort??'default'}_tools_${hash({runtime,model:m.model,backend:m.backend,role,effort,tools:true}).slice(0,10)}`:null;
        const base={profileId,runtime,role,slot:m.slot,model:m.model,backend:m.backend,
          effort,intents,rung:Math.min(...intents.map(i=>INTENTS.indexOf(i))),modelKey:m.id,availability:m.availability,
          capabilitySource:m.capabilitySource,contextTokens:m.contextTokens,readonly,
          ...(Object.hasOwn(m,'resolvesTo')?{resolvesTo:[...m.resolvesTo].sort()}:{}),
          fingerprint:profileFingerprint(m,role,effort),...(twin?{toolsTwin:twin}:{})};
        profiles.push(base);
        if(twin){const {toolsTwin,...rest}=base;profiles.push({...rest,profileId:twin,readonly:false,toolsOf:profileId});}
      }
    }
  }
  // The rung of a profile on its model's effort ladder: 0 is the effort every delegation starts at, the next
  // ones are what a failed attempt climbs to. Numbered per model and role, in the order of the intents.
  const ladders=new Map();
  for(const p of profiles){const k=p.modelKey+'|'+p.role+(p.toolsOf?'|tools':'');ladders.set(k,[...(ladders.get(k)||[]),p]);}
  for(const ladder of ladders.values())ladder.sort((a,b)=>a.rung-b.rung).forEach((p,i)=>{p.rung=i;});
  assert(new Set(profiles.map(p=>p.profileId)).size===profiles.length,'DUPLICATE_EXECUTION_PROFILE');
  return profiles;
}
export function applyModelEnvironment(config,env) {
  for(const runtime of ['claude','codex']) for(const slot of SLOTS) {
    const prefix=`JEV_${runtime.toUpperCase()}_${slot.toUpperCase()}`;
    const requested=env[`${prefix}_MODEL`]?.trim();
    if(!requested)continue;
    let m=config.registry.models.find(x=>x.runtime===runtime&&x.slot===slot);
    assert(m,'MODEL_SLOT_REQUIRES_REGISTRY_ENTRY');
    if(requested!==m.model||env[`${prefix}_EFFORT_MAP`]||env[`${prefix}_BACKEND`]&&env[`${prefix}_BACKEND`]!==m.backend) {
      // An alias might point to a different provider. Require an explicit capability declaration.
      const mapping=env[`${prefix}_EFFORT_MAP`];
      assert(mapping,'MODEL_OVERRIDE_REQUIRES_EFFORT_MAP');
      const map=JSON.parse(mapping);assert(object(map),'INVALID_EFFORT_MAP');
      const backend=env[`${prefix}_BACKEND`]?.trim()||requested;
      // A declaration was made for the model it stood next to; it does not carry over to another one.
      if(requested!==m.model||backend!==m.backend)delete m.resolvesTo;
      m.model=requested;m.backend=backend;
      m.effortByIntent=map;m.supportedEfforts=[...new Set(Object.values(map))];
      m.capabilitySource='explicit-user-environment';m.availability='declared';
    }
  }
  validateRegistry(config.registry);
}
