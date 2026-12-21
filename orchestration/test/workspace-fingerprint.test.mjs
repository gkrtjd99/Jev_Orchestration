import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';
import {revisionFingerprint,inventory} from '../src/documents.mjs';
import {parseIgnore,ignored,ignoreLevel,workspaceIgnore} from '../src/ignore.mjs';
import {handleHook} from '../src/hooks.mjs';
import {SessionStore} from '../src/state.mjs';
import {fixture,event,mockClient} from './helpers.mjs';

const fp=async(f,opts)=>revisionFingerprint(f.project,await inventory(f.project,f.config),opts);
const write=async(f,rel,text)=>{const file=path.join(f.project,rel);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,text);};
const match=(text,rel,isDir=false,icase=false)=>ignored([{base:'',rules:parseIgnore(text)}],rel,isDir,icase);

test('gitignore patterns: names, anchors, folders, negation, globs and escapes',()=>{
  assert.equal(match('*.log','a/b/x.log'),true);
  assert.equal(match('*.log','a/b/x.log.txt'),false);
  assert.equal(match('/build','build',true),true);
  assert.equal(match('/build','src/build',true),false);
  assert.equal(match('out/','out',true),true);
  assert.equal(match('out/','out',false),false,'a trailing / matches folders only');
  assert.equal(match('.work/','server/.work',true),true,'a name without / matches at any depth');
  assert.equal(match('server/.work/pg','server/.work/pg',true),true);
  assert.equal(match('docs/*.md','docs/a.md'),true);
  assert.equal(match('docs/*.md','docs/x/a.md'),false,'* does not cross /');
  assert.equal(match('**/logs','a/b/logs',true),true);
  assert.equal(match('logs/**','logs/a/b.txt'),true);
  assert.equal(match('a/**/b','a/b'),true);
  assert.equal(match('a/**/b','a/x/y/b'),true);
  assert.equal(match('file?.txt','file1.txt'),true);
  assert.equal(match('file[0-9].txt','filea.txt'),false);
  assert.equal(match('file[!0-9].txt','filea.txt'),true);
  assert.equal(match('.env\n.env.*\n!.env.example','.env.example'),false,'a later negation re-includes');
  assert.equal(match('.env\n.env.*\n!.env.example','.env.local'),true);
  assert.equal(match('\\#notes','#notes'),true);
  assert.equal(match('# comment\n\n','comment'),false);
  assert.equal(match('a.txt   ','a.txt'),true,'trailing spaces are trimmed');
});

test('a nested .gitignore applies below its folder and after the root rules',()=>{
  const levels=[{base:'',rules:parseIgnore('*.tmp')},{base:'app',rules:parseIgnore('!keep.tmp\n/local')}];
  assert.equal(ignored(levels,'app/keep.tmp',false),false);
  assert.equal(ignored(levels,'app/other.tmp',false),true);
  assert.equal(ignored(levels,'app/local',true),true);
  assert.equal(ignored(levels,'app/sub/local',true),false,'anchored to its own folder');
});

test('an ignored folder of any size is left out, and edits in it do not change the fingerprint',async t=>{
  const f=await fixture(t);
  await write(f,'.gitignore','.work/\n');
  await write(f,'src/main.js','export const x=1');
  const files=Array.from({length:300},(_,i)=>write(f,`server/.work/pg/base/${i}`,'row'));await Promise.all(files);
  const a=await fp(f,{maxEntries:50});
  await write(f,'server/.work/pg/base/0','changed');
  assert.equal(await fp(f,{maxEntries:50}),a);
  await write(f,'src/main.js','export const x=2');
  assert.notEqual(await fp(f,{maxEntries:50}),a,'a tracked edit still changes it');
});

test('git info/exclude is honoured; a negated file inside an ignored folder stays ignored, as in git',async t=>{
  const f=await fixture(t);
  await write(f,'.git/info/exclude','scratch/\n');
  await write(f,'.gitignore','vendor/\n!vendor/keep.js\n');
  await write(f,'scratch/a.txt','x');await write(f,'vendor/keep.js','x');
  const a=await fp(f);
  await write(f,'scratch/a.txt','y');await write(f,'vendor/keep.js','y');
  assert.equal(await fp(f),a);
});

