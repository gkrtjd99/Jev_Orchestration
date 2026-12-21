import test from 'node:test';import assert from 'node:assert/strict';
import {handleHook} from '../src/hooks.mjs';
import {SessionStore} from '../src/state.mjs';
import {opaqueBrief} from '../src/safety.mjs';
import {fixture,event,mockClient} from './helpers.mjs';

// A made-up token with the shape Codex gives an encrypted spawn_agent brief (not a real one).
const TOKEN='gAAAAABrDFmP'+'Xq7vN2kLm9Rt4Wc8Hd1Sz6Bf3Jy5Pa0Ue_Gi-Ko'.repeat(8)+'==';

test('an encrypted Codex brief is left as issued: no judge request, no rewrite',async t=>{
  const f=await fixture(t),client=mockClient();
  const e=event(f.project,'codex');e.tool_input.message=TOKEN;
  const o=await handleHook(e,'codex',{config:f.config,client});
  assert.equal(o.hookSpecificOutput?.updatedInput,undefined);
  assert.equal(client.count,0);
  const events=await new SessionStore(f.config,f.project,'codex','session-test').events();
  assert.deepEqual(events.filter(x=>x.type==='routing_skipped').map(x=>x.reason),['ENCRYPTED_CODEX_BRIEF_PRESERVED']);
  assert.equal(events.filter(x=>x.type==='route').length,0);
});

test('a plain Codex brief is still routed and rewritten',async t=>{
  const f=await fixture(t),client=mockClient();
  const o=await handleHook(event(f.project,'codex'),'codex',{config:f.config,client});
  assert.ok(o.hookSpecificOutput.updatedInput.message.startsWith('Implement the notification toggle.'));
  assert.ok(client.count>0);
});

test('opaqueBrief tells an encrypted token from ordinary task text',()=>{
  assert.equal(opaqueBrief(TOKEN),true);
  assert.equal(opaqueBrief(`  ${TOKEN}\n`),true);
  assert.equal(opaqueBrief('A'.repeat(60)+'_'+'b'.repeat(70)),true);
  for(const text of ['Implement the notification toggle.','gAAAAA is how the token starts; read docs/x.md',
    'Read src/components/settings/NotificationToggle.tsx and fix the off-by-one in the effect.',
    'x'.repeat(119),'see '+TOKEN,undefined,null,42])assert.equal(opaqueBrief(text),false,String(text).slice(0,40));
});
