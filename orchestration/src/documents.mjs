import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { within, hash } from './util.mjs';
import { ignoreLevel, ignored, workspaceIgnore } from './ignore.mjs';
const extensions=/\.(md|mdx|rst|txt|adoc|pdf|ya?ml|json)$/i;
export const sensitive=p=>/(^|[\\/])(?:\.env(?:\..*)?|credentials[^/]*|secrets?[^/]*|id_rsa|id_ed25519)(?:$|[\\/])|\.(?:pem|key|p12|pfx)$/i.test(p);
export async function metadata(root,relative,required=false){
  if(sensitive(relative))return null;
  const target=path.resolve(root,relative);if(!within(root,target))return null;
  try{
    const stat=await fs.lstat(target);if(!stat.isFile()||stat.isSymbolicLink())return null;
    const real=await fs.realpath(target);if(!within(root,real))return null;
    return {path:path.relative(root,real).replaceAll(path.sep,'/'),bytes:stat.size,mtimeMs:stat.mtimeMs,required};
  }catch{return null;}
}
export async function inventory(root,cfg){
  const requiredPaths=[...new Set(['AGENTS.md','CLAUDE.md','.claude/CLAUDE.md',...cfg.requiredDocuments])];
  const docs=[];
  for(const p of requiredPaths){const m=await metadata(root,p,true);if(m)docs.push(m);else if(cfg.requiredDocuments.includes(p))throw Object.assign(new Error('REQUIRED_DOCUMENT_MISSING_OR_UNSAFE'),{code:'REQUIRED_DOCUMENT_MISSING_OR_UNSAFE'});}
  // Only a bounded document inventory is disclosed. No source-file contents or transcript reads.
  const entries=[];
  async function walk(dir,depth){
    if(depth>2||entries.length>=160)return;
    let items;try{items=await fs.readdir(path.join(root,dir),{withFileTypes:true});}catch{return;}
    for(const x of items.sort((a,b)=>a.name.localeCompare(b.name))){
      if(entries.length>=160)break;
      if(x.name.startsWith('.')||x.isSymbolicLink()||sensitive(x.name))continue;
      const p=path.posix.join(dir,x.name);
      if(x.isFile()&&extensions.test(x.name)&&!/(lock|package-lock)\.(json|yaml)$/i.test(x.name))entries.push(p);
      if(x.isDirectory()&&(['docs','doc','specs','spec','adr','design','architecture'].includes(x.name)||dir))await walk(p,depth+1);
    }
  }
  await walk('',0);
  for(const p of entries){if(docs.length>=cfg.maxDocuments)break;if(docs.some(d=>d.path===p))continue;const m=await metadata(root,p);if(m)docs.push(m);}
  return docs;
}
// Entries walked after the project's own ignore rules. Past this the fingerprint abstains and so does the route.
export const WORKSPACE_MAX_ENTRIES=20000;
// The hook computes the fingerprint twice per delegation inside an 8 s hook timeout (install.mjs). A walk that
// runs past this budget abstains with a coded limit instead of letting the host kill the hook without a record.
export const WORKSPACE_TIME_BUDGET_MS=2000;
const HASH_MAX_FILE=2*1024*1024,HASH_MAX_TOTAL=16*1024*1024;
const snapshotLimit=detail=>Object.assign(new Error('WORKSPACE_SNAPSHOT_LIMIT'),{code:'WORKSPACE_SNAPSHOT_LIMIT',detail});
export async function revisionFingerprint(root,docs,{maxEntries=WORKSPACE_MAX_ENTRIES,timeBudgetMs=WORKSPACE_TIME_BUDGET_MS}={}){
  // Content hashes stay local. The scan detects dirty/untracked edits, not only HEAD.
  // What the project's .gitignore files leave out is left out here too (ignore.mjs). A symbolic link is not
  // followed: its target text is part of the fingerprint. A file over 2 MB, and every file once 16 MB have been
  // hashed, is fingerprinted by size and modification time instead of content. Only a tree with more than
  // maxEntries entries, or a walk past timeBudgetMs, abstains; it never receives a fabricated stable digest.
  // On a filesystem with coarse timestamps (exFAT, HFS+) a same-size rewrite of a size-and-time file within one
  // timestamp tick is not seen; on APFS and ext4 (nanosecond times) that is practically unreachable.
  const skip=new Set(['.git','.jev','.claude','.codex','.venv','venv','node_modules','__pycache__',
    '.pytest_cache','.next','.nuxt','dist','build','coverage','.cache','.turbo','target']);
  const binary=/\.(?:png|jpe?g|gif|webp|ico|mp[34]|wav|ogg|pdf|zip|gz|tar|woff2?|ttf|otf|exe|dll|so|dylib|pyc)$/i;
  const rows=[];let bytes=0,count=0;const perTop=new Map();
  const outer=await workspaceIgnore(root),started=Date.now();
  const largest=()=>{const [name,entries]=[...perTop].sort((a,b)=>b[1]-a[1])[0]||[null,0];return {largestTopLevel:name,largestTopLevelEntries:entries};};
  async function walk(dir,levels){
    const level=await ignoreLevel(root,dir);if(level)levels=[...levels,level];
    const entries=(await fs.readdir(path.join(root,dir),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name));
    for(const item of entries){
      if(skip.has(item.name)||sensitive(item.name))continue;
      const relative=path.posix.join(dir,item.name),file=path.join(root,relative);
      const link=item.isSymbolicLink(),isDir=item.isDirectory();
      if(ignored(levels,relative,isDir,outer))continue;
      const top=relative.split('/')[0];perTop.set(top,(perTop.get(top)||0)+1);
      if(++count>maxEntries)throw snapshotLimit({reason:'entries',limit:maxEntries,...largest()});
      if(Date.now()-started>timeBudgetMs)throw snapshotLimit({reason:'time',limit:timeBudgetMs,entries:count,...largest()});
      if(link){rows.push([relative,'link',await fs.readlink(file)]);continue;}
      if(isDir){await walk(relative,levels);continue;}
      if(!item.isFile())continue;
      const before=await fs.stat(file);
      // Binary assets affect revision through metadata; their bytes are never sent to Jev.
      if(binary.test(item.name)){rows.push([relative,'asset',before.size,before.mtimeMs]);continue;}
      if(before.size>HASH_MAX_FILE||bytes+before.size>HASH_MAX_TOTAL){rows.push([relative,'meta',before.size,before.mtimeMs]);continue;}
      bytes+=before.size;
      const content=await fs.readFile(file);const after=await fs.stat(file);
      if(before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw Object.assign(new Error('WORKSPACE_CHANGED_DURING_SNAPSHOT'),{code:'WORKSPACE_CHANGED_DURING_SNAPSHOT'});
      // Hashed as bytes: util.hash would first spell the buffer out as a JSON array, about 500 times slower.
      rows.push([relative,createHash('sha256').update(content).digest('hex')]);
    }
  }
  await walk('',outer.levels);return hash({files:rows,docs});
}
export async function readDocumentMetadata(root,input){
  const file=input?.file_path ?? input?.path;
  if(typeof file!=='string'||!extensions.test(file)||sensitive(file))return null;
  return metadata(root,path.relative(root,path.resolve(root,file)));
}
