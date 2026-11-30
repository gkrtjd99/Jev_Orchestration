import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Static check of a Claude Workflow script: which agent() calls carry a Jev assignment.
// The hook cannot change the model of an agent a Workflow starts (SubagentStart has no decision control and
// rewriting the Workflow input is not a documented contract), so the assignment has to be written into the
// script before it runs. This module only reads the script text; it never evaluates it.
//
// The tokenizer is deliberately small: strings, template literals (with ${} nesting), comments, regular
// expression literals (by the usual previous-token rule) and punctuation. It is enough to find call sites and
// the keys of an options object literal; it is not a JavaScript parser and says so when it gets lost.

export const MANAGED_PROFILE=/^jev4_(plan|research|documentation|implement|review)_[a-z0-9_]+$|^jev_(planner|reader|writer|reviewer|worker_(light|standard|strategic))$/;
export const NATIVE_MARKER=/\bjev:native\b/;
// Classes of an agent() call. Only the first two keep a Workflow from starting under the 'route' policy.
export const DENY_CLASSES=['unassigned','unknown_profile'];
export const SCAN_CLASSES=['profile','native','custom','dynamic','explicit_model',...DENY_CLASSES];
export const SCAN_LIMITS=Object.freeze({scriptBytes:524288,calls:256});

const REGEX_AFTER_WORD=new Set(['return','typeof','instanceof','in','of','new','delete','void','throw','case','do','else','yield','await']);
const REGEX_AFTER_PUNCT=new Set(['(',',','=',':','[','!','&','|','?','{','}',';','+','-','*','%','<','>','~','^','=>','...','?.',
  '==','===','!=','!==','<=','>=','&&','||','??','+=','-=','*=','/=','%=','&=','|=','^=','**','**=','<<','>>','<<=','>>=','&&=','||=','??=']);
const CONTROL=new Set(['if','while','for','with']);
// JavaScript identifiers, with the characters JavaScript treats as whitespace (every Unicode space separator) left out.
const IDENT_START=/[\p{ID_Start}$_]/u,IDENT_PART=/[\p{ID_Continue}$‌‍]/u;
// Names the host gives its own agents: an agent() call with one of these runs on the inherited model, like a
// native Agent call of these types, which the hooks route. They are no assignment.
export const BUILTIN_AGENT_TYPES=new Set(['general-purpose','claude','Explore','Plan','workflow-subagent']);

function fail(code){const e=new Error(code);e.code=code;throw e;}

