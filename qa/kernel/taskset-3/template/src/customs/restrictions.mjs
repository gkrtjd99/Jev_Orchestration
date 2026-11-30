// Prohibitions and licences.
//
// schedule.restrictions is a list of rules { prefix, kind, origins?, licence? }
//   prefix   commodity code prefix the rule covers
//   kind     'prohibited' or 'licence'
//   origins  when given, the rule only concerns goods originating in one of these countries
//   licence  for kind 'licence': the type of licence the importer must hold
// A line may carry licences: [{ type, number, validUntil }].
// The rules are in docs/duty-and-taxes.md, "Prohibitions and licences".
import { mostSpecific, normalizeHs, normalizePrefix } from './hs.mjs';

/**
 * What stands in the way of releasing a line.
 * @param {object} line      a line of a declaration
 * @param {object} schedule
 * @param {string} date      date of acceptance at the office
 * @returns {Array<{lineNo: number, code: 'PROHIBITED'|'LICENCE_REQUIRED'|'LICENCE_EXPIRED', prefix: string}>}
 *   one finding per rule that is not satisfied, in the order of the rules; `prefix` is the rule's prefix in digits
 */
export function checkRestrictions(line, schedule, date) {
  const code = normalizeHs(line.hsCode);
  const concerned = (schedule.restrictions ?? []).filter((rule) => !rule.origins || rule.origins.includes(line.origin));
  const rule = mostSpecific(concerned, code);
  const rules = rule === null ? [] : [rule];
  const findings = [];
  for (const rule of rules) {
    const finding = (problem) => findings.push({ lineNo: line.lineNo, code: problem, prefix: normalizePrefix(rule.prefix) });
    if (rule.kind === 'prohibited') {
      finding('PROHIBITED');
      continue;
    }
    const held = (line.licences ?? []).filter((licence) => licence.type === rule.licence);
    if (held.length === 0) finding('LICENCE_REQUIRED');
    else if (!held.some((licence) => date <= licence.validUntil)) finding('LICENCE_EXPIRED');
  }
  return findings;
}
