// Token usage of one Claude Code transcript (a .jsonl file), per model, and its list-price cost.
// Offline. A transcript repeats the usage of one API response on every row of that response, so rows are
// grouped by message id and the last row of each id is counted once.
import { readFileSync } from 'node:fs';

export const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h'];
const zero = () => ({ turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheWriteUnsplit: 0 });

export function usageOfRows(rows) {
  const byId = new Map(); let first = null, last = null, toolCalls = 0; let anon = 0;
  for (const row of rows) {
    if (row.timestamp) { const t = Date.parse(row.timestamp); if (Number.isFinite(t)) { first = first === null ? t : Math.min(first, t); last = last === null ? t : Math.max(last, t); } }
    const m = row.message;
    if (row.type !== 'assistant' || !m || !m.usage) continue;
    if (Array.isArray(m.content)) toolCalls += m.content.filter((c) => c && c.type === 'tool_use').length;
    byId.set(m.id ?? `anon-${anon++}`, m);
  }
  const models = {};
  for (const m of byId.values()) {
    if (m.model === '<synthetic>') continue;
    const u = m.usage, t = (models[m.model ?? 'unknown'] ??= zero());
    t.turns += 1; t.input += u.input_tokens ?? 0; t.output += u.output_tokens ?? 0; t.cacheRead += u.cache_read_input_tokens ?? 0;
    const c = u.cache_creation;
    if (c && (c.ephemeral_5m_input_tokens !== undefined || c.ephemeral_1h_input_tokens !== undefined)) { t.cacheWrite5m += c.ephemeral_5m_input_tokens ?? 0; t.cacheWrite1h += c.ephemeral_1h_input_tokens ?? 0; }
    else t.cacheWriteUnsplit += u.cache_creation_input_tokens ?? 0;
  }
  return { models, toolCalls, seconds: first === null ? null : Math.round((last - first) / 1000) };
}

export function usageOfFile(file) {
  const rows = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch { /* a cut-off last line */ } }
  return usageOfRows(rows);
}

// Cost in USD at list prices, or null when a model has no price. Cache writes whose lifetime the transcript does
// not state are priced as 5-minute writes (the lower price) and reported in `unsplitCacheWriteTokens`.
export function costOf(models, prices) {
  let usd = 0, unsplit = 0;
  for (const [model, t] of Object.entries(models)) {
    const p = prices.models[model]; if (!p) return { usd: null, missingPrice: model };
    usd += (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + (t.cacheWrite5m + t.cacheWriteUnsplit) * p.cacheWrite5m + t.cacheWrite1h * p.cacheWrite1h) / 1e6;
    unsplit += t.cacheWriteUnsplit;
  }
  return { usd: Math.round(usd * 10000) / 10000, unsplitCacheWriteTokens: unsplit };
}
