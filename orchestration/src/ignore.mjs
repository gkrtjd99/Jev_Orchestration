import fs from 'node:fs/promises';
import path from 'node:path';

// The ignore rules of a working tree, read from its .gitignore files and git's info/exclude without running git.
// The workspace fingerprint (documents.mjs) leaves out what the project itself leaves out of version control:
// build output, dependency folders, local databases. A project with a local database folder of 350,000 files
// (all of them ignored) made every fingerprint give up on its size, and with it every route (2026-12-10 to 12-21).
//
// Follows git's parser (dir.c) and matcher (wildmatch.c): a UTF-8 BOM skipped, CR before a newline dropped,
// comments, trailing spaces trimmed by git's escape-aware scan (tabs kept), negation, one trailing / for folders,
// anchoring by a /, *, ?, bracket expressions (never matching /, with ranges, negation by ! or ^, [:class:], and
// a '[:' with no ':]' taken as a literal '['), ** as a whole segment, and invalid patterns (a trailing backslash,
// an unclosed [, an unknown [:class:]) matching nothing. Matching is on UTF-8 bytes, as in git: '?' and a bracket
// match one byte. With core.ignorecase the name is folded to lower case (ASCII only) and so are unescaped pattern
// letters; escaped letters and letters inside brackets are not, and a range also matches the upper-case form of
// a lower-case letter, as in git. With core.precomposeunicode (set by git init on macOS) names are compared in
// NFC, as git sees them; patterns are used as written.
//
// Rules come from the project's .gitignore files, from the .gitignore files of the folders between the repository
// top and the project when the project is a subfolder, and from info/exclude in the repository's common git dir
// (a linked worktree has a .git file that points there). When those outer rules ignore the project folder itself,
// or a folder between it and the repository top, git would list nothing; the outer rules are then dropped and the
// project is walked by its own rules, so that its changes still show. A nested repository inside the project is
// walked too (git lists it as one entry), with its own info/exclude added to its .gitignore files. The user's
// global excludes file (core.excludesFile) is not read. A folder that is ignored is not entered, so a file in it
// cannot be re-included. Without git's index a tracked file that also matches an ignore rule is left out too
// (git keeps tracking it); on two real trees that was 1 file in about 2,000, and the rest matched git ls-files.
//
// Matching is a table walk over pattern tokens and path bytes, never a backtracking regex: a line such as
// '*a*a*a*a*a*a*a*a*a*a*a*b' took 65 s against one 60-character name as a regex. A literal prefix, a literal
// suffix and the common '*.ext' and '**/name' shapes are checked before the walk.

const MAX_RULES = 2000, MAX_FILE = 256 * 1024, MAX_PARENTS = 64;
const isUpper = c => c >= 'A' && c <= 'Z', isLower = c => c >= 'a' && c <= 'z', isDigit = c => c >= '0' && c <= '9';
const isAlpha = c => isUpper(c) || isLower(c);
const code = c => c.charCodeAt(0);
const POSIX = {
  alnum: c => isAlpha(c) || isDigit(c), alpha: isAlpha, blank: c => c === ' ' || c === '\t',
  cntrl: c => code(c) < 32 || code(c) === 127, digit: isDigit, graph: c => code(c) > 32 && code(c) < 127,
  lower: isLower, print: c => code(c) >= 32 && code(c) < 127, punct: c => code(c) > 32 && code(c) < 127 && !isAlpha(c) && !isDigit(c),
  space: c => c === ' ' || (code(c) >= 9 && code(c) <= 13), upper: isUpper, xdigit: c => isDigit(c) || /[A-Fa-f]/.test(c),
};
// ASCII-only lower case, as git's tolower.
const fold = s => /[A-Z]/.test(s) ? s.replace(/[A-Z]+/g, m => m.toLowerCase()) : s;
const ASCII = /^[\x00-\x7f]*$/;
// UTF-8 bytes of a name as a string of byte values (latin1), optionally in NFC first.
const bytes = (s, nfc) => { if (ASCII.test(s)) return s; return Buffer.from(nfc ? s.normalize('NFC') : s, 'utf8').toString('latin1'); };

