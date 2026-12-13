const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
class CE { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } }
const config = {
  mqtt: {
    port: 8084,
    path: '/mqtt',
    commandTimeoutMs: 100,
    scheduleCommandTimeoutMs: 100,
    topics: {
      online: 'smartfarm/v2/status/online', device: 'smartfarm/v2/status/device', dht11: 'smartfarm/v2/sensor/dht11',
      modeStatus: 'smartfarm/v2/mode/status', modeSet: 'smartfarm/v2/mode/set', emergencyStatus: 'smartfarm/v2/emergency/status', systemError: 'smartfarm/v2/system/error',
      relayStatus: id => `smartfarm/v2/relay/${id}/status`, relaySet: id => `smartfarm/v2/relay/${id}/set`,
      scheduleStatus: id => `smartfarm/v2/schedule/${id}/status`, scheduleSet: id => `smartfarm/v2/schedule/${id}/set`
    }, subscriptions: []
  },
  relays: [{ id: 'pump' }, { id: 'zone1' }]
};
config.scheduleSlotCount = 4;
const stored = new Map([['sf.mqtt.pass', 'saved-publisher-secret']]);
const store = {
  getItem: key => stored.get(key) || null,
  setItem: (key, value) => stored.set(key, value),
  removeItem: key => stored.delete(key)
};
const context = {
  console, Date, Math, JSON, Number, String, Object, Array, Set, Map, Error, Promise, URL,
  structuredClone, CustomEvent: CE, setTimeout, clearTimeout, setInterval, clearInterval,
  localStorage: store, sessionStorage: store,
  document: { body: { dataset: { userRole: 'operator', authState: 'authorized' } } },
  window: { dispatchEvent() {}, addEventListener() {}, SmartFarmAccessPolicy: {
    canOperate: role => ['owner', 'operator'].includes(role),
    canManageMqttConnection: role => ['owner', 'operator'].includes(role)
  } },
  SmartFarmConfig: config
};
context.window.SmartFarmConfig = config;
context.window.window = context.window;
vm.createContext(context);
vm.runInContext(fs.readFileSync('dashboard/js/state.js', 'utf8'), context);
context.FarmState = context.window.FarmState;
vm.runInContext(fs.readFileSync('dashboard/js/mqtt.js', 'utf8'), context);
const state = context.window.FarmState;
const manager = context.window.FarmMqtt;
const published = [];
const brokerClient = {
  connected: true,
  publish(topic, payload, options, callback) {
    published.push({ topic, payload, options });
    callback(null);
  },
  removeAllListeners() {},
  end() {}
};
manager.client = brokerClient;

