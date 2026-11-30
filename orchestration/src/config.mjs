import fs from 'node:fs/promises';
import {safetyDefaults,applySafetyEnvironment,validateSafety,readPrivateEnv} from './safety.mjs';
import path from 'node:path';
import { assert, object, within, readJSON } from './util.mjs';
import { defaultRegistry, validateRegistry, applyModelEnvironment, SLOTS } from './catalog.mjs';
import { kernelDefaults, mergeKernel, validateKernel, MODES, PROVIDERS } from './kernel/kernel.mjs';
import { RETRIEVAL_MODES, skillRequests } from './kernel/skills.mjs';
import { OPENAI_TIMEOUT_MIN_MS, OPENAI_TIMEOUT_MAX_MS } from './kernel/judges.mjs';
import { validateAdaptive, adaptiveSettings, adaptiveDefaults } from './observed.mjs';
export function defaults(home) {
  return {
    schema: 4, mode: 'shadow', safety:safetyDefaults(), enabledRuntimes: ['claude','codex'],
    allowedProjects: [], stateDir: path.join(home,'.local','state','jev-hooks'),
    endpoint: 'https://api.typesafe.ai', model: 'jev-latest', timeoutMs:1200, cacheTtlMs:120000,
    failureMode:'native', minimumConfidence:0.55, readAdvice:false, classifyFailures:true,
    requiredDocuments:[], maxDocuments:20, maxTaskChars:6000, maxContextChars:3500,
    nativeProfiles:true, customAgents:'preserve',
    registry:defaultRegistry(), installedProfiles:{claude:{},codex:{}},
    optimization:{objective:'balanced',adaptive:adaptiveDefaults(),keepNativeFrom:'standard',raiseOnUncertainty:false,jevSelectProfile:false,maxCandidates:8,selectionConfidence:.65,selectionMargin:.15,
      routeDeadlineMs:3000,maxRetryEscalations:3,minimumSamples:30,qualityFloor:.85,nonInferiorityTolerance:.02,objectiveSlack:.08,
      evidenceTtlDays:30,requiredContextTokens:null,evaluationContext:'native-default-unvalidated',requireConfirmedAvailability:true},
    circuit:{failureThreshold:3,cooldownMs:60000,maxRequestsPerSession:100},
    kernel:kernelDefaults(),
  };
}
export function parseEnv(text) {
  const out={};
  for (const raw of text.split(/\r?\n/)) {
    const line=raw.trim(); if (!line || line.startsWith('#')) continue;
    const m=line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/); assert(m,'INVALID_ENV_LINE');
    let v=m[2].trim();
    if (v.startsWith('"') || v.startsWith("'")) { assert(v.endsWith(v[0]) && v.length>=2,'INVALID_ENV_QUOTE'); v=v.slice(1,-1); }
    assert(!/[\x00\r\n]/.test(v),'INVALID_ENV_VALUE');
    assert(!Object.hasOwn(out,m[1]),'DUPLICATE_ENV_KEY');
    assert(!v.includes('$(')&&!v.includes('${')&&!v.includes('`'),'SHELL_EXPANSION_NOT_SUPPORTED');out[m[1]]=v;
  }
  return out;
}
export function validateConfig(c) {
  assert(c.schema===4,'CONFIG_SCHEMA_UNSUPPORTED');
  assert(['active','advisory','shadow','off','controller'].includes(c.mode),'INVALID_MODE');
  assert(['native','block'].includes(c.failureMode),'INVALID_FAILURE_MODE');
  assert(c.customAgents==='preserve','CUSTOM_AGENT_OVERRIDE_NOT_SUPPORTED');
  assert(Array.isArray(c.enabledRuntimes) && c.enabledRuntimes.length && c.enabledRuntimes.every(x=>['claude','codex'].includes(x)),'INVALID_RUNTIMES');
  assert(Array.isArray(c.allowedProjects)&&c.allowedProjects.every(x=>typeof x==='string'&&path.isAbsolute(x)),'ABSOLUTE_PROJECTS_REQUIRED');
  assert(typeof c.stateDir==='string'&&path.isAbsolute(c.stateDir),'ABSOLUTE_STATE_REQUIRED');
  for (const [key,min,max] of [['timeoutMs',50,5000],['cacheTtlMs',0,600000],['maxDocuments',1,32],['maxTaskChars',100,10000],['maxContextChars',300,6000]])
    assert(Number.isInteger(c[key])&&c[key]>=min&&c[key]<=max,`INVALID_${key}`);
  assert(typeof c.minimumConfidence==='number'&&c.minimumConfidence>=0&&c.minimumConfidence<=1,'INVALID_CONFIDENCE');
  for(const k of ['readAdvice','classifyFailures','nativeProfiles']) assert(typeof c[k]==='boolean',`INVALID_${k}`);
  assert(Array.isArray(c.requiredDocuments)&&c.requiredDocuments.length<=8&&c.requiredDocuments.every(x=>typeof x==='string'&&!path.isAbsolute(x)&&!x.split(/[\\/]/).includes('..')),'INVALID_REQUIRED_DOCUMENTS');
  const u=new URL(c.endpoint);
  assert(u.protocol==='https:' || (c.allowLoopback===true&&u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)), 'HTTPS_ENDPOINT_REQUIRED');
  assert(!u.username&&!u.password&&!u.search&&!u.hash,'INVALID_ENDPOINT');
  assert(typeof c.model==='string'&&/^[A-Za-z0-9_.-]{1,100}$/.test(c.model),'INVALID_JEV_MODEL');
  validateRegistry(c.registry);validateSafety(c);
  const o=c.optimization;
  assert(object(o),'INVALID_OPTIMIZATION');
  assert(o.requiredContextTokens===null||(Number.isInteger(o.requiredContextTokens)&&o.requiredContextTokens>0),'INVALID_CONTEXT_REQUIREMENT');
  assert(object(o)&&['cost','latency','balanced'].includes(o.objective),'INVALID_OPTIMIZATION_OBJECTIVE');
  for(const [k,min,max] of [['maxRetryEscalations',0,3],['maxCandidates',1,16],['minimumSamples',5,10000],['routeDeadlineMs',200,5500],['evidenceTtlDays',1,365]])
    assert(Number.isInteger(o[k])&&o[k]>=min&&o[k]<=max,`INVALID_OPTIMIZATION_${k}`);
  for(const k of ['selectionConfidence','selectionMargin','qualityFloor','nonInferiorityTolerance','objectiveSlack'])
    assert(typeof o[k]==='number'&&Number.isFinite(o[k])&&o[k]>=0&&o[k]<=1,`INVALID_OPTIMIZATION_${k}`);
  assert(typeof o.jevSelectProfile==='boolean'&&typeof o.requireConfirmedAvailability==='boolean','INVALID_OPTIMIZATION_SWITCH');
  // Both are optional so that a config written before they existed stays valid.
  assert(o.keepNativeFrom==null||SLOTS.includes(o.keepNativeFrom),'INVALID_OPTIMIZATION_keepNativeFrom');
  assert(o.raiseOnUncertainty===undefined||typeof o.raiseOnUncertainty==='boolean','INVALID_OPTIMIZATION_raiseOnUncertainty');
  validateAdaptive(o.adaptive);
  assert(typeof o.evaluationContext==='string'&&o.evaluationContext.length>0&&o.evaluationContext.length<=200,'INVALID_EVALUATION_CONTEXT');
  assert(object(c.installedProfiles),'INSTALLED_PROFILE_REGISTRY_REQUIRED');
  assert(object(c.circuit)&&Number.isInteger(c.circuit.failureThreshold)&&c.circuit.failureThreshold>=1&&c.circuit.failureThreshold<=10,'INVALID_CIRCUIT');
  assert(Number.isInteger(c.circuit.cooldownMs)&&c.circuit.cooldownMs>=1000&&c.circuit.cooldownMs<=3600000,'INVALID_CIRCUIT_COOLDOWN');
  assert(Number.isInteger(c.circuit.maxRequestsPerSession)&&c.circuit.maxRequestsPerSession>=1&&c.circuit.maxRequestsPerSession<=10000,'INVALID_REQUEST_CAP');
  validateKernel(c.kernel);
  // A wide skills decision spends several requests of the per-session auxiliary cap at once. With a wide
  // mode switched on, the cap must leave room for at least four such delegations, so that one delegation
  // can never use up the budget supervisor.outcome and later delegations depend on.
  // 'full' is the shipped default, so the check applies only while delegation.skills is not off: an
  // install that never routes skills keeps loading with any request cap, as it did before the default changed.
  // JEV_SKILLS_MODE and JEV_SKILLS_RETRIEVAL are applied before this runs, so env overrides are covered.
  assert(c.kernel.points['delegation.skills'].mode==='off'||c.kernel.skills.retrieval==='lexical'||skillRequests(c.kernel.skills)*4<=c.circuit.maxRequestsPerSession,'INVALID_KERNEL_SKILLS_FANOUT_CAP');
  return c;
}