test('a symbolic link is recorded by its target, not followed, and no longer aborts',async t=>{
  const f=await fixture(t);
  await write(f,'outside/target.txt','one');await write(f,'outside/other.txt','x');
  await fs.mkdir(path.join(f.project,'lib'));
  await fs.symlink(path.join(f.root,'project','outside','target.txt'),path.join(f.project,'lib','link'));
  const a=await fp(f);
  await fs.writeFile(path.join(f.project,'outside','target.txt'),'two');
  const b=await fp(f);
  assert.notEqual(a,b,'the target inside the project is still hashed as its own file');
  await fs.rm(path.join(f.project,'outside'),{recursive:true});
  const c=await fp(f);
  await fs.rm(path.join(f.project,'lib','link'));
  await fs.symlink('/nowhere/else',path.join(f.project,'lib','link'));
  assert.notEqual(await fp(f),c,'retargeting a link changes the fingerprint');
});

test('a file over 2 MB is fingerprinted by size and time instead of aborting',async t=>{
  const f=await fixture(t);
  await write(f,'data/big.json','x'.repeat(3*1024*1024));
  const a=await fp(f);
  await fs.appendFile(path.join(f.project,'data','big.json'),'y');
  assert.notEqual(await fp(f),a);
});

test('past the entry cap the fingerprint still abstains and says where the entries are',async t=>{
  const f=await fixture(t);
  await Promise.all(Array.from({length:30},(_,i)=>write(f,`bulk/${i}.txt`,'x')));
  await assert.rejects(fp(f,{maxEntries:20}),e=>e.code==='WORKSPACE_SNAPSHOT_LIMIT'&&e.detail.limit===20&&e.detail.largestTopLevel==='bulk'&&e.detail.largestTopLevelEntries>=15);
});

test('a project whose bulk is ignored is routed by the hook',async t=>{
  const f=await fixture(t),client=mockClient();
  await write(f,'.gitignore','db/\n');
  await Promise.all(Array.from({length:2600},(_,i)=>write(f,`db/${i}`,'')));
  const o=await handleHook(event(f.project),'claude',{config:f.config,client});
  assert.ok(o.hookSpecificOutput.updatedInput,'2,600 ignored entries do not stop routing (the old cap was 2,500 counted entries)');
  const events=await new SessionStore(f.config,f.project,'claude','session-test').events();
  assert.equal(events.filter(x=>x.type==='hook_error').length,0);
});

test('a hook that hits the cap records where the entries are, and the call runs unchanged',async t=>{
  const f=await fixture(t),client=mockClient();
  const dir=path.join(f.project,'bulk');await fs.mkdir(dir);
  for(let i=0;i<20001;i+=500)await Promise.all(Array.from({length:Math.min(500,20001-i)},(_,j)=>fs.writeFile(path.join(dir,String(i+j)),'')));
  const o=await handleHook(event(f.project),'claude',{config:f.config,client});
  assert.equal(o.hookSpecificOutput?.updatedInput,undefined);
  assert.equal(client.count,0);
  const errors=(await new SessionStore(f.config,f.project,'claude','session-test').events()).filter(x=>x.type==='hook_error');
  assert.equal(errors.length,1);assert.equal(errors[0].code,'WORKSPACE_SNAPSHOT_LIMIT');
  const {detail}=errors[0];assert.equal(detail.largestTopLevel,'bulk');
  assert.ok(detail.reason==='entries'&&detail.limit===20000||detail.reason==='time'&&detail.limit===2000,JSON.stringify(detail));
  // Under a loaded test run the time budget can stop the walk first; then fewer entries have been counted.
  assert.ok(detail.reason==='time'?detail.largestTopLevelEntries>0:detail.largestTopLevelEntries>19990,JSON.stringify(detail));
});

test('bracket expressions follow git: never a slash, literal ] first, escapes, POSIX classes',()=>{
  assert.equal(match('a[!b]c','a/c'),false,'a class never matches /');
  assert.equal(match('m[/]n','m/n'),false);
  assert.equal(match('[]]w',']w'),true);
  assert.equal(match('[!]]q','aq'),true);
  assert.equal(match('[!]]q',']q'),false);
  assert.equal(match('[\\]]e',']e'),true);
  assert.equal(match('[[:digit:]]d','1d'),true);
  assert.equal(match('[[:digit:]]d','xd'),false);
  assert.equal(match('[a-c]x','bx'),true);
  assert.equal(match('[^a]x','bx'),true);
});

