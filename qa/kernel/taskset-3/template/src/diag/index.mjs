// Public API of the diagnostics subsystem. Callers import from here and from nowhere else.
export { optionNames, renderOptions } from './options.mjs';
export { profile, profileNames } from './profiles.mjs';
export { RENDER_HOOK, render, renderAs, renderBlock, renderEach, renderLine } from './render.mjs';
export { logLine, message, messageWith } from './message.mjs';
export { catalogueCodes, notice } from './catalogue.mjs';
export { auditLine, auditTrail } from './audit.mjs';
export { failureChain, failureHeadline, renderFailure } from './failures.mjs';
export { ticketBody, ticketSubject } from './ticket.mjs';
export { fieldRows, screenValue } from './screen.mjs';
export { payloadDump, payloadPreview, payloadWire } from './payload.mjs';
export { renderChange, sameText } from './changes.mjs';
export { plainLines, plainText } from './plain.mjs';
export { recordTable } from './table.mjs';
export { snapshot, snapshotAll } from './snapshot.mjs';