/** Tokens: {type: ident|number|punct|string|template|regex|comment, value, line, cooked?, head?, tail?, control?}. */
export function tokenize(source){
  const tokens=[];const stack=[];const parens=[];const braces=[];let i=0,line=1;
  const n=source.length;
  const significant=(skip=0)=>{for(let k=tokens.length-1;k>=0;k--)if(tokens[k].type!=='comment'&&skip--<=0)return tokens[k];return null;};
  // What a { opens: a class body, an object literal (where an expression may start) or a block.
  const braceKind=()=>{
    const prev=significant();
    if(!prev)return 'block';
    for(let k=tokens.length-1,steps=0;k>=0&&steps<64;k--,steps++){
      const t=tokens[k];if(t.type==='comment')continue;
      if(t.type==='ident'&&t.value==='class'&&!t.member)return 'class';
      if(!(t.type==='ident'||(t.type==='punct'&&t.value==='.')))break;
    }
    if(prev.type==='template'&&!prev.tail)return 'object';
    if(prev.type==='punct'&&prev.value!==')'&&prev.value!=='=>'&&prev.value!=='}'&&prev.value!==';'&&prev.value!=='{'&&prev.value!==']')return 'object';
    if(prev.type==='ident'&&!prev.member&&['return','yield','await','typeof','in','of','new','throw','void','delete','instanceof'].includes(prev.value))return 'object';
    return 'block';
  };
  const container=()=>braces.at(-1)??'block';
  const count=(from,to)=>{for(let k=from;k<to;k++)if(source[k]==='\n')line++;};
  // An escape is one character, or a line continuation that may be \r\n.
  // An escape inside a string or template, decoded as JavaScript does ('\x45' is E); a line continuation is ''.
  const SIMPLE={n:'\n',t:'\t',r:'\r',b:'\b',f:'\f',v:'\v'};
  const escape=()=>{
    const d=source[i+1]??'';
    if(d==='\r'&&source[i+2]==='\n'){line++;i+=3;return '';}
    if(d==='\n'||d==='\r'||d==='\u2028'||d==='\u2029'){line++;i+=2;return '';}
    if(SIMPLE[d]){i+=2;return SIMPLE[d];}
    if(d==='0'&&!/[0-9]/.test(source[i+2]||'')){i+=2;return '\0';}
    const m=/^\\(?:x([0-9A-Fa-f]{2})|u\{([0-9A-Fa-f]{1,6})\}|u([0-9A-Fa-f]{4}))/.exec(source.slice(i,i+10));
    if(m){i+=m[0].length;return String.fromCodePoint(parseInt(m[1]||m[2]||m[3],16));}
    i+=2;return d;
  };
  // Reads a template chunk starting just after ` or }.
  const templateChunk=(startLine,first)=>{
    let text='';
    while(i<n){
      const c=source[i];
      if(c==='\\'){text+=escape();continue;}
      if(c==='`'){i++;tokens.push({type:'template',value:text,line:startLine,head:first,tail:true});return;}
      if(c==='$'&&source[i+1]==='{'){i+=2;tokens.push({type:'template',value:text,line:startLine,head:first,tail:false});stack.push('template');return;}
      if(c==='\n')line++;
      text+=c;i++;
    }
    fail('UNTERMINATED_TEMPLATE');
  };
  // An identifier, with \uXXXX and \u{...} escapes decoded (`agent` is the identifier agent).
  const identifier=()=>{
    let value='';
    while(i<n){
      const c=source[i];
      if(c==='\\'&&source[i+1]==='u'){
        const m=/^\\u(?:\{([0-9A-Fa-f]{1,6})\}|([0-9A-Fa-f]{4}))/.exec(source.slice(i,i+10));
        if(!m)fail('INVALID_IDENTIFIER_ESCAPE');
        value+=String.fromCodePoint(parseInt(m[1]||m[2],16));i+=m[0].length;continue;
      }
      if(!(value?IDENT_PART:IDENT_START).test(c))break;
      value+=c;i++;
    }
    return value;
  };
  while(i<n){
    const c=source[i];
    // Line terminators: \n, \r (alone or before \n), U+2028, U+2029.
    if(c==='\n'||c==='\u2028'||c==='\u2029'||(c==='\r'&&source[i+1]!=='\n')){line++;i++;continue;}
    if(/\s/u.test(c)){i++;continue;}
    if(c==='/'&&source[i+1]==='/'){
      const rest=source.slice(i).search(/[\n\r\u2028\u2029]/);const stop=rest<0?n:i+rest;
      tokens.push({type:'comment',value:source.slice(i,stop),line});i=stop;continue;
    }
    if(c==='/'&&source[i+1]==='*'){
      const end=source.indexOf('*/',i+2);if(end<0)fail('UNTERMINATED_COMMENT');
      tokens.push({type:'comment',value:source.slice(i,end+2),line});count(i,end+2);i=end+2;continue;
    }
    if(c==='"'||c==="'"){
      const start=i,startLine=line;i++;let cooked='';
      while(i<n&&source[i]!==c){
        if(source[i]==='\\'){cooked+=escape();continue;}
        if(source[i]==='\n')fail('UNTERMINATED_STRING');
        cooked+=source[i];i++;
      }
      if(i>=n)fail('UNTERMINATED_STRING');
      i++;tokens.push({type:'string',value:source.slice(start,i),cooked,line:startLine});continue;
    }
    if(c==='`'){const startLine=line;i++;templateChunk(startLine,true);continue;}
    if(c==='}'&&stack.at(-1)==='template'){stack.pop();const startLine=line;i++;templateChunk(startLine,false);continue;}
    if(IDENT_START.test(c)||(c==='\\'&&source[i+1]==='u')){
      const startLine=line;const value=identifier();if(!value)fail('INVALID_IDENTIFIER');
      // A name after . or ?. is a property (`counts.new`), never a keyword.
      const before=significant();
      tokens.push({type:'ident',value,line:startLine,container:container(),...(before?.type==='punct'&&(before.value==='.'||before.value==='?.')?{member:true}:{})});continue;
    }
    if(/[0-9]/.test(c)||(c==='.'&&/[0-9]/.test(source[i+1]||''))){
      const start=i;i++;while(i<n&&/[0-9A-Za-z_.]/.test(source[i]))i++;
      tokens.push({type:'number',value:source.slice(start,i),line});continue;
    }
    if(c==='/'){
      const prev=significant();
      // A regular expression may start where an expression may start: after most punctuation and keywords,
      // at the head of a ${ expression, and after the condition of if/while/for/with.
      const regex=!prev||(prev.type==='punct'&&(REGEX_AFTER_PUNCT.has(prev.value)||(prev.value===')'&&prev.control)))
        ||(prev.type==='ident'&&!prev.member&&REGEX_AFTER_WORD.has(prev.value))||(prev.type==='template'&&!prev.tail);
      if(regex){
        const start=i;i++;let inClass=false;
        while(i<n){
          const d=source[i];
          if(d==='\n')fail('UNTERMINATED_REGEX');
          if(d==='\\'){i+=2;continue;}
          if(d==='[')inClass=true;else if(d===']')inClass=false;else if(d==='/'&&!inClass)break;
          i++;
        }
        if(i>=n)fail('UNTERMINATED_REGEX');
        i++;while(i<n&&/[A-Za-z]/.test(source[i]))i++;
        tokens.push({type:'regex',value:source.slice(start,i),line});continue;
      }
    }
    const three=source.slice(i,i+3),two=source.slice(i,i+2);
    let p=c;
    if(['...','===','!==','**=','<<=','>>=','&&=','||=','??='].includes(three))p=three;
    else if(['=>','?.','==','!=','<=','>=','&&','||','??','++','--','+=','-=','*=','/=','%=','&=','|=','^=','**','<<','>>'].includes(two))p=two;
    if(p==='?.'&&/[0-9]/.test(source[i+2]||''))p='?';
    const token={type:'punct',value:p,line,container:container()};
    if(p==='{'){stack.push('brace');braces.push(braceKind());}
    else if(p==='}'){if(stack.pop()!=='brace')fail('UNBALANCED_BRACES');braces.pop();}
    else if(p==='('){
      const prev=significant(),before=significant(1);
      parens.push(prev?.type==='ident'&&!prev.member&&(CONTROL.has(prev.value)||(prev.value==='await'&&before?.type==='ident'&&before.value==='for')));
    }
    else if(p===')'){token.control=parens.pop()===true;}
    tokens.push(token);i+=p.length;
  }
  if(stack.length)fail(stack.at(-1)==='template'?'UNTERMINATED_TEMPLATE':'UNBALANCED_BRACES');
  return tokens;
}

