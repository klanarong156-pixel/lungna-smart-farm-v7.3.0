const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

(async () => {
  const source = fs.readFileSync('dashboard/sw.js', 'utf8');
  const handlers = {};
  const existing = ['lungna-shell-v3','lungna-shell-v4','lungna-shell-v5','lungna-shell-v6','lungna-shell-v7','lungna-shell-v8','lungna-shell-v9','lungna-shell-v10','lungna-shell-v11','lungna-shell-v12','lungna-shell-v13','lungna-shell-v14','lungna-shell-v15','lungna-shell-v16','lungna-shell-v17','lungna-shell-v18','lungna-shell-v19','lungna-shell-v20','lungna-shell-v21','lungna-shell-v22','lungna-shell-v23','lungna-shell-v24','lungna-shell-v25','lungna-shell-v26','lungna-shell-v27','lungna-shell-v28','lungna-shell-v29','lungna-shell-v30','lungna-shell-v31','lungna-shell-v32','lungna-shell-v33','unrelated-workbox-cache','another-app-cache'];
  const deleted = [];
  const self = {
    addEventListener: (name, handler) => { handlers[name] = handler; },
    clients: { claim: async () => {} },
    skipWaiting: async () => {}
  };
  const caches = {
    keys: async () => existing,
    delete: async key => { deleted.push(key); return true; },
    open: async () => ({ addAll: async () => {}, put: async () => {}, match: async () => undefined })
  };
  vm.runInNewContext(source, { self, caches, location: { origin: 'https://farm.example' }, URL });
  assert.equal(typeof handlers.activate, 'function', 'activation handler registered');
  let activation;
  handlers.activate({ waitUntil: promise => { activation = promise; } });
  await activation;
  assert.deepEqual(JSON.parse(JSON.stringify(deleted.sort())), existing.filter(key => key.startsWith('lungna-shell-')).sort());
  assert.match(source, /const CACHE = 'lungna-shell-v36'/);
  assert.match(source, /key\.startsWith\(OWNED_CACHE_PREFIX\)/);
  assert.match(source, /assets\/logo\/suanlungna-farm-logo\.webp/);
  assert.match(source, /assets\/icons\/suanlungna-pwa-192\.png/);
  assert.match(source, /assets\/icons\/suanlungna-pwa-512\.png/);
  assert.match(source, /css\/reference-layout\.css/);
  assert.match(source, /css\/reference-layout\.css\?v=2\.5\.0/);
  assert.match(source, /css\/operations-dashboard\.css\?v=1\.0\.0/);
  assert.match(source, /css\/auth\.css\?v=1\.0\.0/);
  assert.match(source, /js\/auth-gate\.js\?v=2\.0\.0/);
  assert.match(source, /js\/firebase-config\.mjs/);
  assert.doesNotMatch(source, /guest-mode\.js|guest-mode\.css/);
  assert.match(source, /js\/auth-policy\.mjs/);
  assert.match(source, /js\/state\.js\?v=2\.1\.0/);
  assert.match(source, /js\/config\.js\?v=4\.0\.0/);
  assert.match(source, /js\/mqtt\.js\?v=4\.0\.0/);
  assert.match(source, /js\/command-flow\.js\?v=2\.0\.0/);
  assert.match(source, /js\/sensor-alerts\.js\?v=2\.0\.0/);
  assert.doesNotMatch(source, /ai-config|ai-assistant|cucumber-illustration|ai-farm-helper/);
  assert.match(source, /js\/app\.js\?v=4\.0\.0/);
  assert.match(source, /assets\/illustrations\/farm-landscape\.webp/);
  for (const asset of ['hero-farmer-garden.jpg','water-pump-illustration.jpg']) assert.ok(source.includes(`assets/v2/${asset}`), `missing V2 offline asset ${asset}`);
  console.log('PASS service worker cache: v36 Firebase-authenticated shell, gateway MQTT bundles, farm logo/PWA icons; unavailable AI/crop assets omitted, older dashboard caches only, unrelated namespaces preserved');
})().catch(error => { console.error(error); process.exitCode = 1; });
