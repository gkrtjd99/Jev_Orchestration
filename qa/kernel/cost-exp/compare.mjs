#!/usr/bin/env node
// The pre-registered reading of the cost experiment (PROTOCOL.md sections 5 and 6) for the three arm files written
// by analyze.mjs. Offline, read-only, deterministic: the same three files always give the same text.
//   node compare.mjs --n <armN.json> --r <armR.json> --l <armL.json> [--json]
// Prints
//   - tasks passed per arm, and the failed check names of every task that did not pass;
//   - list-price USD per arm: total, task subagents, Main (and subagent runs that belong to no task, if any);
//   - for each pair of arms the ratio of the total costs and the rule-12 verdict: a ratio below 1.2 is
//     "not distinguishable", 1.2 or more is "difference";
//   - rule 14: the pass-count reading (a difference of 1 is "not distinguishable" for quality) and the cost ratio
//     over the tasks BOTH arms passed (required when the pass counts differ);
//   - rule 15: the comparison restricted to the tasks that really ran as a light profile in arm L, next to the
//     whole-arm numbers, and the statement that L says nothing about the light profile when fewer than 5 tasks
//     ran as light;
//   - rule 5 of the first experiment: the comparison restricted to tasks routed and applied in both R and L;
//   - a per-task table, tokens per model (tokens of different models are never added), routing, judge, time.
// Money comes from the arm files (analyze.mjs priced them with prices.json). This tool prices nothing itself.
// A cost over a subset of tasks is the sum of the per-task SUBAGENT costs: Main's cost cannot be assigned to a task.
// A ratio is always the higher cost divided by the lower one, so it is 1 or more; which arm is higher is named.
// The verdict is decided on the costs in units of 0.0001 USD with integer arithmetic (no floating-point edge).
// Descriptive only: one run per arm, ten tasks. No significance, no generalisation.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const COST_RATIO_THRESHOLD = 1.2;
export const MIN_LIGHT_TASKS = 5;
const ARM_ORDER = ['N', 'R', 'L'];
const TOKEN_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h', 'cacheWriteUnsplit'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const show = (value) => (value === null || value === undefined ? '-' : String(value));
const count = (n) => (n === null || n === undefined ? '-' : n.toLocaleString('en-US'));
const seconds = (ms) => (ms === null || ms === undefined ? '-' : `${Math.round(ms / 1000)}s`);
const money = (usd) => (usd === null || usd === undefined ? '-' : `$${usd.toFixed(4)}`);
const shortModel = (model) => (model ? model.replace(/^claude-/, '') : '-');
const shortProfile = (profile) => (profile ? profile.replace(/^jev4_/, '').replace(/_[0-9a-f]{10}$/, '') : '-');
const units = (usd) => Math.round(usd * 10000);
const round4 = (usd) => Math.round(usd * 10000) / 10000;

function table(headers, rows) {
  const widths = headers.map((header, i) => Math.max(header.length, ...rows.map((row) => String(row[i]).length)));
  const line = (cells) => cells.map((cell, i) => String(cell).padEnd(widths[i])).join('  ').trimEnd();
  return [line(headers), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

/**
 * Two costs -> ratio (higher / lower, >= 1), which side is higher, and the rule-12 verdict.
 * A cost that is unknown (null) or not positive gives no ratio and the verdict "not computable".
 */
export function costReading(a, b) {
  if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b) || units(a) <= 0 || units(b) <= 0) {
    return { a: a ?? null, b: b ?? null, ratio: null, higher: null, verdict: 'not computable' };
  }
  const [x, y] = [units(a), units(b)];
  const [low, high] = x <= y ? [x, y] : [y, x];
  // high / low < 1.2  <=>  10 * high < 12 * low
  return { a, b, ratio: high / low, higher: x === y ? 'equal' : x > y ? 'a' : 'b', verdict: 10 * high < 12 * low ? 'not distinguishable' : 'difference' };
}

