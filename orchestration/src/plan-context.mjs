import fs from 'node:fs/promises';
import path from 'node:path';
import {assert, hash, object} from './util.mjs';
import {secretLike} from './safety.mjs';

// Plan steps. A step states what "done" means (`doneWhen`), so a report can be checked against it, and has
// a stable id, so a step that is delegated again is recognised even when its task text changed.
// A step may be split once into sub-steps (`parent`); a sub-step cannot be split again. A deeper tree spends
// more on handing work over than the small pieces save, so the depth is fixed, not configurable.
export const MAX_STEP_DEPTH=2;
const MAX_STEPS=16,MAX_GOALS=3,MAX_PLAN_BYTES=12288;
const STEP_ID=/^[a-z0-9][a-z0-9._-]{0,31}$/;
export const validStepId=id=>typeof id==='string'&&STEP_ID.test(id);
/** The step a delegation names with a line of its own: `JEV-STEP: <id>`. Null when there is no such line or more than one id. */
export function stepMarker(text){
  if(typeof text!=='string')return null;
  const ids=new Set([...text.matchAll(/^[ \t]*JEV-STEP:[ \t]*([a-z0-9][a-z0-9._-]{0,31})[ \t]*$/gm)].map(m=>m[1]));
  return ids.size===1?[...ids][0]:null;
}
/** What failures and retries of a step are filed under: the goal and the step id, not the task text or the plan revision. */
export const stepSignature=(goalHash,id)=>hash([goalHash||'','step',id]);
/**
 * What failures and retries of a delegation that names no step are filed under: its task text alone. Neither the
 * user's prompt nor the plan revision is part of it, so the same task handed out again after a later prompt
 * ("try that again") is still recognised as the next attempt.
 */
export const taskTextSignature=text=>hash(['task',text]);
/** The block appended to the worker's context for a step. */
export function stepGoalsText(step){
  return `Completion goals of step ${step.id} (from Main's plan). Report, for each goal, whether it is met and the evidence you observed:\n`
    +step.doneWhen.map((g,i)=>`${i+1}. ${g}`).join('\n');
}
function validSteps(steps){
  assert(Array.isArray(steps)&&steps.length>=1&&steps.length<=MAX_STEPS,'INVALID_PLAN_STEPS');
  const byId={};
  for(const s of steps){
    assert(object(s)&&Object.keys(s).every(k=>['id','task','doneWhen','parent'].includes(k)),'INVALID_PLAN_STEP');
    assert(validStepId(s.id)&&!Object.hasOwn(byId,s.id),'INVALID_PLAN_STEP_ID');
    assert(typeof s.task==='string'&&s.task.trim()&&s.task.length<=200,'INVALID_PLAN_STEP_TASK');
    assert(Array.isArray(s.doneWhen)&&s.doneWhen.length>=1&&s.doneWhen.length<=MAX_GOALS
      &&s.doneWhen.every(g=>typeof g==='string'&&g.trim()&&g.length<=200),'INVALID_PLAN_STEP_GOALS');
    assert(s.parent===undefined||validStepId(s.parent),'INVALID_PLAN_STEP_PARENT');
    byId[s.id]={id:s.id,task:s.task,doneWhen:[...s.doneWhen],parent:s.parent??null};
  }
  for(const s of Object.values(byId)){
    if(s.parent===null)continue;
    assert(s.parent!==s.id&&Object.hasOwn(byId,s.parent),'UNKNOWN_PLAN_STEP_PARENT');
    assert(byId[s.parent].parent===null,'PLAN_STEP_TOO_DEEP');
  }
  return byId;
}
// Only a deliberately written, goal-bound plan is eligible for external classification.
export async function planContext(project,goalHash,apiKey){
  const dir=path.join(project,'.jev');
  const file=path.join(dir,'routing-plan.json');
  let parent,stat;
  try{parent=await fs.lstat(dir);stat=await fs.lstat(file);}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
  assert(parent.isDirectory()&&!parent.isSymbolicLink()&&stat.isFile()&&!stat.isSymbolicLink(),'UNSAFE_PLAN_PATH');
  assert(stat.size<=MAX_PLAN_BYTES,'PLAN_TOO_LARGE');
  if(process.platform!=='win32'){
    assert((stat.mode&0o077)===0,'PLAN_REQUIRES_MODE_600');
    if(typeof process.getuid==='function')assert(stat.uid===process.getuid(),'PLAN_OWNER_MISMATCH');
  }
  const handle=await fs.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  let text;
  try{
    const opened=await handle.stat();
    assert(opened.isFile()&&opened.dev===stat.dev&&opened.ino===stat.ino&&opened.size<=MAX_PLAN_BYTES,'PLAN_CHANGED_DURING_READ');
    text=await handle.readFile('utf8');
  }finally{await handle.close();}
  const plan=JSON.parse(text);
  assert(object(plan)&&Object.keys(plan).every(k=>['schema','goalHash','summary','acceptance','delegations','steps'].includes(k)),'INVALID_PLAN');
  assert(plan.schema===1&&typeof goalHash==='string'&&/^[0-9a-f]{64}$/.test(goalHash)&&plan.goalHash===goalHash,'PLAN_GOAL_MISMATCH');
  assert(typeof plan.summary==='string'&&plan.summary.trim()&&plan.summary.length<=1200,'INVALID_PLAN_SUMMARY');
  assert(typeof plan.acceptance==='string'&&plan.acceptance.length<=600,'INVALID_PLAN_ACCEPTANCE');
  assert(Array.isArray(plan.delegations)&&plan.delegations.length<=8&&plan.delegations.every(x=>typeof x==='string'&&x.length>0&&x.length<=160),'INVALID_PLAN_DELEGATIONS');
  const steps=plan.steps===undefined?null:validSteps(plan.steps);
  assert(!secretLike(text,apiKey),'SECRET_GUARD');
  // `context` is what a judge sees when a delegation is classified; the steps are not part of it.
  return {revision:hash(text),context:{summary:plan.summary,acceptance:plan.acceptance,delegations:plan.delegations},steps};
}
