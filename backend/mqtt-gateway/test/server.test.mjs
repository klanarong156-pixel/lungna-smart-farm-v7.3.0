import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGatewayServer } from '../src/server.mjs';

class FakeBroker extends EventEmitter {
  constructor() { super(); this.connected = true; this.subscriptions = []; this.published = []; }
  subscribe(filters, callback) { this.subscriptions.push(...filters.map(item => item.topic)); callback(null, filters.map(item => ({ ...item, qos: 0 }))); }
  publish(topic, payload, options, callback) { this.published.push({ topic, payload, options }); callback(null); }
  end() { this.connected = false; }
}

async function fixture(overrides = {}) {
  const brokers = [];
  const services = {
    allowedOrigins: new Set(['https://dashboard.example']),
    authenticate: async token => {
      if (token === 'bad-token') throw Object.assign(new Error('invalid'), { code: 'AUTH_DENIED' });
      return { uid: token, role: token === 'viewer-token' ? 'viewer' : 'operator' };
    },
    currentRole: async () => 'operator',
    connectBroker: () => {
      const broker = new FakeBroker(); brokers.push(broker);
      queueMicrotask(() => broker.emit('connect'));
      return broker;
    },
    ...overrides
  };
  const gateway = createGatewayServer({ services, logger: { warn() {} } });
  await new Promise(resolve => gateway.server.listen(0, '127.0.0.1', resolve));
  const address = gateway.server.address();
  return { ...gateway, brokers, url: `ws://127.0.0.1:${address.port}/ws` };
}

function waitMessage(ws, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for WebSocket message')), 1500);
    const listener = raw => {
      const message = JSON.parse(raw.toString());
      if (!predicate(message)) return;
      clearTimeout(timer); ws.off('message', listener); resolve(message);
    };
    ws.on('message', listener);
  });
}

async function connectAuthenticated(server, token = 'operator-token') {
  const ws = new WebSocket(server.url, { origin: 'https://dashboard.example' });
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'auth', idToken: token }));
  const connected = await waitMessage(ws, item => item.type === 'connected' || item.type === 'status');
  return { ws, connected };
}

async function closeFixture(server, clients = []) {
  for (const ws of clients) if (ws.readyState < WebSocket.CLOSING) ws.close();
  await new Promise(resolve => server.server.close(resolve));
  server.wss.close();
}

test('authenticated operator receives connection and can read approved topics and publish safe commands', async () => {
  const server = await fixture();
  const { ws, connected } = await connectAuthenticated(server);
  try {
    assert.deepEqual(connected, { type: 'connected', role: 'operator' });
    const subackPromise = waitMessage(ws, item => item.type === 'suback');
    ws.send(JSON.stringify({ type: 'subscribe', requestId: 'subscribe_001', topics: ['smartfarm/v2/status/online'] }));
    const suback = await subackPromise;
    assert.deepEqual(suback.granted, ['smartfarm/v2/status/online']);
    const broker = server.brokers[0];
    const pubackPromise = waitMessage(ws, item => item.type === 'puback');
    ws.send(JSON.stringify({ type: 'publish', requestId: 'command_001', topic: 'smartfarm/v2/relay/pump/set', payload: 'ON', qos: 1, retain: false }));
    assert.equal((await pubackPromise).error, null);
    assert.equal(broker.published[0].payload, 'ON');
    const deniedPromise = waitMessage(ws, item => item.type === 'suback' && item.error);
    ws.send(JSON.stringify({ type: 'subscribe', requestId: 'subscribe_002', topics: ['smartfarm/v2/#'] }));
    assert.equal((await deniedPromise).error, 'TOPIC_DENIED');
  } finally { await closeFixture(server, [ws]); }
});

test('viewer cannot publish even valid actuator commands', async () => {
  const server = await fixture();
  const { ws } = await connectAuthenticated(server, 'viewer-token');
  try {
    const resultPromise = waitMessage(ws, item => item.type === 'puback');
    ws.send(JSON.stringify({ type: 'publish', requestId: 'command_002', topic: 'smartfarm/v2/relay/pump/set', payload: 'ON', qos: 1, retain: false }));
    assert.equal((await resultPromise).error, 'ROLE_DENIED');
    assert.deepEqual(server.brokers[0].published, []);
  } finally { await closeFixture(server, [ws]); }
});

test('Firebase auth denial and non-allowlisted origin never create broker connections', async () => {
  const server = await fixture();
  const badOrigin = new WebSocket(server.url, { origin: 'https://attacker.example' });
  await assert.rejects(once(badOrigin, 'open'));
  assert.equal(server.brokers.length, 0);
  const ws = new WebSocket(server.url, { origin: 'https://dashboard.example' });
  await once(ws, 'open');
  const closed = once(ws, 'close');
  ws.send(JSON.stringify({ type: 'auth', idToken: 'bad-token' }));
  assert.equal((await closed)[0], 4401);
  assert.equal(server.brokers.length, 0);
  await closeFixture(server, [ws, badOrigin]);
});
