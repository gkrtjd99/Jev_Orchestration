// Which tags are in use, for the tag picker and the clean-up report.
import { view } from './records.mjs';

const TAGGED = ['carriers', 'customers', 'vehicles', 'contacts', 'gates'];

export function createTagUsage(ctx) {
  /** Every tag on a live record: [{ tag, total, uses: { <resource>: count } }] in the order of the tags. */
  return function tags(actor) {
    ctx.access.require(actor, 'portal:read');
    const usage = new Map();
    for (const plural of TAGGED) {
      for (const row of ctx.store[plural].values()) {
        if (row.deletedAt !== null) continue;
        for (const tag of row.tags) {
          const entry = usage.get(tag) ?? { tag, total: 0, uses: {} };
          entry.total += 1;
          entry.uses[plural] = (entry.uses[plural] ?? 0) + 1;
          usage.set(tag, entry);
        }
      }
    }
    return view([...usage.values()].sort((a, b) => (a.tag < b.tag ? -1 : 1)));
  };
}