const KERNEL_MODE_ENV = { JEV_SKILLS_MODE: 'delegation.skills', JEV_SUPERVISOR_MODE: 'supervisor.outcome' };
const KERNEL_JUDGE_ENV = {
  JEV_SKILLS_JUDGES: ['delegation.skills'],
  JEV_SUPERVISOR_JUDGES: ['supervisor.outcome'],
  JEV_DECISION_JUDGES: ['delegation.classify', 'delegation.profile', 'failure.classify', 'read.advice'],
};
// Without these an env-only chain such as JEV_SKILLS_JUDGES=local,jev never escalates: escalateBelow defaults to 0.
const KERNEL_ESCALATE_ENV = {
  JEV_SKILLS_ESCALATE_BELOW: ['delegation.skills'],
  JEV_SUPERVISOR_ESCALATE_BELOW: ['supervisor.outcome'],
  JEV_DECISION_ESCALATE_BELOW: ['delegation.classify', 'delegation.profile', 'failure.classify', 'read.advice'],
};
/** True when the stored config itself names a candidate retrieval mode (before defaults are merged in). */
export const storedSkillsRetrieval = c => object(c?.kernel?.skills) && Object.hasOwn(c.kernel.skills, 'retrieval');
/**
 * Upgrade path for a config written before kernel.skills.retrieval existed. Its retrieval used to be the
 * single-request 'lexical' behaviour; the merged default is now the wide 'full'. When such a config routes
 * skills with a request cap that the wide default cannot satisfy (INVALID_KERNEL_SKILLS_FANOUT_CAP), it keeps
 * the behaviour it had instead of failing to load. Nothing changes when the mode was stored or set by env:
 * an explicit wide mode with a cap that is too small is still rejected by validateConfig.
 * `explicit` is true when the stored config or the environment named the mode. Call after mergeKernel.
 */