(async () => {
  assert.equal(manager.normalizeBrokerUrl('farm-example.emqxsl.com'), 'wss://farm-example.emqxsl.com:8084/mqtt');
  assert.equal(manager.normalizeBrokerUrl('wss://farm-example.emqxsl.com:8084/mqtt'), 'wss://farm-example.emqxsl.com:8084/mqtt');
  assert.throws(() => manager.normalizeBrokerUrl('mqtt://farm-example.emqxsl.com:1883'), /WSS/);
  assert.throws(() => manager.normalizeBrokerUrl('wss://farm-example.emqxsl.com:8884/mqtt'), /8084/);
  assert.throws(() => manager.normalizeBrokerUrl('wss://farm-example.emqxsl.com/not-mqtt'), /path/);

  context.document.body.dataset.userRole = 'viewer';
  const publishCountBeforeViewerAttempts = published.length;
  await assert.rejects(manager.commandRelay('pump', true), /โหมดผู้ชม/);
  await assert.rejects(manager.commandMode('AUTO'), /โหมดผู้ชม/);
  await assert.rejects(manager.commandSchedule('pump', {}), /โหมดผู้ชม/);
  assert.equal(manager.credentials().pass, '', 'viewer must not receive a saved publisher credential');
  assert.equal(stored.has('sf.mqtt.pass'), false, 'saved publisher credential is cleared for viewer sessions');
  assert.equal(manager.connect('saved-publisher-secret', true), false, 'viewer cannot initiate a broker connection');
  assert.equal(manager.client, null, 'viewer connection attempt disconnects any existing MQTT client');
  assert.equal(published.length, publishCountBeforeViewerAttempts, 'viewer role cannot publish any actuator command');
  context.document.body.dataset.userRole = 'operator';
  manager.client = brokerClient;

  assert.equal(context.document.body.dataset.authState, 'authorized', 'commands run only in an authenticated session fixture');
  const modePromise = manager.commandMode('AUTO');
  assert.equal(published.at(-1).topic, 'smartfarm/v2/mode/set');
  assert.equal(published.at(-1).payload, 'AUTO');
  assert.equal(published.at(-1).options.qos, 1);
  assert.equal(published.at(-1).options.retain, false);
  manager.message('smartfarm/v2/mode/status', 'AUTO', true);
  assert.ok(manager.pendingMode, 'retained mode cannot acknowledge a new command');
  manager.message('smartfarm/v2/mode/status', 'AUTO', false);
  assert.equal(await modePromise, true);
  assert.equal(state.get().mode, 'AUTO');
  await assert.rejects(manager.commandMode('SCHEDULE'), /firmware/);

  state.setSensor({ temperature: 40, humidity: 85 });
  let sensorUpdateCount = 0;
  const unsubscribeSensor = state.subscribe((snapshot, event) => { if (event === 'sensor:update') sensorUpdateCount++; });
  for (const partial of [{ temperature: 20 }, { humidity: 20 }]) {
    manager.message('smartfarm/v2/sensor/dht11', JSON.stringify(partial), false);
    assert.equal(state.get().temperature, 40, 'partial payload cannot clear the last valid temperature alert reading');
    assert.equal(state.get().humidity, 85, 'partial payload cannot clear the last valid humidity alert reading');
    assert.equal(sensorUpdateCount, 0, 'partial payload does not emit a sensor update');
  }
  assert.equal(state.get().errors[0].kind, 'invalid-payload', 'malformed sensor payload is surfaced as an MQTT error');
  unsubscribeSensor();

  manager.message('smartfarm/v2/sensor/dht11', JSON.stringify({ temperature: 40, humidity: 85 }), true);
  assert.equal(state.get().sensorObservedAt, null, 'retained DHT11 must not be marked as a new observation');
  manager.message('smartfarm/v2/sensor/dht11', JSON.stringify({ temperature: 40, humidity: 85 }), false);
  assert.ok(Number.isFinite(state.get().sensorObservedAt), 'live DHT11 message records its receive time');

  state.setConnection('online', 'test');
  state.setDevice({ online: true, mqtt: true, mqtt_protocol: 2 }, false);
  manager.message('smartfarm/v2/status/device', JSON.stringify({ online: true, mqtt: true }), false);
  assert.equal(state.get().device.mqtt_protocol, 2, 'heartbeat missing v2 marker cannot replace accepted device state');
  const relayPromise = manager.commandRelay('pump', true);
  assert.equal(published.at(-1).topic, 'smartfarm/v2/relay/pump/set');
  assert.equal(published.at(-1).payload, 'ON');
  assert.equal(published.at(-1).options.retain, false);
  manager.message('smartfarm/v2/relay/pump/status', 'ON', true);
  assert.equal(manager.pending.has('pump'), true, 'retained relay cannot acknowledge a new command');
  manager.message('smartfarm/v2/relay/pump/status', 'ON', false);
  assert.equal(await relayPromise, true);
  assert.equal(state.get().relays.pump, true);

  // A transient broker reconnect must not erase last-known device state.
  state.setConnection('reconnecting', 'socket closed');
  assert.equal(state.get().relays.pump, true, 'reconnecting preserves last-known relay state');
  assert.equal(state.get().espOnline, true, 'reconnecting does not falsely mark ESP offline');
  state.setConnection('error', 'transient network error');
  assert.equal(state.get().relays.pump, true, 'transient error preserves last-known relay state');

  const schedule = { slots: [
    { enabled: true, on: '06:00', off: '06:15' },
    { enabled: false, on: '00:00', off: '00:00' },
    { enabled: false, on: '00:00', off: '00:00' },
    { enabled: false, on: '00:00', off: '00:00' }
  ] };
  const schedulePromise = manager.commandSchedule('pump', schedule);
  assert.equal(published.at(-1).topic, 'smartfarm/v2/schedule/pump/set');
  assert.equal(published.at(-1).options.qos, 1);
  assert.equal(published.at(-1).options.retain, false);
  assert.equal(JSON.stringify(JSON.parse(published.at(-1).payload)), JSON.stringify(schedule));
  assert.equal(manager.pendingSchedules.has('pump'), true, 'broker PUBACK is not ESP schedule ACK');
  manager.message('smartfarm/v2/schedule/pump/status', JSON.stringify(schedule), true);
  assert.equal(manager.pendingSchedules.has('pump'), true, 'retained schedule cannot acknowledge a new command');
  manager.message('smartfarm/v2/schedule/pump/status', JSON.stringify(schedule), false);
  assert.equal(await schedulePromise, true);
  assert.equal(state.get().schedules.pump.slots[0].on, '06:00');

  const unacknowledged = { slots: [
    { enabled: true, on: '07:00', off: '07:15' },
    { enabled: false, on: '00:00', off: '00:00' },
    { enabled: false, on: '00:00', off: '00:00' },
    { enabled: false, on: '00:00', off: '00:00' }
  ] };
  await assert.rejects(manager.commandSchedule('pump', unacknowledged), /schedule\/status/);
  assert.equal(manager.pendingSchedules.has('pump'), false, 'timed-out ESP ACK clears pending request');
  assert.equal(state.get().schedules.pump.slots[0].on, '06:00', 'unconfirmed schedule never overwrites known ESP state');

  await assert.rejects(manager.commandSchedule('pump', { slots: [{ enabled: true, on: '06:00', off: '06:30' }] }), /ช่วงเวลา/);
  // A newly connected MQTT session must not authorize controls with stale data.
  state.beginMqttSession();
  assert.equal(state.get().espOnline, null, 'new MQTT session starts with unknown ESP liveness');
  assert.equal(state.get().relays.pump, null, 'new MQTT session clears stale relay state');
  assert.equal(state.get().heartbeatAt, 0, 'new MQTT session clears stale heartbeat');
  state.setEspOffline('test');
  assert.equal(state.get().relays.pump, null);
  await assert.rejects(manager.commandSchedule('pump', schedule), /ESP ออฟไลน์/);
  assert.equal(state.get().schedules.pump, null);
  assert.equal(state.get().mode, null);
  manager.message('smartfarm/v2/emergency/status', JSON.stringify({ active: true, source: 'mqtt' }), true);
  assert.equal(state.get().emergency.active, true);
  manager.message('smartfarm/v2/system/error', JSON.stringify({ code: 'RELAY_BLOCKED', message: 'Emergency Stop active' }), false);
  assert.equal(state.get().systemError.code, 'RELAY_BLOCKED');
  console.log('PASS MQTT contract v2: viewer publish denial, authenticated operator relay/mode/schedule commands, schedule ESP ACK, invalid payload and offline reset');
})().catch(error => { console.error(error); process.exitCode = 1; });