/** Sum of the per-task subagent cost over `ids` in one arm; null when any of those tasks has no known cost. */
export function subsetCost(arm, ids) {
  let sum = 0;
  const unknown = [];
  for (const id of ids) {
    const usd = arm.tasks.find((task) => task.id === id)?.subagent?.usd;
    if (typeof usd === 'number') sum += usd; else unknown.push(id);
  }
  return { tasks: ids.length, usd: unknown.length ? null : round4(sum), unknown };
}

function armSummary(arm) {
  const t = arm.totals;
  return {
    arm: arm.arm, name: arm.armName, tasks: t.tasks, delegated: t.delegated, done: t.done, passed: t.passed, notPassed: t.notPassed ?? [],
    usd: { total: t.usd.total, subagents: t.usd.subagents, main: t.usd.main, unlinkedSubagents: t.usd.unlinkedSubagents, missingPrices: t.usd.missingPrices ?? [], unsplitCacheWriteTokens: t.usd.unsplitCacheWriteTokens ?? null },
    subagentTokensByModel: t.subagentTokensByModel ?? {}, subagentsByEffectiveModel: t.subagentsByEffectiveModel ?? {}, mainByModel: arm.main?.tokensByModel ?? {},
    subagentApiTurns: t.subagentApiTurns ?? null, subagentToolCalls: t.subagentToolCalls ?? null,
    mainApiTurns: arm.main?.apiTurns ?? null, mainEfforts: arm.main?.efforts ?? null, mainWallMs: arm.main?.wallMs ?? null,
    agentCalls: arm.main?.agentCalls ?? null, refusedCalls: arm.main?.refusedCalls ?? null, launchedCalls: arm.main?.launchedCalls ?? null, strayAgentCalls: arm.main?.strayAgentCalls ?? null,
    otherToolCalls: arm.main?.otherToolCalls ?? null, prompt: arm.main?.prompt ?? null,
    subagentWallMs: t.subagentWallMs, subagentEndToEndMs: t.subagentEndToEndMs, armWallMs: t.armWallMs ?? null,
    routing: t.routing, light: t.light ?? null, judge: t.judge, noRoutingCheck: t.noRoutingCheck ?? null, unlinkedSubagents: t.unlinkedSubagents,
    turnsWithoutUsage: t.turnsWithoutUsage ?? null, sharedSubagentRuns: t.sharedSubagentRuns ?? [],
    linkedAfterNormalising: t.linkedAfterNormalising ?? [], host: arm.host, warnings: arm.warnings.length, taskNotes: arm.tasks.reduce((n, row) => n + row.notes.length, 0),
    unattributedChanges: arm.unattributedChanges?.length ?? null,
  };
}

