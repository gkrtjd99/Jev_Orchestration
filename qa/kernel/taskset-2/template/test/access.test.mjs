import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accessMatrix, createPolicy, describeAccess, effectivePermissions, grantsReaching, isAllowed, lintPolicy, usersWithGrants,
} from '../src/access/index.mjs';

const depot = () => ({
  roles: {
    viewer: { allow: ['stock:read', 'dock:read'] },
    clerk: { inherits: ['viewer'], allow: ['stock:adjust'] },
    lead: { inherits: ['clerk'], allow: ['dock:*'] },
    auditor: { allow: ['*:read'] },
    owner: { allow: ['*'] },
    spare: { allow: ['gate:open'] },
  },
  grants: [
    { id: 'g-1', user: 'mina', role: 'clerk', scope: 'depot/north' },
    { id: 'g-2', user: 'mina', role: 'viewer', scope: 'depot' },
    { id: 'g-3', user: 'ravi', role: 'lead', scope: 'depot/north/dock-3' },
    { id: 'g-4', user: 'sora', role: 'auditor', scope: '*' },
    { id: 'g-5', user: 'omar', role: 'owner', scope: 'depot' },
  ],
});
const ask = (policy, user, permission, scope) => isAllowed(policy, { user, permission, scope });

test('a grant reaches its scope and everything inside it', () => {
  const policy = createPolicy(depot());
  assert.equal(ask(policy, 'mina', 'stock:adjust', 'depot/north'), true);
  assert.equal(ask(policy, 'mina', 'stock:adjust', 'depot/north/dock-3'), true);
  assert.equal(ask(policy, 'mina', 'stock:adjust', 'depot'), false);
  assert.equal(ask(policy, 'mina', 'stock:adjust', 'depot/south'), false);
  assert.equal(ask(policy, 'mina', 'stock:read', 'depot/south'), true);
  assert.equal(ask(policy, 'ravi', 'dock:assign', 'depot/north/dock-3'), true);
  assert.equal(ask(policy, 'ravi', 'dock:assign', 'depot/north/dock-30'), false);
  assert.equal(ask(policy, 'nobody', 'stock:read', 'depot'), false);
});

test('roles inherit what their parents allow', () => {
  const policy = createPolicy(depot());
  assert.equal(ask(policy, 'ravi', 'stock:read', 'depot/north/dock-3'), true);
  assert.equal(ask(policy, 'ravi', 'stock:adjust', 'depot/north/dock-3'), true);
  assert.equal(ask(policy, 'ravi', 'gate:open', 'depot/north/dock-3'), false);
  assert.deepEqual(effectivePermissions(policy, 'lead'), ['dock:*', 'dock:read', 'stock:adjust', 'stock:read']);
  assert.deepEqual(effectivePermissions(policy, 'owner'), ['*:*']);
  assert.throws(() => effectivePermissions(policy, 'nope'), { name: 'ValidationError', code: 'UNKNOWN_ROLE' });
});

test('wildcards stand for any word in their place', () => {
  const policy = createPolicy(depot());
  assert.equal(ask(policy, 'sora', 'gate:read', 'yard/gate-2'), true);
  assert.equal(ask(policy, 'sora', 'gate:open', 'yard/gate-2'), false);
  assert.equal(ask(policy, 'omar', 'gate:open', 'depot/south'), true);
  assert.equal(ask(policy, 'omar', 'gate:open', 'yard'), false);
});

test('a malformed request is an error, not a refusal', () => {
  const policy = createPolicy(depot());
  assert.throws(() => ask(policy, '', 'stock:read', 'depot'), { name: 'ValidationError', code: 'INVALID_USER' });
  assert.throws(() => ask(policy, 'mina', 'stock:*', 'depot'), { code: 'INVALID_PERMISSION' });
  assert.throws(() => ask(policy, 'mina', 'stock', 'depot'), { code: 'INVALID_PERMISSION' });
  assert.throws(() => ask(policy, 'mina', 'stock:read', '*'), { code: 'INVALID_SCOPE' });
  assert.throws(() => ask(policy, 'mina', 'stock:read', 'depot//north'), { code: 'INVALID_SCOPE' });
  assert.throws(() => isAllowed(policy, null), { code: 'INVALID_REQUEST' });
  assert.throws(() => isAllowed({}, { user: 'mina', permission: 'stock:read', scope: 'depot' }), { code: 'INVALID_POLICY' });
});