test('invalid patterns match nothing; trailing tabs are kept; an escaped trailing space is kept',()=>{
  assert.equal(match('tb\\','tb\\'),false,'a trailing backslash is invalid');
  assert.equal(match('a[b','a[b'),false,'an unclosed [ is invalid');
  assert.equal(match('a\t','a'),false,'a trailing tab is part of the pattern');
  assert.equal(match('a\t','a\t'),true);
  assert.equal(match('a\\ ','a '),true);
  assert.equal(match('**/**/x','a/b/x'),true);
  assert.equal(match('a**b','axxb'),true,'** inside a name is a single *');
  assert.equal(match('a**b','ax/xb'),false);
});

test('a pattern with many stars is matched without backtracking',()=>{
  const t0=Date.now();
  assert.equal(match('*a*a*a*a*a*a*a*a*a*a*a*b','a'.repeat(60)),false);
  assert.equal(match('a/**/**/**/**/**/**/**/**/b','a/'+'x/'.repeat(30)+'c'),false);
  for(let i=0;i<2000;i++)match('*a*a*a*a*a*a*a*a*a*a*a*b','a'.repeat(60));
  assert.ok(Date.now()-t0<1000,`took ${Date.now()-t0} ms`);
});

test('core.ignorecase makes matching case-insensitive, as git does on macOS',async t=>{
  assert.equal(match('*.LOG','a.log',false,true),true);
  assert.equal(match('Build/','build',true,true),true);
  assert.equal(match('*.LOG','a.log'),false);
  const f=await fixture(t);
  await write(f,'.git/config','[core]\n\tignorecase = true\n');
  assert.equal((await workspaceIgnore(f.project)).icase,true);
});

test('a linked worktree reads info/exclude and config from the common git dir',async t=>{
  const f=await fixture(t);
  const main=path.join(f.root,'main');
  await fs.mkdir(path.join(main,'.git','worktrees','wt','x'),{recursive:true});
  await fs.mkdir(path.join(main,'.git','info'),{recursive:true});
  await fs.writeFile(path.join(main,'.git','info','exclude'),'*.tmp\n');
  await fs.writeFile(path.join(main,'.git','config'),'[core]\nignorecase=true\n');
  await fs.writeFile(path.join(main,'.git','worktrees','wt','commondir'),'../..\n');
  await fs.writeFile(path.join(f.project,'.git'),'gitdir: '+path.join(main,'.git','worktrees','wt')+'\n');
  const w=await workspaceIgnore(f.project);
  assert.equal(w.icase,true);
  assert.equal(ignored(w.levels,'a.TMP',false,w.icase),true);
});

test('when the project is a subfolder of a repository, the .gitignore files above it apply',async t=>{
  const f=await fixture(t);
  const repo=path.join(f.root,'repo'),proj=path.join(repo,'server');
  await fs.mkdir(path.join(repo,'.git','info'),{recursive:true});await fs.mkdir(proj,{recursive:true});
  await fs.writeFile(path.join(repo,'.gitignore'),'server/.work/\n*.tmp\n');
  await fs.writeFile(path.join(repo,'.git','info','exclude'),'/server/local\n');
  const w=await workspaceIgnore(proj);
  assert.equal(ignored(w.levels,'.work',true),true);
  assert.equal(ignored(w.levels,'src/a.tmp',false),true);
  assert.equal(ignored(w.levels,'local',true),true);
  assert.equal(ignored(w.levels,'src/main.js',false),false);
  const outside=await workspaceIgnore(path.join(f.root,'project'));
  assert.deepEqual(outside.levels,[],'no repository above: no outer rules');
});

test('a walk past its time budget abstains with a coded limit',async t=>{
  const f=await fixture(t);
  await Promise.all(Array.from({length:50},(_,i)=>write(f,`slow/${i}.txt`,'x')));
  await assert.rejects(fp(f,{timeBudgetMs:-1}),e=>e.code==='WORKSPACE_SNAPSHOT_LIMIT'&&e.detail.reason==='time');
});

test('the file is read as git reads it: a BOM skipped, a final CR dropped, one trailing slash, git space trimming',()=>{
  const rules=parseIgnore(Buffer.from('\uFEFFfirst\nsecond'));
  assert.equal(ignored([{base:'',rules}],'first',false),true,'a UTF-8 BOM is not part of the first pattern');
  assert.equal(match('bar\nfoo\r','foo'),true,'a CR on a last line without a newline is dropped');
  assert.equal(match('foo//','foo',true),false,'only one trailing / is removed, as in git');
  assert.equal(match('bar\\\\/','bar\\',true),true,'an escaped backslash before the trailing /');
  assert.equal(match('a\\\\  ','a\\'),true,'spaces after an escaped backslash are trimmed');
  assert.equal(match('a\\\\  ','a\\ '),false);
});