export function compareArms(arms) {
  for (const key of ARM_ORDER) {
    if (!isObject(arms[key]) || !Array.isArray(arms[key].tasks) || !isObject(arms[key].totals?.usd)) throw new Error(`arm ${key}: not an arm file written by cost-exp/analyze.mjs`);
    if (arms[key].arm !== key) throw new Error(`the file given as arm ${key} was analysed as arm ${arms[key].arm}`);
  }
  const same = (pick) => new Set(ARM_ORDER.map((key) => JSON.stringify(pick(arms[key]) ?? null))).size === 1;
  const ids = arms.N.tasks.map((task) => task.id);
  const tasks = ids.map((id) => {
    const row = { id };
    for (const key of ARM_ORDER) {
      const task = arms[key].tasks.find((entry) => entry.id === id) ?? null;
      row.lang ??= task?.lang; row.kind ??= task?.kind;
      row[key] = task ? {
        delegated: task.delegation.delegated, done: task.counted.done, passed: task.counted.passed, failed: task.check.failed ?? null,
        agentType: task.subagent?.agentType ?? null, model: task.subagent?.model ?? null, effort: task.subagent?.effort ?? null,
        tokens: task.subagent?.tokens ?? null, usd: task.subagent?.usd ?? null, apiTurns: task.subagent?.apiTurns ?? null, toolCalls: task.subagent?.toolCalls ?? null,
        wallMs: task.subagent?.wallMs ?? null, endToEndMs: task.subagent?.endToEndMs ?? null,
        agentCalls: task.delegation.agentCalls, refusedCalls: task.delegation.refusedCalls, linkedBy: task.delegation.linkedBy ?? null,
        routed: task.route ? task.route.recorded : null, deferred: task.route ? task.route.deferred : null, deferReason: task.route?.deferReason ?? null,
        profile: task.route?.profile ?? null, slot: task.route?.tier ?? null, applied: task.route?.applied ?? null, judgeRequests: task.judge?.requests ?? null,
        ranAsLight: key === 'L' ? task.ranAsLightProfile ?? null : null, notLightReason: key === 'L' ? task.notLightReason ?? null : null,
      } : null;
    }
    return row;
  });
  const summaries = Object.fromEntries(ARM_ORDER.map((key) => [key, armSummary(arms[key])]));

  // Rule 15: the tasks that really ran as a light profile in L. Everything else in L ran as the default model.
  const lightIds = tasks.filter((row) => row.L?.ranAsLight === true).map((row) => row.id);
  const notLight = tasks.filter((row) => row.L?.ranAsLight !== true).map((row) => ({ id: row.id, reason: row.L?.ranAsLight === null ? `unknown (${row.L.notLightReason ?? 'no record'})` : row.L?.notLightReason ?? 'no record' }));
  const subsetOf = (set) => Object.fromEntries(ARM_ORDER.map((key) => [key, { ...subsetCost(arms[key], set), passed: tasks.filter((row) => set.includes(row.id) && row[key]?.passed).length }]));
  const lightOnly = subsetOf(lightIds);
  // Rule 5 of the first experiment: tasks whose route was deferred or not applied in R or in L are left out of the
  // routed-only comparison in all three arms, and kept in the arm totals.
  const routedIds = tasks.filter((row) => ['R', 'L'].every((key) => row[key] && row[key].routed === true && row[key].applied !== false)).map((row) => row.id);
  const routedOnly = subsetOf(routedIds);

  const pairs = [];
  for (let i = 0; i < ARM_ORDER.length; i += 1) for (let j = i + 1; j < ARM_ORDER.length; j += 1) {
    const [a, b] = [ARM_ORDER[i], ARM_ORDER[j]];
    const named = (reading) => ({ ...reading, higher: reading.higher === 'a' ? a : reading.higher === 'b' ? b : reading.higher });
    const read = (x, y) => named(costReading(x, y));
    const both = tasks.filter((row) => row[a]?.passed && row[b]?.passed).map((row) => row.id);
    const onlyIn = (x, y) => tasks.filter((row) => row[x]?.passed && !row[y]?.passed).map((row) => ({ id: row.id, failedIn: y, failed: row[y]?.delegated === false ? ['not delegated'] : row[y]?.failed ?? null }));
    const difference = Math.abs(summaries[a].passed - summaries[b].passed);
    const [bothA, bothB] = [subsetCost(arms[a], both), subsetCost(arms[b], both)];
    pairs.push({
      arms: [a, b],
      total: read(summaries[a].usd.total, summaries[b].usd.total),
      subagents: read(summaries[a].usd.subagents, summaries[b].usd.subagents),
      main: read(summaries[a].usd.main, summaries[b].usd.main),
      passed: [summaries[a].passed, summaries[b].passed], passDifference: difference,
      quality: difference === 0 ? 'same pass count' : difference === 1 ? 'not distinguishable' : 'difference',
      passedOnlyIn: { [a]: onlyIn(a, b), [b]: onlyIn(b, a) },
      bothPassed: { required: difference !== 0, tasks: both, unknown: { [a]: bothA.unknown, [b]: bothB.unknown }, ...read(bothA.usd, bothB.usd) },
      lightOnly: { tasks: lightIds.length, unknown: { [a]: lightOnly[a].unknown, [b]: lightOnly[b].unknown }, ...read(lightOnly[a].usd, lightOnly[b].usd) },
      routedOnly: { tasks: routedIds.length, unknown: { [a]: routedOnly[a].unknown, [b]: routedOnly[b].unknown }, ...read(routedOnly[a].usd, routedOnly[b].usd) },
    });
  }
  return {
    schema: 1, experiment: 'cost-exp', arms: ARM_ORDER,
    sameCheckerAndTasks: same((arm) => [arm.checker?.version, arm.checker?.tasksFile, arm.checker?.taskIds]), samePrices: same((arm) => arm.prices?.sha256),
    prices: arms.N.prices ?? null, tasks, summaries,
    rules: {
      12: `two arms whose total cost ratio is below ${COST_RATIO_THRESHOLD} are "not distinguishable"; ${COST_RATIO_THRESHOLD} or more is a "difference". The cost of one task is never used to rank arms`,
      14: 'when the pass counts of two arms differ, the cost ratio over the tasks both arms passed is given next to the total ratio; a pass difference of 1 is "not distinguishable" for quality (single runs)',
      15: `a delegation of arm L that did not run as a light profile ran as the default model: it stays in L's total and is left out of the light-only comparison in all three arms. With fewer than ${MIN_LIGHT_TASKS} light tasks L says nothing about the cost of the light profile`,
    },
    pairs,
    light: { tasks: lightIds, notLight, enough: lightIds.length >= MIN_LIGHT_TASKS, arms: lightOnly,
      statement: lightIds.length >= MIN_LIGHT_TASKS ? null : `Only ${lightIds.length} of ${tasks.length} tasks ran as a light profile in arm L (fewer than ${MIN_LIGHT_TASKS}): arm L says nothing about the cost of the light profile.` },
    routedComparison: { rule: 'tasks whose route was deferred or not applied in arm R or arm L are left out here and kept in the arm totals', tasks: routedIds, excluded: ids.filter((id) => !routedIds.includes(id)), arms: routedOnly },
    ceiling: ARM_ORDER.every((key) => summaries[key].passed === summaries[key].tasks),
    reading: 'Descriptive only: one run per arm, ten model-authored synthetic tasks, list prices (not a bill). No significance claim and no generalisation.',
  };
}

