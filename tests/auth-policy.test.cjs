const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const {
    ROLES,
    normalizeMembership,
    canOperate,
    canViewFinance,
    canManageSettings,
    canManageMqttConnection,
    mayAccessPage,
    roleLabel
  } = await import('../dashboard/js/auth-policy.mjs');

  const roles = ['admin', 'owner', 'operator', 'viewer'];
  assert.deepEqual([...ROLES], roles);
  assert.equal(normalizeMembership(null), null);
  assert.equal(normalizeMembership([]), null);
  assert.equal(normalizeMembership({ role: 'admin' }), null, 'membership must be explicitly active');
  assert.equal(normalizeMembership({ active: false, role: 'owner' }), null);
  assert.equal(normalizeMembership({ active: true, role: 'unknown' }), null, 'unknown roles fail closed');
  for (const role of roles) {
    assert.equal(normalizeMembership({ active: true, role, extra: 'ignored' }), role);
  }

  for (const role of roles) {
    const privileged = role === 'admin' || role === 'owner';
    const mayOperate = privileged || role === 'operator';
    assert.equal(canManageSettings(role), privileged, `${role}: settings permission`);
    assert.equal(canViewFinance(role), privileged, `${role}: finance permission`);
    assert.equal(canManageMqttConnection(role), mayOperate, `${role}: MQTT connection permission`);
    assert.equal(canOperate(role), mayOperate, `${role}: control permission`);
    assert.equal(mayAccessPage(role, 'settings'), privileged, `${role}: settings page`);
    assert.equal(mayAccessPage(role, 'finance'), privileged, `${role}: finance page`);
    assert.equal(mayAccessPage(role, 'reports'), privileged, `${role}: reports page`);
    assert.equal(mayAccessPage(role, 'system'), mayOperate, `${role}: system/MQTT page`);
    assert.equal(mayAccessPage(role, 'connection-page'), mayOperate, `${role}: connection page`);
    assert.equal(mayAccessPage(role, 'home'), true, `${role}: telemetry/dashboard`);
  }
  assert.equal(mayAccessPage(null, 'home'), false);
  assert.equal(mayAccessPage('viewer', 'water'), true, 'viewer may read water data');
  assert.equal(mayAccessPage('operator', 'water'), true);
  assert.equal(mayAccessPage('owner', 'unrecognized-route'), false, 'unknown routes fail closed');
  assert.equal(roleLabel('operator'), 'Operator · ผู้ปฏิบัติงาน');

  const app = fs.readFileSync('dashboard/js/app.js', 'utf8');
  const gate = fs.readFileSync('dashboard/js/auth-gate.js', 'utf8');
  const legacyGuestMode = fs.readFileSync('dashboard/js/guest-mode.js', 'utf8');
  const html = fs.readFileSync('dashboard/index.html', 'utf8');
  const mqtt = fs.readFileSync('dashboard/js/mqtt.js', 'utf8');
  const firebaseConfig = fs.readFileSync('dashboard/js/firebase-config.mjs', 'utf8');
  const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8')).rules;
  const firebaseCli = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));
  const firebaseProject = JSON.parse(fs.readFileSync('.firebaserc', 'utf8')).projects.default;
  const provisioning = fs.readFileSync('scripts/admin/provision-member.mjs', 'utf8');

  assert.equal(firebaseProject, 'lungna-smart-farm-2026-auth');
  assert.match(firebaseConfig, /lungna-smart-farm-2026-auth/);
  assert.equal(rules['.read'], false, 'database root must deny reads by default');
  assert.equal(rules['.write'], false, 'database root must deny writes by default');
  assert.equal(rules.members['$uid']['.read'], 'auth != null && auth.uid === $uid');
  assert.equal(rules.members['$uid']['.write'], false, 'clients cannot write memberships');
  assert.equal(firebaseCli.hosting.public, 'dashboard');
  assert.match(gate, /browserSessionPersistence/);
  assert.match(gate, /disconnect/i, 'denied or revoked membership disconnects MQTT');
  assert.match(gate, /members\//, 'gate checks the caller membership path');
  assert.doesNotMatch(html, /createUserWithEmailAndPassword|sign.?up/i, 'public sign-up must stay disabled');
  assert.match(legacyGuestMode, /guest mode is disabled/i, 'legacy guest mode remains disabled');
  assert.match(mqtt, /disconnect/i);
  assert.match(app, /canManageSettings/);
  assert.match(app, /canViewFinance/);

  assert.match(provisioning, /PROJECT_ID\s*=\s*['"]lungna-smart-farm-2026-auth['"]/);
  assert.match(provisioning, /ALLOWED_ROLES\s*=\s*new Set\(\[['"]operator['"],\s*['"]viewer['"]\]\)/);
  assert.match(provisioning, /auth\.getUser\(/, 'provisioning requires an existing Firebase Auth UID');
  assert.match(provisioning, /transaction\(/, 'membership creation must use an atomic transaction');
  assert.doesNotMatch(provisioning, /auth\.(?:createUser|updateUser|deleteUser)\s*\(/, 'provisioning must not create, modify, or delete Auth accounts');
  assert.doesNotMatch(provisioning, /\bpassword\s*:/i, 'provisioning must not set or change passwords');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