// Bracket expression starting at p[i] === '[', parsed as git's loop does. Returns [token, index of the closing ]]
// or null when the pattern can never match (unclosed, or an unknown class name).
function bracket(p, i) {
  let j = i + 1, negate = false;
  if (p[j] === '!' || p[j] === '^') { negate = true; j++; }
  const singles = [], ranges = [], classes = [];
  let prev = null, pc = p[j];
  for (let first = true; ; first = false) {
    if (!first) { prev = pc; pc = p[++j]; if (pc === ']') break; }
    if (pc === undefined) return null;
    if (pc === '\\') {
      pc = p[++j]; if (pc === undefined) return null;
      singles.push(pc);
    } else if (pc === '-' && prev && j + 1 < p.length && p[j + 1] !== ']') {
      pc = p[++j];
      if (pc === '\\') { pc = p[++j]; if (pc === undefined) return null; }
      ranges.push([prev, pc]); pc = null;
    } else if (pc === '[' && p[j + 1] === ':') {
      let k = j + 2;
      while (k < p.length && p[k] !== ']') k++;
      if (k >= p.length) return null;
      if (k - (j + 2) - 1 < 0 || p[k - 1] !== ':') { singles.push('['); continue; }   // no ':]': a literal '['
      const fn = POSIX[p.slice(j + 2, k - 1)];
      if (!fn) return null;
      classes.push(fn); j = k; pc = null;
    } else singles.push(pc);
  }
  return [{ t: 'class', negate, singles, ranges, classes }, j];
}

// Pattern text to tokens, or null if it can never match.
function tokens(p) {
  const out = [];
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') {
      let k = i; while (p[k + 1] === '*') k++;
      if (k > i) {
        const segment = (i === 0 || p[i - 1] === '/');
        if (segment && k + 1 === p.length) { out.push({ t: 'all' }); i = k; continue; }        // ** or a/**
        if (segment && p[k + 1] === '/') {                                                     // **/ or a/**/b
          if (out.at(-1)?.t !== 'dirs') out.push({ t: 'dirs' });
          i = k + 1; continue;
        }
        if (segment && p[k + 1] === '\\' && p[k + 2] === '/') { out.push({ t: 'all' }); i = k; continue; }
      }
      if (out.at(-1)?.t !== 'star') out.push({ t: 'star' });                                   // ** inside a name is *
      i = k;
    } else if (c === '?') out.push({ t: 'any' });
    else if (c === '[') { const b = bracket(p, i); if (!b) return null; out.push(b[0]); i = b[1]; }
    else if (c === '\\') { if (i + 1 >= p.length) return null; const e = p[++i]; out.push({ t: 'lit', c: e, cf: e }); }
    else out.push({ t: 'lit', c, cf: fold(c) });
  }
  return out;
}