export function render(result) {
  const out = [];
  const arms = result.arms;
  const S = result.summaries;
  const ratio = (reading) => (reading.ratio === null ? 'not computable' : `${reading.ratio.toFixed(3)}x${reading.higher === 'equal' ? ' (equal)' : ` (${reading.higher} higher)`}`);
  const unknownOf = (part) => Object.entries(part.unknown ?? {}).filter(([, list]) => list.length).map(([key, list]) => `no known cost in ${key}: ${list.join(', ')}`).join('; ');
  out.push('Cost experiment (task set 2, dev): three arms, one run each, 10 model-authored synthetic tasks.');
  out.push(`Money is list-price USD from prices.json (source: ${show(result.prices?.source)}; checked: ${show(result.prices?.checked)}). It converts token counts of different models into one number; it is not what anyone was billed. Judge requests are not priced.`);
  out.push('Descriptive numbers only: no significance, no generalisation. A cost is read together with the pass count of its arm, never alone.');
  out.push('Known arm differences: in R and L every rewritten delegation costs Main one extra round trip (inside the Main cost); R and L subagents get a profile text and a routing packet;');
  out.push('L is a patched install (the rule that keeps uncertain, sensitive or broad work off the light slot is disabled): it is not the behaviour of the product.');
  if (!result.sameCheckerAndTasks) out.push('WARNING: the arm files were produced with different checker or task versions. They are not comparable.');
  if (!result.samePrices) out.push('WARNING: the arm files were priced with different price tables. Their costs are not comparable.');
  const nCheck = S.N.noRoutingCheck;
  if (nCheck && nCheck.clean !== true) {
    const unknownRuns = (nCheck.agentTypeUnknown?.length ?? 0) + (nCheck.otherSubagentRunsTypeUnknown ?? 0);
    out.push(nCheck.clean === false
      ? `WARNING: arm N did not run as a no-routing arm (refused calls: ${show(nCheck.refusedCalls)}; first call as another agent type: ${nCheck.firstCallAsOtherType.join(', ') || 'none'}; launched as another agent type: ${nCheck.launchedAsOtherType.join(', ') || 'none'}; ran as another agent type: ${nCheck.ranAsOtherType.join(', ') || 'none'}; Agent calls of any kind asking for another agent type: ${show(nCheck.agentCallsAsOtherType)}; other subagent runs as another agent type: ${show(nCheck.otherSubagentRunsAsOtherType)}; routing events in its state dir: ${show(nCheck.routingEventsInStateDir)}). Its numbers are not a no-routing baseline.`
      : `WARNING: whether arm N ran without hooks could not be checked (${unknownRuns ? `the agent type of ${unknownRuns} launched subagent run(s) is not on record` : 'no Main transcript'}). Its numbers are not established as a no-routing baseline.`);
  }
  for (const key of arms) {
    const without = S[key].turnsWithoutUsage;
    if (without && (without.subagents || without.main || without.unlinkedSubagents)) out.push(`WARNING: arm ${key} has API turns without usage (task subagents ${show(without.subagents)}, Main ${show(without.main)}, other subagent runs ${show(without.unlinkedSubagents)}). What was measured is a lower bound: that cost and the arm total are unknown, and no ratio or verdict is given for them.`);
    for (const ids of S[key].sharedSubagentRuns) out.push(`WARNING: arm ${key}: one Agent call carried the tasks ${ids.join(', ')} together. Their subagent is counted once in the arm total; no cost is attributed to those tasks, so comparisons over task subsets that contain them are not computable.`);
    const wrongModel = S[key].routing?.modelNotAsRouted ?? [];
    if (wrongModel.length) out.push(`WARNING: arm ${key}: the subagent of ${wrongModel.join(', ')} ran under the routed profile's agent type but on another model than the route's backend${key === 'L' ? ' (not counted as a light run)' : ''}.`);
  }

  out.push('');
  out.push('1. Tasks passed (the checker\'s `passed`; a task Main did not delegate is not passed).');
  out.push(table(['arm', 'passed', 'done', 'delegated'], arms.map((key) => [`${key} ${S[key].name}`, `${S[key].passed}/${S[key].tasks}`, `${S[key].done}/${S[key].tasks}`, `${S[key].delegated}/${S[key].tasks}`])));
  if (result.ceiling) out.push('Every arm passed every task: the costs below are costs of the same passes.');
  for (const key of arms) for (const entry of S[key].notPassed) {
    out.push(`  ${key} ${entry.id} not passed: ${entry.delegated === false ? 'not delegated' : (entry.failed ?? []).length ? entry.failed.join(' | ') : 'no failed check recorded'}`);
  }

  out.push('');
  out.push('2. Primary outcome: list-price cost per arm (USD). total = task subagents + Main (+ subagent runs that belong to no task).');
  out.push(table(['arm', 'passed', 'total', 'subagents', 'Main', 'other subagent runs', 'cache writes priced as 5m (tokens: subagents / Main)', 'not priced'], arms.map((key) => {
    const s = S[key];
    const unsplit = s.usd.unsplitCacheWriteTokens;
    return [key, `${s.passed}/${s.tasks}`, money(s.usd.total), money(s.usd.subagents), money(s.usd.main), s.unlinkedSubagents?.files ? `${money(s.usd.unlinkedSubagents)} (${s.unlinkedSubagents.files} run(s))` : 'none',
      unsplit ? `${count(unsplit.subagents)} / ${count(unsplit.main)}` : '-', s.usd.missingPrices.join(', ') || 'nothing'];
  })));
  for (const key of arms) if (S[key].usd.total === null) out.push(`  ${key}: the total is unknown${S[key].usd.missingPrices.length ? ` (no list price for ${S[key].usd.missingPrices.join(', ')})` : S[key].turnsWithoutUsage && (S[key].turnsWithoutUsage.subagents || S[key].turnsWithoutUsage.main || S[key].turnsWithoutUsage.unlinkedSubagents) ? ' (API turns without usage: the measured part is a lower bound, not the cost; see the arm file)' : ' (a part of it could not be measured; see the arm file)'}. Nothing is guessed.`);

  out.push('');
  out.push(`3. Rule 12, total cost: ${result.rules[12]}.`);
  for (const pair of result.pairs) {
    const [a, b] = pair.arms;
    out.push(`  ${a} vs ${b}: ${money(pair.total.a)} vs ${money(pair.total.b)}, ratio ${ratio(pair.total)} -> ${pair.total.verdict}   [subagents only ${ratio(pair.subagents)}; Main only ${ratio(pair.main)}]`);
  }

  out.push('');
  out.push(`4. Rule 14, pass counts and the cost over tasks both arms passed (subagent cost; Main's cost cannot be assigned to a task): ${result.rules[14]}.`);
  for (const pair of result.pairs) {
    const [a, b] = pair.arms;
    const why = (entry) => (entry.failed === null ? 'no checker result' : entry.failed[0] === 'not delegated' ? 'not delegated' : `${entry.failed.length} failed check(s), named in section 1`);
    const only = [a, b].flatMap((key) => pair.passedOnlyIn[key].map((entry) => `${entry.id} passed only in ${key} (in ${entry.failedIn}: ${why(entry)})`)).join('; ');
    out.push(`  ${a} vs ${b}: passed ${pair.passed[0]} vs ${pair.passed[1]}, difference ${pair.passDifference} -> quality: ${pair.quality}${only ? `. ${only}` : ''}`);
    const note = unknownOf(pair.bothPassed);
    out.push(`    cost over the ${pair.bothPassed.tasks.length} task(s) both passed${pair.bothPassed.required ? ' (required: the pass counts differ)' : ''}: ${money(pair.bothPassed.a)} vs ${money(pair.bothPassed.b)}, ratio ${ratio(pair.bothPassed)}${note ? ` [${note}]` : ''}`);
  }

  out.push('');
  out.push(`5. Rule 15, light profile: ${result.rules[15]}.`);
  out.push(`  Ran as a light profile in L: ${result.light.tasks.length} of ${result.tasks.length} (${result.light.tasks.join(', ') || 'none'}).`);
  out.push(`  Not as light in L: ${result.light.notLight.map((entry) => `${entry.id} (${entry.reason})`).join(', ') || 'none'}.`);
  if (result.light.statement) out.push(`  ${result.light.statement}`);
  out.push('  Both numbers per arm: the whole arm, and the light-only tasks (subagent cost of those tasks in every arm).');
  out.push(table(['arm', 'whole arm: passed', 'total', 'subagents', 'light-only: tasks', 'passed', 'subagents'], arms.map((key) => {
    const part = result.light.arms[key];
    return [key, `${S[key].passed}/${S[key].tasks}`, money(S[key].usd.total), money(S[key].usd.subagents), part.tasks, `${part.passed}/${part.tasks}`, money(part.usd)];
  })).split('\n').map((line) => `  ${line}`).join('\n'));
  for (const pair of result.pairs) {
    const [a, b] = pair.arms;
    const note = unknownOf(pair.lightOnly);
    out.push(`  ${a} vs ${b}: whole arm ${ratio(pair.total)} (subagents only ${ratio(pair.subagents)}); light-only ${money(pair.lightOnly.a)} vs ${money(pair.lightOnly.b)}, ratio ${ratio(pair.lightOnly)}${note ? ` [${note}]` : ''}`);
  }

  out.push('');
  out.push(`6. Routed-only comparison (rule 5 of the first experiment: ${result.routedComparison.rule}). Left out: ${result.routedComparison.excluded.join(', ') || 'none'}.`);
  out.push(table(['arm', 'tasks kept', 'passed', 'subagents'], arms.map((key) => { const part = result.routedComparison.arms[key]; return [key, part.tasks, `${part.passed}/${part.tasks}`, money(part.usd)]; })));
  for (const pair of result.pairs) out.push(`  ${pair.arms[0]} vs ${pair.arms[1]}: ratio ${ratio(pair.routedOnly)}`);

  out.push('');
  out.push('7. Per task: checker result (P = passed, D = done but a hidden check failed, x = not done, - = not delegated), how the subagent ran, subagent cost, API turns / tool calls / wall time.');
  out.push('   The cost of a single task is not used to rank arms (rule 12).');
  const mark = (cell) => (!cell ? '?' : cell.delegated === false ? '-' : cell.passed ? 'P' : cell.done ? 'D' : 'x');
  const how = (cell, key) => {
    if (!cell || cell.delegated === false) return '-';
    const setting = `${shortModel(cell.model)}/${show(cell.effort)}`;
    if (key === 'N') return cell.agentType && cell.agentType !== 'general-purpose' ? `${setting} [RAN AS ${shortProfile(cell.agentType)}: not a no-routing run]` : setting;
    return cell.routed ? `${shortProfile(cell.profile)}${cell.applied === false ? ' (NOT APPLIED)' : ''} -> ${setting}` : `${cell.deferred ? `deferred:${show(cell.deferReason)}` : 'no route'} -> ${setting}`;
  };
  const work = (cell) => (!cell || cell.delegated === false ? '-' : `${show(cell.apiTurns)}t/${show(cell.toolCalls)}c/${seconds(cell.wallMs)}`);
  out.push(table(['task', 'lang', 'kind', ...arms.flatMap((key) => [key, `${key} ran as`, `${key} USD`, `${key} turns/calls/wall`])],
    result.tasks.map((row) => [row.id, show(row.lang), show(row.kind), ...arms.flatMap((key) => [mark(row[key]), how(row[key], key), money(row[key]?.usd), work(row[key])])])));
  out.push('');
  out.push('   Subagent tokens per task: input / output / cache read / cache write 5m / cache write 1h / cache write without a stated lifetime.');
  const tokens = (cell) => (cell?.tokens && TOKEN_KEYS.some((key) => cell.tokens[key] !== null) ? TOKEN_KEYS.map((key) => count(cell.tokens[key])).join(' / ') : '-');
  out.push(table(['task', ...arms], result.tasks.map((row) => [row.id, ...arms.map((key) => tokens(row[key]))])));
  const normalised = arms.flatMap((key) => S[key].linkedAfterNormalising.map((id) => `${key} ${id}`));
  if (normalised.length) out.push(`   Linked to the task only after normalising whitespace or full-width / ASCII variants: ${normalised.join(', ')}.`);

  out.push('');
  out.push('8. Tokens per model. One line per arm and model; tokens of different models are never added together.');
  const modelLine = (key, where, model, b) => [key, where, model, show(b.turns), count(b.input), count(b.output), count(b.cacheRead), count(b.cacheWrite5m), count(b.cacheWrite1h), count(b.cacheWriteUnsplit), money(b.usd)];
  const modelRows = arms.flatMap((key) => [
    ...Object.entries(S[key].subagentTokensByModel).map(([model, b]) => modelLine(key, 'task subagents', model, b)),
    ...Object.entries(S[key].unlinkedSubagents?.tokensByModel ?? {}).map(([model, b]) => modelLine(key, 'other subagent runs', model, b)),
    ...Object.entries(S[key].mainByModel).map(([model, b]) => modelLine(key, 'Main', model, b)),
  ]);
  out.push(table(['arm', 'where', 'model', 'API turns', 'input', 'output', 'cache read', 'cache write 5m', 'cache write 1h', 'cache write ?', 'USD'], modelRows.length ? modelRows : [['-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-']]));
  out.push('   Subagents by the model the host recorded in their rows:');
  const effective = arms.flatMap((key) => Object.entries(S[key].subagentsByEffectiveModel).map(([model, b]) => [key, model, b.tasks, `${b.passed}/${b.tasks}`, show(b.toolCalls), seconds(b.wallMs)]));
  out.push(table(['arm', 'model', 'tasks', 'passed', 'tool calls', 'wall'], effective.length ? effective : [['-', '-', '-', '-', '-', '-']]));

  out.push('');
  out.push('9. Main session: Agent calls and host refusals (in R and L a rewritten call is refused once and issued again).');
  out.push(table(['arm', 'effort', 'API turns', 'Agent calls', 'refused', 'launched', 'without a task text', 'other tools used', 'first message beyond the pre-registered prompt'], arms.map((key) => {
    const s = S[key];
    const other = Object.entries(s.otherToolCalls ?? {}).map(([name, n]) => `${name} x${n}`).join(', ') || 'none';
    const p = s.prompt;
    const extra = !p ? '-' : p.containsMainPrompt !== true ? 'MAIN PROMPT NOT FOUND' : p.sessionPromptOnFile
      ? (p.containsSessionPrompt ? `${show(p.extraCharactersBeyondSessionPrompt)} chars` : 'SESSION PROMPT NOT FOUND')
      : `${show(p.extraCharactersBeyondMainPrompt)} chars beyond the Main prompt (no session-prompt.txt)`;
    return [key, (s.mainEfforts ?? []).join(',') || '-', show(s.mainApiTurns), show(s.agentCalls), show(s.refusedCalls), show(s.launchedCalls), show(s.strayAgentCalls), other, extra];
  })));

  out.push('');
  out.push('10. Routing and judge (arms with hooks). Judge requests are counted, not priced; judge tokens are null when the decision log carries no usage.');
  out.push(table(['arm', 'routed', 'applied', 're-issued', 'deferred (reason)', 'slots', 'judge requests', 'judge in', 'judge out', 'judge latency'], ['R', 'L'].map((key) => {
    const s = S[key];
    const deferred = s.routing ? s.routing.deferred.map((entry) => `${entry.id} (${show(entry.reason)})`).join(', ') || 'none' : '-';
    const slots = s.routing ? Object.entries(s.routing.slots ?? {}).map(([slot, n]) => `${slot} x${n}`).join(', ') || '-' : '-';
    return [key, show(s.routing?.routed), show(s.routing?.applied), show(s.routing?.reissued), deferred, slots,
      show(s.judge?.all.requests), count(s.judge?.all.inputTokens), count(s.judge?.all.outputTokens), seconds(s.judge?.all.latencyMs)];
  })));
  for (const key of ['R', 'L']) {
    const profiles = Object.entries(S[key].routing?.profiles ?? {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    out.push(`  ${key} routed profiles: ${profiles.map(([profile, n]) => `${shortProfile(profile)} x${n}`).join(', ') || '-'}${S[key].routing?.notApplied.length ? `; NOT APPLIED: ${S[key].routing.notApplied.join(', ')}` : ''}`);
  }

  out.push('');
  out.push('11. Time (reference only: the three sessions may have run at the same time). Subagents = sum of each subagent\'s first to last row; end to end = first Agent call of a task to its subagent\'s last row; arm = first Agent call to the last subagent row.');
  out.push(table(['arm', 'subagents', 'end to end', 'arm', 'Main session'], arms.map((key) => [key, seconds(S[key].subagentWallMs), seconds(S[key].subagentEndToEndMs), seconds(S[key].armWallMs), seconds(S[key].mainWallMs)])));

  out.push('');
  for (const key of arms) {
    const s = S[key];
    out.push(`${key}: host ${JSON.stringify(s.host)}; ${s.warnings} warning(s), ${s.taskNotes} task note(s), ${show(s.unattributedChanges)} unattributed change(s), ${s.unlinkedSubagents?.files ?? 0} subagent run(s) that belong to no task. Read the arm file for the text.`);
  }
  return out.join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, '');
    if (key === 'json') args.json = true; else { args[key] = argv[i + 1]; i += 1; }
  }
  if (!args.n || !args.r || !args.l) { console.error('usage: compare.mjs --n <armN.json> --r <armR.json> --l <armL.json> [--json]'); process.exit(64); }
  const read = (file, what) => {
    let text;
    try { text = readFileSync(resolve(file), 'utf8'); } catch { console.error(`${what}: cannot read ${file}`); process.exit(1); }
    if (text.trim() === '') { console.error(`${what}: ${file} is empty (the command that should have written it failed; run it again and look at its error)`); process.exit(1); }
    try { return JSON.parse(text); } catch { console.error(`${what}: ${file} is not JSON`); process.exit(1); }
    return null;
  };
  let result;
  try { result = compareArms({ N: read(args.n, '--n'), R: read(args.r, '--r'), L: read(args.l, '--l') }); } catch (error) { console.error(error.message); process.exit(1); }
  process.stdout.write(args.json ? JSON.stringify(result, null, 2) + '\n' : render(result));
}
