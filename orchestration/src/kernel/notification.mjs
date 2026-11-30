// The task-notification prompt: how a background worker's report reaches Main on Claude Code builds that
// launch Agent calls asynchronously and deliver the result as a prompt (observed on 2.1.332, headless):
//
//   <task-notification>
//   <task-id>AGENT_ID</task-id>
//   <tool-use-id>THE AGENT CALL'S tool_use_id</tool-use-id>
//   ...
//   <status>completed</status>
//   ...
//   <result>REPORT, with < > & written as entities</result>
//   ...
//   </task-notification>
//
// The prompt is text of unknown origin until it is matched with what the hooks themselves observed: the launch
// acknowledgement that named this agent for this call, and the SubagentStop event whose report has the same hash.
import { hash } from '../util.mjs';
import { validAgentId } from './handback.mjs';

const OPEN = '<task-notification>', CLOSE = '</task-notification>';
const TOOL_USE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const count = (text, part) => text.split(part).length - 1;
const field = (text, name) => {
  if (count(text, `<${name}>`) !== 1 || count(text, `</${name}>`) !== 1) return null;
  const from = text.indexOf(`<${name}>`) + name.length + 2, to = text.indexOf(`</${name}>`);
  return to >= from ? text.slice(from, to) : null;
};
// '&amp;' last, so an escaped entity in the report ('&amp;lt;') comes back as the text the worker wrote ('&lt;').
const unescape = text => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&apos;', "'").replaceAll('&amp;', '&');

/** { agentId, toolUseId, status, report, reportHash } of a well-formed task-notification prompt, else null. */
export function parseTaskNotification(prompt) {
  if (typeof prompt !== 'string') return null;
  const text = prompt.trim();
  if (!text.startsWith(OPEN + '\n') || !text.endsWith(CLOSE) || count(text, OPEN) !== 1 || count(text, CLOSE) !== 1) return null;
  const agentId = field(text, 'task-id'), toolUseId = field(text, 'tool-use-id'), status = field(text, 'status');
  if (!validAgentId(agentId) || typeof toolUseId !== 'string' || !TOOL_USE_ID.test(toolUseId) || typeof status !== 'string' || !/^[a-z_]{1,32}$/.test(status)) return null;
  // The report is everything between the first <result> and the LAST </result>: a literal tag inside a report is escaped by the host.
  const from = text.indexOf('<result>'), to = text.lastIndexOf('</result>');
  if (from === -1 || to < from + 8 || count(text, '<result>') !== 1) return null;
  const report = unescape(text.slice(from + 8, to));
  return { agentId, toolUseId, status, report, reportHash: hash(report) };
}
