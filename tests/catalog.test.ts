import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSIONS, ROLE_PRESETS, PERMISSION_GROUPS } from '../src/catalog/permissions';
import { MODULES, MODULE_KEYS, withDependencies, dependentsOf, CORE_MODULES } from '../src/catalog/modules';
import { TEMPLATES } from '../src/catalog/templates';
import { LOOK_KEYS } from '../src/catalog/themes';
import { canonical, stableStringify } from '../src/platform/audit-chain';

test('permission keys are unique and well-formed', () => {
  assert.equal(new Set(PERMISSIONS).size, PERMISSIONS.length);
  for (const p of PERMISSIONS) assert.match(p, /^[a-z_]+\.[a-z_]+$/);
  for (const g of PERMISSION_GROUPS) assert.ok(g.perms.length > 0, g.key);
});

test('role presets only use real permissions; owner has all of them', () => {
  for (const [code, r] of Object.entries(ROLE_PRESETS)) {
    assert.ok(r.perms.length > 0, `${code} is empty`);
    for (const p of r.perms) assert.ok(PERMISSIONS.includes(p), `${code}: ${p}`);
  }
  assert.deepEqual([...ROLE_PRESETS.owner.perms].sort(), [...PERMISSIONS].sort());
  assert.ok(!ROLE_PRESETS.cashier.perms.includes('pos.void'), 'cashier cannot void by default');
  assert.ok(!ROLE_PRESETS.manager.perms.includes('role.manage'), 'manager cannot edit roles by default');
});

test('modules: unique keys, known dependencies, no cycles', () => {
  assert.equal(new Set(MODULE_KEYS).size, MODULE_KEYS.length);
  for (const m of MODULES) for (const r of m.requires || []) assert.ok(MODULE_KEYS.includes(r), `${m.key} requires unknown ${r}`);
  for (const m of MODULES) {
    const seen = new Set<string>();
    const walk = (k: string, path: string[]) => { assert.ok(!path.includes(k), `cycle ${[...path, k].join(' > ')}`); if (seen.has(k)) return; seen.add(k); for (const r of MODULES.find((x) => x.key === k)?.requires || []) walk(r, [...path, k]); };
    walk(m.key, []);
  }
});

test('withDependencies closes over requirements and always adds core modules', () => {
  const out = withDependencies(['delivery']);
  for (const k of ['delivery', 'online_store', 'crm', ...CORE_MODULES]) assert.ok(out.includes(k), k);
  assert.deepEqual(dependentsOf('online_store', out).sort(), ['delivery']);
});

test('templates: valid modules, roles and looks; closed over dependencies', () => {
  assert.ok(TEMPLATES.length >= 12);
  assert.equal(new Set(TEMPLATES.map((t) => t.code)).size, TEMPLATES.length);
  for (const t of TEMPLATES) {
    assert.ok(LOOK_KEYS.includes(t.look), `${t.code} look`);
    for (const m of t.modules) assert.ok(MODULE_KEYS.includes(m), `${t.code}: module ${m}`);
    for (const r of t.roles) assert.ok(ROLE_PRESETS[r], `${t.code}: role ${r}`);
    assert.ok(t.roles.includes('owner'), `${t.code} seeds an owner`);
    assert.deepEqual(withDependencies(t.modules).sort(), [...t.modules].sort(), `${t.code} is dependency-closed`);
  }
  const salon = TEMPLATES.find((t) => t.code === 'SALON')!;
  assert.ok(salon.modules.includes('appointments') && !salon.modules.includes('delivery'));
  const market = TEMPLATES.find((t) => t.code === 'SUPERMARKET')!;
  assert.ok(market.modules.includes('weights') && market.modules.includes('batches_expiry') && market.modules.includes('delivery'));
});

test('audit canonical form is stable across key order', () => {
  const r = { at: '2026-01-01T00:00:00.000Z', tenant_id: 't', actor_type: 'user', actor_id: null, actor_label: 'x', action: 'a', target_type: null, target_id: null, before: { b: 1, a: 2 }, after: null, result: 'ok', reason: null };
  assert.equal(canonical(null, r), canonical(null, { ...r, before: { a: 2, b: 1 } }));
  assert.equal(stableStringify({ z: [1, { y: 2, x: 1 }] }), '{"z":[1,{"x":1,"y":2}]}');
});