test('bracket edge cases follow git: [: without :], the low end of a reversed range',()=>{
  for(const name of ['[3',':3','a3'])assert.equal(match('[[:alpha]3',name),true,name);
  for(const name of ['[2',':2'])assert.equal(match('[[:]2',name),true,name);
  assert.equal(match('[z-a]1','z1'),true,'git tests the low end of a range as a literal first');
  assert.equal(match('[z-a]1','m1'),false);
  assert.equal(match('[[:nope:]]x','ax'),false,'an unknown class makes the pattern match nothing');
});

test('ignorecase folds as git does: ASCII only, not escaped letters or letters inside brackets',()=>{
  assert.equal(match('[B]z','bz',false,true),false);
  assert.equal(match('[!B]n','bn',false,true),true);
  assert.equal(match('**/b\\Ax','bAx',false,true),false,'an escaped letter is not folded');
  assert.equal(match('[A-C]r','br',false,true),true,'a range also matches the upper case of a lower-case letter');
  assert.equal(match('[[:upper:]]u','au',false,true),true);
  assert.equal(match('\u00c9','\u00e9',false,true),false,'non-ASCII letters are not folded');
});

test('names are matched as UTF-8 bytes, and in NFC when core.precomposeunicode is set',async t=>{
  assert.equal(match('?.u','\u00e9.u'),false,'? is one byte; é is two');
  assert.equal(match('??.u','\u00e9.u'),true);
  assert.equal(match('[\u00e9].v','\u00e9.v'),false,'a bracket holds bytes, not characters');
  const rules=[{base:'',rules:parseIgnore('caf\u00e9.txt\n\ud55c\uae00')}];
  assert.equal(ignored(rules,'cafe\u0301.txt',false,{icase:false,precompose:true}),true);
  assert.equal(ignored(rules,'\u1112\u1161\u11ab\u1100\u1173\u11af',true,{icase:false,precompose:true}),true,'decomposed Hangul');
  assert.equal(ignored(rules,'cafe\u0301.txt',false,{icase:false,precompose:false}),false);
  const f=await fixture(t);
  await write(f,'.git/config','[core] precomposeunicode\n\tignorecase\n');
  const w=await workspaceIgnore(f.project);
  assert.equal(w.precompose,true,'a bare key is true');
  assert.equal(w.icase,true);
});

test('when the rules above the project ignore the project itself, they are dropped and its changes still show',async t=>{
  const f=await fixture(t);
  const repo=path.join(f.root,'home'),proj=path.join(repo,'work','proj');
  await fs.mkdir(path.join(repo,'.git'),{recursive:true});await fs.mkdir(proj,{recursive:true});
  await fs.writeFile(path.join(repo,'.gitignore'),'/*\n!/dotfiles\n*.tmp\n');
  const w=await workspaceIgnore(proj);
  assert.equal(w.outerDropped,true);
  assert.deepEqual(w.levels,[]);
  await fs.writeFile(path.join(proj,'a.txt'),'one');
  const before=await revisionFingerprint(proj,[]);
  await fs.writeFile(path.join(proj,'a.txt'),'two');
  assert.notEqual(await revisionFingerprint(proj,[]),before);
  await fs.writeFile(path.join(repo,'.gitignore'),'*.tmp\n');
  const kept=await workspaceIgnore(proj);
  assert.equal(kept.outerDropped,false);
  assert.equal(ignored(kept.levels,'x.tmp',false),true);
});

test('a nested repository inside the project adds its own info/exclude',async t=>{
  const f=await fixture(t);
  await write(f,'vendor/lib/.git/info/exclude','*.big\n');
  await write(f,'vendor/lib/.gitignore','*.tmp\n');
  const level=await ignoreLevel(f.project,'vendor/lib');
  assert.equal(ignored([level],'vendor/lib/x.big',false),true);
  assert.equal(ignored([level],'vendor/lib/x.tmp',false),true);
  assert.equal(ignored([level],'vendor/lib/x.js',false),false);
  const before=await fp(f);
  await write(f,'vendor/lib/x.big','changed');
  assert.equal(await fp(f),before);
});