const OPEN={'(':')','[':']','{':'}'};
const CLOSE=new Set([')',']','}']);

/**
 * Splits the argument list of the call whose '(' is at index `open`. Returns {args, end, marked}: `marked` is true
 * when a jev:native comment sits in this call's own argument list or at the top level of its options object,
 * not inside a nested expression (a nested call or callback carries its own marker).
 */
function callArguments(tokens,open){
  const args=[[]];let depth=0,options=false,marked=false;
  for(let k=open;k<tokens.length;k++){
    const t=tokens[k];
    if(t.type==='comment'){
      if((depth===1||(depth===2&&options))&&NATIVE_MARKER.test(t.value))marked=true;
      continue;
    }
    if(t.type==='punct'&&OPEN[t.value]){
      depth++;if(depth===1)continue;
      if(depth===2&&t.value==='{'&&args.length===2&&!args[1].length)options=true;
    }
    else if(t.type==='punct'&&CLOSE.has(t.value)){
      depth--;if(depth===1)options=false;
      if(depth===0)return {args:args.filter((a,ix,all)=>a.length||ix<all.length-1),end:k,marked};
    }
    else if(t.type==='punct'&&t.value===','&&depth===1){args.push([]);continue;}
    // A template chunk that opens ${ starts an expression nested inside the template; its matching close is the
    // next chunk of the same template, so it counts as one level of nesting.
    if(t.type==='template'&&!t.head)depth--;
    if(t.type==='template'&&!t.tail)depth++;
    args.at(-1).push(t);
  }
  fail('UNBALANCED_CALL');
}