test('a policy description is checked', () => {
  const broken = (change) => () => { const description = depot(); change(description); createPolicy(description); };
  assert.throws(broken((d) => { d.roles.clerk.inherits = ['ghost']; }), { name: 'ValidationError', code: 'UNKNOWN_ROLE' });
  assert.throws(broken((d) => { d.roles.viewer.inherits = ['lead']; }), { code: 'ROLE_CYCLE' });
  assert.throws(broken((d) => { d.roles.viewer.allow = ['stock:Read']; }), { code: 'INVALID_PERMISSION' });
  assert.throws(broken((d) => { d.roles.Viewer = {}; }), { code: 'INVALID_ROLE' });
  assert.throws(broken((d) => { d.grants[0].role = 'ghost'; }), { code: 'UNKNOWN_ROLE' });
  assert.throws(broken((d) => { d.grants[0].scope = 'depot/'; }), { code: 'INVALID_SCOPE' });
  assert.throws(broken((d) => { d.grants[1].id = 'g-1'; }), { code: 'DUPLICATE_GRANT' });
  assert.throws(broken((d) => { delete d.grants[0].id; }), { code: 'INVALID_GRANT' });
  assert.throws(broken((d) => { d.grants[0].user = ' '; }), { code: 'INVALID_USER' });
  assert.throws(() => createPolicy(null), { code: 'INVALID_POLICY' });
});

test('a policy is a snapshot of its description', () => {
  const description = depot();
  const policy = createPolicy(description);
  description.roles.viewer.allow.push('gate:open');
  description.grants[0].scope = 'depot';
  description.grants.push({ id: 'g-9', user: 'mina', role: 'owner', scope: '*' });
  assert.equal(ask(policy, 'mina', 'gate:open', 'depot/north'), false);
  assert.equal(ask(policy, 'mina', 'stock:adjust', 'depot'), false);
});

test('reports', () => {
  const policy = createPolicy(depot());
  assert.deepEqual(accessMatrix(policy, { users: ['mina', 'sora'], permissions: ['stock:read', 'stock:adjust'], scope: 'depot/north' }), [
    { user: 'mina', granted: ['stock:read', 'stock:adjust'], missing: [] },
    { user: 'sora', granted: ['stock:read'], missing: ['stock:adjust'] },
  ]);
  assert.deepEqual(grantsReaching(policy, 'mina', 'depot/north/dock-3'), [
    { id: 'g-1', role: 'clerk', scope: 'depot/north' }, { id: 'g-2', role: 'viewer', scope: 'depot' },
  ]);
  assert.deepEqual(describeAccess(policy, 'mina', 'depot/south'), ['g-2: viewer at depot (dock:read, stock:read)']);
  assert.deepEqual(usersWithGrants(policy), ['mina', 'omar', 'ravi', 'sora']);
});

test('lint findings', () => {
  const description = depot();
  description.roles.lead.allow.push('dock:assign');
  description.grants.push({ id: 'g-6', user: 'omar', role: 'owner', scope: 'depot/south' });
  assert.deepEqual(lintPolicy(createPolicy(description)).map(({ code, subject }) => [code, subject]), [
    ['REDUNDANT_PATTERN', 'lead dock:assign'], ['SHADOWED_GRANT', 'g-6'], ['UNUSED_ROLE', 'spare'],
  ]);
  assert.deepEqual(lintPolicy(createPolicy({ roles: { viewer: { allow: ['stock:read'] } }, grants: [{ id: 'g', user: 'u', role: 'viewer', scope: '*' }] })), []);
});
