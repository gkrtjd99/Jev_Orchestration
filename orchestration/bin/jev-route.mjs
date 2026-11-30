#!/usr/bin/env node
// Jev assignments for the agent() calls of a Workflow script. It NEVER starts a worker.
import os from 'node:os';
import path from 'node:path';
import { options } from '../src/util.mjs';
import { loadConfig } from '../src/config.mjs';
import { readRouteInput, routeWorkflowTasks } from '../src/workflow-route.mjs';

const HELP=`Jev assignments for Workflow agent() calls (no worker is started)
usage:
  node bin/jev-route.mjs --session ID --input ABS_FILE [--config ABS_FILE] [--cwd ABS_DIR]

input JSON: {"tasks":[{"id":"lowercase letters, digits, -; max 32","description":"few words (optional)","prompt":"task text",
                       "agentType":"Explore|Plan|general-purpose|claude (optional: the built-in type the call was written with)"}]}
            1 to 32 tasks; one per agent() call site (for a loop, a representative prompt).
--session   the Claude session id the Workflow runs in (the hook's denial names it).
--config    installed hook config (default ~/.config/jev-hooks/config.json).
--cwd       a directory inside the allowed project (default: the current directory).

output: {"status":"OK"|"PARTIAL","results":[{"id","decision":"profile","agentType","model","effort"} |
          {"id","decision":"native","reason"} | {"id","decision":"blocked","reason"}]}
Write agentType into that call: agent(prompt, {agentType: '<name>'}), without model or effort. For native,
remove any Jev agentType from that call and add /* jev:native */ inside its options. blocked (PARTIAL) means routing was unavailable under a
strict failure policy: do not mark that call native. Each task is routed as a native Agent call with that
prompt would be, except that failures of Workflow agents are never filed, so a rerun does not escalate.
`;

const watchdog=setTimeout(()=>{process.stdout.write('{"status":"ERROR","code":"ROUTE_DEADLINE"}\n');process.exit(1);},120000);
try{
  const argv=process.argv.slice(2);
  if(argv.includes('--help')){process.stdout.write(HELP);}
  else{
    const args=options(argv);
    if(typeof args.session!=='string'||typeof args.input!=='string')throw Object.assign(new Error(),{code:'INVALID_ARGUMENT'});
    const config=path.resolve(typeof args.config==='string'?args.config:path.join(os.homedir(),'.config','jev-hooks','config.json'));
    const tasks=await readRouteInput(args.input);
    const deps=await loadConfig(config);
    const result=await routeWorkflowTasks({session:args.session,cwd:path.resolve(typeof args.cwd==='string'?args.cwd:process.cwd()),tasks},deps);
    process.stdout.write(JSON.stringify(result,null,1)+'\n');
  }
}catch(e){
  // No message, path, input text or credential is printed.
  const code=/^[A-Z0-9_]+$/.test(e?.code||'')?e.code:'INVALID_INPUT';
  process.stdout.write(JSON.stringify({status:'ERROR',code})+'\n');process.exitCode=2;
}finally{clearTimeout(watchdog);}