/** Top-level properties of an object literal given as its tokens (first '{', last '}'). */
function objectProperties(tokens){
  const props=[];let current=[];let depth=0;
  for(let k=1;k<tokens.length-1;k++){
    const t=tokens[k];
    if(t.type==='punct'&&OPEN[t.value])depth++;
    else if(t.type==='punct'&&CLOSE.has(t.value))depth--;
    if(t.type==='template'&&!t.head)depth--;
    if(t.type==='template'&&!t.tail)depth++;
    if(depth===0&&t.type==='punct'&&t.value===','){props.push(current);current=[];continue;}
    current.push(t);
  }
  if(current.length)props.push(current);
  return props.map(p=>{
    if(p[0]?.type==='punct'&&p[0].value==='...')return {kind:'spread'};
    if(p[0]?.type==='punct'&&p[0].value==='[')return {kind:'computed'};
    const key=p[0]?.type==='ident'?p[0].value:p[0]?.type==='string'?p[0].cooked:null;
    if(key===null)return {kind:'unknown'};
    if(p.length===1)return {kind:'shorthand',key};
    if(p[1]?.type==='punct'&&p[1].value===':')return {kind:'value',key,value:p.slice(2)};
    // A method (`key() {}`) or getter: it is not a plain value.
    return {kind:'unknown',key};
  });
}

/** The literal string a value consists of, or null when it is an expression. */
function literalString(value){
  if(value.length===1&&value[0].type==='string')return value[0].cooked;
  if(value.length===1&&value[0].type==='template'&&value[0].head&&value[0].tail)return value[0].value;
  return null;
}
const nullish=value=>value.length===1&&value[0].type==='ident'&&['undefined','null'].includes(value[0].value);

/**
 * The agent() calls of a Workflow script and what each one carries.
 * `installed` is the set of Jev profile names installed for Claude.
 * Returns {ok:true, calls:[{line, class, reason, agentType?}], counts, nested} or {ok:false, code}.
 * An `agent` that is used as a value (passed as a callback, aliased, wrapped in parentheses, used as a tag)
 * starts agents the scan cannot see, so it is reported as an unassigned call of its own.
 */
export function scanWorkflowScript(source,installed=new Set()){
  if(typeof source!=='string')return {ok:false,code:'SCRIPT_NOT_TEXT'};
  if(Buffer.byteLength(source)>SCAN_LIMITS.scriptBytes)return {ok:false,code:'SCRIPT_TOO_LARGE'};
  let tokens;
  try{tokens=tokenize(source);}catch(error){return {ok:false,code:error.code||'SCRIPT_UNREADABLE'};}
  const calls=[];let nested=0;
  const prevSignificant=k=>{for(let j=k-1;j>=0;j--)if(tokens[j].type!=='comment')return tokens[j];return null;};
  const nextSignificant=k=>{for(let j=k+1;j<tokens.length;j++)if(tokens[j].type!=='comment')return j;return -1;};
  const punct=(t,...values)=>!!t&&t.type==='punct'&&values.includes(t.value);
  // The index of the ( that encloses token k, and of its matching ), or null.
  const enclosingParen=(k,kind='(')=>{
    let depth=0,open=-1;
    for(let j=k-1;j>=0;j--){const t=tokens[j];if(t.type!=='punct')continue;
      if(CLOSE.has(t.value))depth++;else if(OPEN[t.value]){if(depth===0){if(t.value===kind)open=j;break;}depth--;}}
    if(open<0)return null;
    depth=0;
    for(let j=open;j<tokens.length;j++){const t=tokens[j];if(t.type!=='punct')continue;
      if(OPEN[t.value])depth++;else if(CLOSE.has(t.value)){depth--;if(depth===0)return {open,close:j};}}
    return null;
  };
  // A use of the name `agent` that cannot start an agent: an arrow or function parameter, a condition, or a
  // property read (`agent.name`; `.call`, `.apply` and `.bind` do start one).
  const localName=(k,next,nextIndex)=>{
    if(punct(next,'=>'))return true;
    if(punct(next,'.','?.')){const name=tokens[nextSignificant(nextIndex)];return !(name?.type==='ident'&&['call','apply','bind'].includes(name.value));}
    // A destructuring target (`const {agent} = x`, `for (const {agent} of xs)`).
    if(punct(next,',','}')){
      const brace=enclosingParen(k,'{');
      const before=brace?prevSignificant(brace.open):null;
      if(before?.type==='ident'&&['const','let','var'].includes(before.value))return true;
    }
    if(punct(next,',',')','=')){
      const paren=enclosingParen(k);if(!paren)return false;
      const after=tokens[nextSignificant(paren.close)];
      return punct(after,'=>','{');
    }
    return false;
  };
  try{
    for(let k=0;k<tokens.length;k++){
      const t=tokens[k];
      if(t.type!=='ident'||(t.value!=='agent'&&t.value!=='workflow'))continue;
      const prev=prevSignificant(k);
      // A member of another object (`x.agent`, `this.#agent`), or a declaration of the name.
      if(punct(prev,'.','?.','#'))continue;
      if(prev?.type==='ident'&&['function','async','get','set','class','static','const','let','var','typeof'].includes(prev.value))continue;
      let nextIndex=nextSignificant(k);let next=nextIndex>=0?tokens[nextIndex]:null;
      // A property key (`{agent: ...}`).
      if(punct(next,':')&&punct(prev,'{',','))continue;
      // `agent?.(...)` is a call too.
      if(punct(next,'?.')){const after=nextSignificant(nextIndex);if(after>=0&&punct(tokens[after],'(')){nextIndex=after;next=tokens[after];}}
      if(!punct(next,'(')){
        if(t.value==='workflow'||localName(k,next,nextIndex))continue;
        if(calls.length>=SCAN_LIMITS.calls)return {ok:false,code:'TOO_MANY_AGENT_CALLS'};
        calls.push({line:t.line,class:'unassigned',reason:'agent_reference'});
        continue;
      }
      const {args,end,marked}=callArguments(tokens,nextIndex);
      // A method definition (`agent(x) { ... }`, `*agent(x) {`, `static agent(x) {`) is a member of a class body or an
      // object literal, never of a block: there, a call followed by a block is a call (ASI).
      const after=nextSignificant(end);
      if(after>=0&&punct(tokens[after],'{')&&((t.container==='class'&&(prev===null||punct(prev,'{','}',';','*')))
        ||(t.container==='object'&&punct(prev,'{',',','*'))))continue;
      if(t.value==='workflow'){nested++;continue;}
      if(calls.length>=SCAN_LIMITS.calls)return {ok:false,code:'TOO_MANY_AGENT_CALLS'};
      calls.push({line:t.line,...classify(args[1],marked,installed)});
    }
  }catch(error){return {ok:false,code:error.code||'SCRIPT_UNREADABLE'};}
  const counts=Object.fromEntries(SCAN_CLASSES.map(c=>[c,0]));
  for(const c of calls)counts[c.class]++;
  return {ok:true,calls,counts,nested};
}