// Length of the leading text with no *, ?, [ or \ (git's simple_length).
const simpleLength = p => { const m = p.search(/[*?[\\]/); return m < 0 ? p.length : m; };

function inClass(tok, t, icase) {
  if (t === '/') return false;
  let hit = tok.singles.includes(t);
  if (!hit) for (const [lo, hi] of tok.ranges) {
    if ((t >= lo && t <= hi) || (icase && isLower(t) && t.toUpperCase() >= lo && t.toUpperCase() <= hi)) { hit = true; break; }
  }
  if (!hit) for (const fn of tok.classes) if (fn(t) || (icase && fn === isUpper && isLower(t))) { hit = true; break; }
  return hit !== tok.negate;
}

let rowA = new Uint8Array(256), rowB = new Uint8Array(256);
// Whether the tokens match the whole of s (already folded when icase): one pass per token over a row of flags,
// starting at the first reachable position.
function wild(toks, s, icase) {
  const n = s.length;
  if (rowA.length < n + 1) { rowA = new Uint8Array(2 * n + 2); rowB = new Uint8Array(2 * n + 2); }
  let cur = rowA, next = rowB;
  cur.fill(0, 0, n + 1); cur[0] = 1;
  let lo = 0;
  for (const tok of toks) {
    next.fill(0, lo, n + 1);
    let first = -1;
    if (tok.t === 'star') {
      for (let j = lo; j <= n; j++) { if (cur[j] || (j > lo && next[j - 1] && s[j - 1] !== '/')) { next[j] = 1; if (first < 0) first = j; } }
    } else if (tok.t === 'dirs') {                            // nothing, or any text ending in /
      let seen = false;
      for (let j = lo; j <= n; j++) { if (cur[j] || (seen && s[j - 1] === '/')) { next[j] = 1; if (first < 0) first = j; } if (cur[j]) seen = true; }
    } else if (tok.t === 'all') {
      first = lo; for (let j = lo; j <= n; j++) next[j] = 1;
    } else {
      for (let j = lo; j < n; j++) {
        if (!cur[j]) continue;
        const ch = s[j];
        const ok = tok.t === 'lit' ? ch === (icase ? tok.cf : tok.c) : tok.t === 'any' ? ch !== '/' : inClass(tok, ch, icase);
        if (ok) { next[j + 1] = 1; if (first < 0) first = j + 1; }
      }
    }
    if (first < 0) return false;
    lo = first; const tmp = cur; cur = next; next = tmp;
  }
  return cur[n] === 1;
}

// git's trim_trailing_spaces: the trailing run of spaces goes, unless the space before it is escaped.
function trimSpaces(line) {
  let last = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === ' ') { if (last < 0) last = i; }
    else if (c === '\\') { i++; if (i >= line.length) return line; last = -1; }
    else last = -1;
  }
  return last < 0 ? line : line.slice(0, last);
}

// Rules from the text of one ignore file: a Buffer (bytes, as git reads them) or a string.
export function parseIgnore(input) {
  let text = Buffer.isBuffer(input) ? input.toString('latin1') : bytes(String(input), false);
  if (text.startsWith('\xEF\xBB\xBF')) text = text.slice(3);
  const rules = [];
  for (let raw of text.split('\n')) {
    if (raw.endsWith('\r')) raw = raw.slice(0, -1);
    if (!raw || raw.startsWith('#')) continue;
    let line = trimSpaces(raw);
    let negate = false;
    if (line.startsWith('!')) { negate = true; line = line.slice(1); }
    let dirOnly = false;
    if (line.endsWith('/')) { dirOnly = true; line = line.slice(0, -1); }                     // one slash only
    if (!line) continue;
    const anchored = line.includes('/');
    const rule = { negate, dirOnly, anchored, toks: null, prefix: '', literal: null, suffix: null, deep: null };
    if (anchored) {
      if (line.startsWith('/')) line = line.slice(1);
      // The literal prefix is compared first, then the tokens after it (each prefix character is one token).
      const len = simpleLength(line), all = tokens(line);
      rule.prefix = line.slice(0, len); rule.toks = all && all.slice(len);
      const rest = line.slice(len);
      if (rule.toks?.[0]?.t === 'dirs' && rest.startsWith('**/') && rest.length > 3 && simpleLength(rest.slice(3)) === rest.length - 3) rule.deep = rest.slice(3);
    } else {
      const len = simpleLength(line);
      if (len === line.length) rule.literal = line;
      else if (line[0] === '*' && simpleLength(line.slice(1)) === line.length - 1) rule.suffix = line.slice(1);
      rule.toks = tokens(line);
    }
    // A literal tail of the tokens, to reject most names before the table walk.
    if (rule.toks) {
      let tail = '', tailf = '';
      for (let k = rule.toks.length - 1; k >= 0 && rule.toks[k].t === 'lit'; k--) { tail = rule.toks[k].c + tail; tailf = rule.toks[k].cf + tailf; }
      rule.tail = tail; rule.tailf = tailf;
    }
    // An invalid pattern still takes a place, matching nothing, so later rules keep their order.
    rules.push(rule);
    if (rules.length >= MAX_RULES) break;
  }
  return rules;
}

