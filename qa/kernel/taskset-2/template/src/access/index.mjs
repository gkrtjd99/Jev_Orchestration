// Public surface of the access subsystem.
export { createPolicy } from './policy.mjs';
export { isAllowed, effectivePermissions, grantsReaching } from './evaluator.mjs';
export { accessMatrix, describeAccess, usersWithGrants } from './report.mjs';
export { lintPolicy } from './lint.mjs';