function classify(options,marker,installed){
  const native=reason=>marker?{class:'native',reason:'marked_native'}:{class:'unassigned',reason};
  if(!options||!options.length)return native('no_options');
  if(!(options[0].type==='punct'&&options[0].value==='{'&&options.at(-1).type==='punct'&&options.at(-1).value==='}'))return native('options_not_literal');
  const props=objectProperties(options);
  const opaque=p=>['spread','computed','unknown'].includes(p.kind);
  const named=key=>p=>p.key===key&&(p.kind==='value'||p.kind==='shorthand');
  // The last agentType wins at run time; anything opaque after it may replace it.
  const at=props.findLastIndex(named('agentType'));
  if(at>=0){
    if(props.slice(at+1).some(opaque))return native('options_not_checkable');
    const type=props[at];
    if(type.kind==='value'&&nullish(type.value))return native('no_assignment');
    const name=type.kind==='value'?literalString(type.value):null;
    if(name===null)return {class:'dynamic',reason:'agent_type_expression'};
    if(!name)return native('no_assignment');
    if(BUILTIN_AGENT_TYPES.has(name))return native('builtin_agent_type');
    if(MANAGED_PROFILE.test(name)){
      if(!installed.has(name))return {class:'unknown_profile',reason:'profile_not_installed',agentType:name};
      // A model or effort in the options replaces what the profile sets; a spread, computed key or getter may carry one.
      if(props.some(p=>named('model')(p)||named('effort')(p)))return {class:'unassigned',reason:'profile_with_override',agentType:name};
      if(props.some(opaque))return {class:'unassigned',reason:'profile_with_opaque_options',agentType:name};
      return {class:'profile',reason:'jev_profile',agentType:name};
    }
    return {class:'custom',reason:'custom_agent_type',agentType:name};
  }
  if(props.some(opaque))return native('options_not_checkable');
  const model=props.findLast(named('model'));
  if(model&&!(model.kind==='value'&&(nullish(model.value)||literalString(model.value)==='')))return {class:'explicit_model',reason:'explicit_model'};
  return native('no_assignment');
}

// ---------------------------------------------------------------- hook side ('route' Workflow policy)