// local: the path relative to the rule's folder, in bytes; lf: the same folded when icase.
function matches(rule, local, lf, isDir, icase) {
  if (!rule.toks || (rule.dirOnly && !isDir)) return false;
  const s = icase ? lf : local;
  if (!rule.anchored) {
    const base = s.slice(s.lastIndexOf('/') + 1);
    if (rule.literal !== null) return base === (icase ? fold(rule.literal) : rule.literal);
    if (rule.suffix !== null) { const x = icase ? fold(rule.suffix) : rule.suffix; return base.length >= x.length && base.endsWith(x); }
    if (rule.tail && !base.endsWith(icase ? rule.tailf : rule.tail)) return false;
    return wild(rule.toks, base, icase);
  }
  const prefix = icase ? fold(rule.prefix) : rule.prefix;
  if (prefix && !s.startsWith(prefix)) return false;
  const rest = prefix ? s.slice(prefix.length) : s;
  if (!rule.toks.length) return rest === '';
  if (rule.deep !== null) { const x = icase ? fold(rule.deep) : rule.deep; return rest === x || rest.endsWith('/' + x); }
  if (rule.tail && !rest.endsWith(icase ? rule.tailf : rule.tail)) return false;
  return wild(rule.toks, rest, icase);
}

async function readSmall(file, encoding) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE) return null;
    return await fs.readFile(file, encoding);
  } catch { return null; }
}
const readRules = async file => { const buf = await readSmall(file); return buf === null ? [] : parseIgnore(buf); };
const exists = async file => { try { await fs.lstat(file); return true; } catch { return false; } };

// The common git dir of the repository whose top is `top` (a folder holding .git as a folder or as a file).
async function commonGitDir(top) {
  const dotgit = path.join(top, '.git');
  try {
    const stat = await fs.lstat(dotgit);
    if (stat.isDirectory()) return dotgit;
    if (!stat.isFile()) return null;
  } catch { return null; }
  const text = await readSmall(dotgit, 'utf8');
  const m = text?.match(/^gitdir:\s*(.+?)\s*$/m);
  if (!m) return null;
  const gitdir = path.resolve(top, m[1]);
  const common = (await readSmall(path.join(gitdir, 'commondir'), 'utf8'))?.trim();
  return common ? path.resolve(gitdir, common) : gitdir;
}

