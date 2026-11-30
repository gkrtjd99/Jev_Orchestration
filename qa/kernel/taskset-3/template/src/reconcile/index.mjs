// Public API of the reconcile subsystem. See README.md.
export { containsExpectation, indexOfRecord, sameRecord, sameRecordLoosely, sameShape } from './compare.mjs';
export { RULE_NAMES } from './rules.mjs';
export { auditRecord, checkAll, checkRecords } from './checks.mjs';
export { checkFailure, checkNoFailure, checkNoRejection, checkRejection, classifyFailure, matchesFailure } from './failures.mjs';
export { checkAbsent, checkNoReference, checkPresent, checkReference, flagFailure } from './text.mjs';
export { kindCounts, kindOf } from './kinds.mjs';
export { duplicateKeys, reconcileCounts } from './stock.mjs';
export { dedupeRecords, findLine, reconcileManifests } from './manifest.mjs';
export { diffSnapshots, firstDisagreement } from './ledger.mjs';
export { FINDING_FIELDS } from './verdict.mjs';