export function keepLegacyRetrieval(c, explicit) {
  const k = c.kernel;
  if (explicit || !object(k?.skills) || k.skills.retrieval === 'lexical' || !object(k.points?.['delegation.skills'])
    || k.points['delegation.skills'].mode === 'off' || !Number.isInteger(c.circuit?.maxRequestsPerSession)) return false;
  let requests;
  try { requests = skillRequests(k.skills); } catch { return false; }
  if (!Number.isFinite(requests) || requests * 4 <= c.circuit.maxRequestsPerSession) return false;
  k.skills.retrieval = 'lexical';
  return true;
}
/**
 * Kernel overrides from the private .env or process env. Keys never enter the config.
 * `storedRetrieval` is passed by a caller that merged the kernel defaults before calling (the installer).
 */
export function applyKernelEnvironment(c, get, { storedRetrieval = storedSkillsRetrieval(c) } = {}) {
  c.kernel = mergeKernel(c.kernel);
  const k = c.kernel;
  const read = key => { const v = get(key); return v === undefined || v === '' ? null : v; };
  const flag = key => {
    const v = read(key);
    if (v === null) return null;
    assert(v === 'true' || v === 'false', 'INVALID_' + key);
    return v === 'true';
  };
  // A malformed point is left for validateKernel to reject with its own code.
  const points = ids => ids.map(id => k.points?.[id]).filter(object);
  for (const [key, id] of Object.entries(KERNEL_MODE_ENV)) {
    const v = read(key);
    if (v === null) continue;
    assert(MODES.includes(v), 'INVALID_' + key);
    for (const point of points([id])) point.mode = v;
  }
  for (const [key, ids] of Object.entries(KERNEL_JUDGE_ENV)) {
    const v = read(key);
    if (v === null) continue;
    const judges = v.split(',').map(x => x.trim());
    assert(judges.length >= 1 && judges.length <= PROVIDERS.length && judges.every(j => PROVIDERS.includes(j))
      && new Set(judges).size === judges.length, 'INVALID_' + key);
    for (const point of points(ids)) point.judges = [...judges];
  }
  for (const [key, ids] of Object.entries(KERNEL_ESCALATE_ENV)) {
    const v = read(key);
    if (v === null) continue;
    // Plain decimals in [0, 1] only: Number('') or Number('1e-1') must not slip through.
    assert(/^(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/.test(v), 'INVALID_' + key);
    for (const point of points(ids)) point.escalateBelow = Number(v);
  }
  const dirs = read('JEV_SKILL_DIRS');
  if (dirs !== null && object(k.skills)) {
    const list = dirs.split(path.delimiter).map(x => x.trim()).filter(Boolean);
    assert(list.length >= 1 && list.length <= 8 && list.every(d => path.isAbsolute(d)), 'INVALID_JEV_SKILL_DIRS');
    k.skills.dirs = list;
  }
  // Candidate retrieval for delegation.skills. Format and range are checked here so a bad value fails
  // with the variable's own name; validateKernel still checks the combined config afterwards.
  const retrieval = read('JEV_SKILLS_RETRIEVAL');
  if (retrieval !== null) {
    assert(RETRIEVAL_MODES.includes(retrieval), 'INVALID_JEV_SKILLS_RETRIEVAL');
    if (object(k.skills)) k.skills.retrieval = retrieval;
  }
  const coverage = read('JEV_SKILLS_MIN_COVERAGE');
  if (coverage !== null) {
    assert(/^(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/.test(coverage), 'INVALID_JEV_SKILLS_MIN_COVERAGE');
    if (object(k.skills)) k.skills.minCoverage = Number(coverage);
  }
  for (const [key, field, min, max] of [['JEV_SKILLS_MAX_JUDGED', 'maxJudged', 1, 400], ['JEV_SKILLS_CHUNK', 'chunk', 4, 64]]) {
    const v = read(key);
    if (v === null) continue;
    // Digits only: Number('') or Number('1e2') must not slip through.
    assert(/^\d{1,3}$/.test(v) && Number(v) >= min && Number(v) <= max, 'INVALID_' + key);
    if (object(k.skills)) k.skills[field] = Number(v);
  }
  const openai = object(k.providers?.openai) ? k.providers.openai : null;
  const approved = flag('JEV_OPENAI_DECISIONS_APPROVED');
  if (approved !== null && openai) openai.approved = approved;
  const model = read('JEV_OPENAI_DECISIONS_MODEL');
  if (model !== null) {
    assert(/^[A-Za-z0-9_.-]{1,100}$/.test(model), 'INVALID_JEV_OPENAI_DECISIONS_MODEL');
    if (openai) openai.model = model;
  }
  const timeout = read('JEV_OPENAI_DECISIONS_TIMEOUT_MS');
  if (timeout !== null) {
    // Digits only: Number('') or Number('1e3') must not slip through as a timeout.
    assert(/^\d{1,5}$/.test(timeout) && Number(timeout) >= OPENAI_TIMEOUT_MIN_MS && Number(timeout) <= OPENAI_TIMEOUT_MAX_MS,
      'INVALID_JEV_OPENAI_DECISIONS_TIMEOUT_MS');
    if (openai) openai.timeoutMs = Number(timeout);
  }
  const log = flag('JEV_DECISION_LOG');
  if (log !== null) k.log = log;
  // After every override: the point mode, maxJudged and chunk set by env count for the check.
  keepLegacyRetrieval(c, storedRetrieval || retrieval !== null);
}
export async function loadConfig(file, env=process.env) {
  assert(typeof file==='string'&&path.isAbsolute(file),'ABSOLUTE_CONFIG_REQUIRED');
  const c=await readJSON(file); assert(object(c),'INVALID_CONFIG');c.safety={...safetyDefaults(),...c.safety};
  const envPath=path.join(path.dirname(file),'.env');
  let disk={};
  try { assert(!(await fs.lstat(envPath)).isSymbolicLink(),'ENV_SYMLINK'); disk=parseEnv(await readPrivateEnv(envPath)); }
  catch(e){if(e.code!=='ENOENT')throw e;}
  const get=k=>env[k]?.trim()||disk[k]?.trim();
  applySafetyEnvironment(c,get);
  if(get('JEV_MODE'))c.mode=get('JEV_MODE');
  if(get('JEV_MODEL'))c.model=get('JEV_MODEL');
  if(get('JEV_TIMEOUT_MS'))c.timeoutMs=Number(get('JEV_TIMEOUT_MS'));
  if(get('TYPESAFE_BASE_URL'))c.endpoint=get('TYPESAFE_BASE_URL');
  if(get('JEV_READ_ADVICE')) {assert(['true','false'].includes(get('JEV_READ_ADVICE')),'INVALID_READ_ADVICE');c.readAdvice=get('JEV_READ_ADVICE')==='true';}
  applyModelEnvironment(c,new Proxy({}, {get:(_,key)=>get(key)}));
  applyKernelEnvironment(c,get);
  if(get('JEV_ADAPTIVE_MODE'))c.optimization.adaptive={...adaptiveSettings(c),mode:get('JEV_ADAPTIVE_MODE')};
  if(get('JEV_KEEP_NATIVE_FROM'))c.optimization.keepNativeFrom=get('JEV_KEEP_NATIVE_FROM')==='off'?null:get('JEV_KEEP_NATIVE_FROM');
  if(get('JEV_RAISE_ON_UNCERTAINTY')){assert(['true','false'].includes(get('JEV_RAISE_ON_UNCERTAINTY')),'INVALID_OPTIMIZATION_raiseOnUncertainty');c.optimization.raiseOnUncertainty=get('JEV_RAISE_ON_UNCERTAINTY')==='true';}
  if(get('JEV_OBJECTIVE'))c.optimization.objective=get('JEV_OBJECTIVE');
  if(get('JEV_EVALUATION_CONTEXT'))c.optimization.evaluationContext=get('JEV_EVALUATION_CONTEXT');
  validateConfig(c);
  const runtimeEnv={...env};
  for(const key of ['JEV_CONTROLLER_CRITIQUE','JEV_OTEL_ENABLED','JEV_OTEL_ENDPOINT','JEV_OTEL_PROJECT_ID','JEV_OTEL_INGEST_TOKEN',
    'OTEL_RESOURCE_ATTRIBUTES','OTEL_EXPORTER_OTLP_HEADERS','OPENAI_API_KEY'])if(get(key))runtimeEnv[key]=get(key);
  // The key in the private .env wins over the ambient one. That file is what the installer wrote and the doctor
  // checks; a hook inherits whatever shell or app started the session, and a stale exported key there turned
  // every routed delegation of such a session into HTTP 401. The ambient key is used only when the file has none.
  return {config:c,apiKey:disk.TYPESAFE_API_KEY?.trim()||env.TYPESAFE_API_KEY?.trim()||'',runtimeEnv};
}
export async function projectFor(config,cwd) {
  if(typeof cwd!=='string'||!path.isAbsolute(cwd))return null;
  let real;try{real=await fs.realpath(cwd);}catch{return null;}
  const roots=[];
  for(const p of config.allowedProjects){try{const root=await fs.realpath(p);if(within(root,real))roots.push(root);}catch{}}
  return roots.sort((a,b)=>b.length-a.length)[0]||null;
}