/** Where the assignment CLI of this installed copy lives (the hook names it to Main). */
export const ROUTE_CLI=fileURLToPath(new URL('../bin/jev-route.mjs',import.meta.url));

/**
 * The script text a Workflow call will run: the inline `script`, else the file at `scriptPath`.
 * {text} when there is one, {saved:true} for a saved workflow called by name, {code} when it cannot be read.
 */
export async function workflowSource(input){
  if(typeof input?.script==='string')return {text:input.script};
  if(typeof input?.scriptPath==='string'){
    const file=input.scriptPath;
    if(!path.isAbsolute(file))return {code:'SCRIPT_PATH_NOT_ABSOLUTE'};
    try{
      const stat=await fs.stat(file);
      if(!stat.isFile())return {code:'SCRIPT_PATH_NOT_FILE'};
      if(stat.size>SCAN_LIMITS.scriptBytes)return {code:'SCRIPT_TOO_LARGE'};
      return {text:await fs.readFile(file,'utf8')};
    }catch{return {code:'SCRIPT_PATH_UNREADABLE'};}
  }
  if(typeof input?.name==='string')return {saved:true};
  return {code:'NO_SCRIPT'};
}

const REASONS={no_options:'no options object',options_not_literal:'options are not an object literal',
  options_not_checkable:'options use a spread or computed key',no_assignment:'no agentType',profile_not_installed:'profile is not installed',
  agent_reference:'agent is used as a value, not called directly; rename a local variable of that name',builtin_agent_type:'a built-in agentType is no assignment',
  profile_with_override:'model or effort in the options overrides the profile',
  profile_with_opaque_options:'a spread, computed key or getter next to the profile may carry a model or effort'};
const shellQuote=s=>"'"+String(s).replace(/'/g,"'\\''")+"'";

/** The denial Main reads: which calls lack an assignment and how to get one from Jev. */
export function routeDenial(scan,sessionId,cwd,node='node'){
  const missing=scan.calls.filter(c=>DENY_CLASSES.includes(c.class));
  const shown=missing.slice(0,12).map(c=>`line ${c.line} (${REASONS[c.reason]||c.reason}${c.agentType?': '+c.agentType:''})`).join('; ');
  const session=/^[A-Za-z0-9._-]{1,128}$/.test(sessionId||'')?sessionId:'<this session id>';
  return `Jev Workflow routing: ${missing.length} of ${scan.calls.length} agent() call(s) carry no Jev assignment: ${shown}${missing.length>12?'; ...':''}. `
    +'The Workflow was not started and no worker was started by this extension. Do not choose a model or profile yourself; get the assignments from Jev: '
    +'write a private JSON file {"tasks":[{"id":"<call id: lowercase letters, digits and -, at most 32 chars>","description":"<a few words>","prompt":"<the task text that agent() will receive; for a loop, a representative one>"}]} '
    +`with one task per call site (at most 32; for a call written with a built-in agentType such as Explore or Plan, add "agentType":"<that type>" to its task), then run: ${node==='node'?'node':shellQuote(node)} ${shellQuote(ROUTE_CLI)} --session ${shellQuote(session)}${typeof cwd==='string'&&cwd?' --cwd '+shellQuote(cwd):''} --input <absolute path of that file>. `
    +"Call agent directly (not as a callback or alias) and put each returned agentType into that call's options as agentType: '<name>', without model, effort or a spread of shared options. "
    +'For a task whose decision is native, remove any Jev agentType from that call, add the comment /* jev:native */ inside its options and leave the model alone. A decision of blocked means routing is unavailable: do not mark it native; leave the work out or ask. '
    +'An explicit model without agentType, or a custom (non-Jev, non-built-in) agentType, is left as written. Then issue the Workflow again.';
}

/** The short note for a Workflow whose calls all carry an assignment. */
export function routeNotice(scan){
  const parts=SCAN_CLASSES.filter(c=>scan.counts[c]).map(c=>`${scan.counts[c]} ${c.replace('_',' ')}`);
  return `Jev checked ${scan.calls.length} agent() call(s) of this Workflow: ${parts.join(', ')||'none'}. The Workflow is unchanged. `
    +(scan.counts.dynamic?'Calls with a computed agentType were not checked. ':'')
    +(scan.nested?'Nested workflow() calls run scripts that were not checked. ':'')
    +'Agents started inside it are reported by SubagentStart under their agentType.';
}