// Boolean keys of [core] in a git config: a bare key is true, as in git.
function coreFlags(config) {
  const out = { ignorecase: false, precomposeunicode: false };
  if (!config) return out;
  let core = false;
  for (let line of config.split(/\r?\n/)) {
    const section = line.match(/^\s*\[\s*([^\]\s"]+)[^\]]*\]/);
    if (section) { core = section[1].toLowerCase() === 'core'; line = line.slice(section[0].length); }
    if (!core) continue;
    const kv = line.match(/^\s*(ignorecase|precomposeunicode)\s*(?:=\s*([^\s#;]*))?\s*(?:[#;].*)?$/i);
    if (kv) out[kv[1].toLowerCase()] = kv[2] === undefined || ['true', 'yes', 'on', '1'].includes(kv[2].toLowerCase());
  }
  return out;
}

// Whether a folder is ignored by levels kept as {dir, rules}: `abs` is its absolute path.
function dirIgnored(levels, abs, ctx) {
  for (let i = levels.length - 1; i >= 0; i--) {
    const rel = path.relative(levels[i].dir, abs).split(path.sep).join('/');
    const local = bytes(rel, ctx.precompose), lf = ctx.icase ? fold(local) : local;
    for (let k = levels[i].rules.length - 1; k >= 0; k--) { const r = levels[i].rules[k]; if (matches(r, local, lf, true, ctx.icase)) return !r.negate; }
  }
  return false;
}

// The rules that apply to the whole project before its own .gitignore files: info/exclude, the .gitignore files of
// the folders between the repository top and the project, core.ignorecase and core.precomposeunicode. Outside a
// repository: none. `outerDropped` says the outer rules ignored the project itself and were left out.
export async function workspaceIgnore(root) {
  let top = null, dir = root;
  for (let i = 0; i < MAX_PARENTS; i++) {
    if (await exists(path.join(dir, '.git'))) { top = dir; break; }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (!top) return { levels: [], icase: false, precompose: false, outerDropped: false };
  const gitdir = await commonGitDir(top);
  const flags = coreFlags(gitdir ? await readSmall(path.join(gitdir, 'config'), 'utf8') : null);
  const ctx = { icase: flags.ignorecase, precompose: flags.precomposeunicode };
  const raw = [];
  if (gitdir) { const rules = await readRules(path.join(gitdir, 'info', 'exclude')); if (rules.length) raw.push({ dir: top, rules }); }
  let dropped = false;
  for (let d = top; d !== root; ) {
    const rel = path.relative(d, root);
    if (!rel || rel.startsWith('..')) break;
    const rules = await readRules(path.join(d, '.gitignore'));
    if (rules.length) raw.push({ dir: d, rules });
    const next = path.join(d, rel.split(path.sep)[0]);
    if (next === d) break;
    // git does not enter an ignored folder: if this one is, nothing under the project would be listed.
    if (raw.length && dirIgnored(raw, next, ctx)) { dropped = true; break; }
    d = next;
  }
  const prefixOf = d => { const r = path.relative(d, root).split(path.sep).join('/'); return r ? r + '/' : ''; };
  const levels = dropped ? [] : raw.map(l => ({ prefix: prefixOf(l.dir), rules: l.rules }));
  return { levels, icase: ctx.icase, precompose: ctx.precompose, outerDropped: dropped };
}

// The rules of one folder `base` of the project (relative to the project root, '' for the root itself). A nested
// repository's info/exclude comes before its .gitignore.
export async function ignoreLevel(root, base) {
  const folder = path.join(root, base);
  let rules = await readRules(path.join(folder, '.gitignore'));
  if (base) {
    const gitdir = await exists(path.join(folder, '.git')) ? await commonGitDir(folder) : null;
    if (gitdir) rules = [...await readRules(path.join(gitdir, 'info', 'exclude')), ...rules];
  }
  return rules.length ? { base, rules } : null;
}

// Whether `relative` (posix, relative to the project root) is ignored by the levels that apply to its folder,
// outermost first. The last matching rule wins, and a deeper level comes after a shallower one. `opts` is the
// result of workspaceIgnore (or a boolean for icase alone).
export function ignored(levels, relative, isDir, opts = false) {
  const icase = typeof opts === 'boolean' ? opts : !!opts?.icase, nfc = typeof opts === 'object' && !!opts?.precompose;
  const rb = bytes(relative, nfc);
  // The last matching rule decides, so the search runs from the last rule of the deepest level and stops there.
  for (let i = levels.length - 1; i >= 0; i--) {
    const level = levels[i];
    if (level.nfc !== nfc) { level.nfc = nfc; level.pb = level.prefix !== undefined ? bytes(level.prefix, nfc) : null; level.bl = level.base ? bytes(level.base, nfc).length + 1 : 0; }
    const local = level.pb !== null ? level.pb + rb : level.bl ? rb.slice(level.bl) : rb;
    const lf = icase ? fold(local) : local;
    for (let k = level.rules.length - 1; k >= 0; k--) { const r = level.rules[k]; if (matches(r, local, lf, isDir, icase)) return !r.negate; }
  }
  return false;
}
