import test from 'node:test';
import assert from 'node:assert/strict';
import { canPublishCommands, isAllowedReadFilter, normalizeRole, topicMatches, validateCommand } from '../src/policy.mjs';

const relay = 'smartfarm/v2/relay/pump/set';
const publish = (overrides = {}) => validateCommand({ role: 'operator', topic: relay, payload: 'ON', qos: 1, retain: false, ...overrides });

test('membership must be explicitly active with a known role', () => {
  assert.equal(normalizeRole({ active: true, role: 'owner' }), 'owner');
  for (const value of [null, {}, { active: false, role: 'owner' }, { active: true, role: 'admin' }, [], { active: 1, role: 'viewer' }]) assert.equal(normalizeRole(value), null);
});

test('only owner/operator can publish commands', () => {
  assert.equal(canPublishCommands('owner'), true);
  assert.equal(canPublishCommands('operator'), true);
  assert.equal(canPublishCommands('viewer'), false);
  assert.equal(validateCommand({ role: 'viewer', topic: relay, payload: 'ON', qos: 1, retain: false }).code, 'ROLE_DENIED');
});

test('read subscriptions are exact allowlisted filters only', () => {
  assert.equal(isAllowedReadFilter('smartfarm/v2/relay/+/status'), true);
  assert.equal(isAllowedReadFilter('smartfarm/v2/#'), false);
  assert.equal(isAllowedReadFilter('smartfarm/v2/relay/pump/set'), false);
  assert.equal(topicMatches('smartfarm/v2/relay/+/status', 'smartfarm/v2/relay/pump/status'), true);
  assert.equal(topicMatches('smartfarm/v2/relay/+/status', 'smartfarm/v2/relay/pump/set'), false);
});

test('relay and mode commands enforce topic, value, QoS 1 and non-retained', () => {
  assert.deepEqual(publish(), { ok: true });
  assert.deepEqual(publish({ payload: 'OFF' }), { ok: true });
  assert.equal(publish({ payload: 'true' }).code, 'INVALID_RELAY_VALUE');
  assert.equal(publish({ topic: 'smartfarm/v2/relay/unknown/set' }).code, 'TOPIC_DENIED');
  assert.equal(publish({ qos: 0 }).code, 'INVALID_PACKET_FLAGS');
  assert.equal(publish({ retain: true }).code, 'INVALID_PACKET_FLAGS');
  assert.deepEqual(publish({ topic: 'smartfarm/v2/mode/set', payload: 'AUTO' }), { ok: true });
  assert.equal(publish({ topic: 'smartfarm/v2/mode/set', payload: 'UNKNOWN' }).code, 'INVALID_MODE');
});

test('schedule must contain four valid, non-overlapping slots; overnight ranges are split safely', () => {
  const valid = { slots: [
    { enabled: true, on: '06:00', off: '06:20' },
    { enabled: true, on: '17:00', off: '17:20' },
    { enabled: false, on: '00:00', off: '00:00' },
    { enabled: false, on: '00:00', off: '00:00' }
  ] };
  const schedule = JSON.stringify(valid);
  assert.deepEqual(publish({ topic: 'smartfarm/v2/schedule/pump/set', payload: schedule }), { ok: true });
  assert.deepEqual(publish({ topic: 'smartfarm/v2/schedule/pump/set', payload: 'DELETE' }), { ok: true });
  assert.equal(publish({ topic: 'smartfarm/v2/schedule/pump/set', payload: JSON.stringify({ slots: valid.slots.slice(0, 3) }) }).code, 'INVALID_SCHEDULE');
  assert.equal(publish({ topic: 'smartfarm/v2/schedule/pump/set', payload: JSON.stringify({ slots: [
    { enabled: true, on: '22:00', off: '02:00' }, { enabled: true, on: '01:00', off: '03:00' },
    valid.slots[2], valid.slots[3]
  ] }) }).code, 'INVALID_SCHEDULE');
  assert.equal(publish({ topic: 'smartfarm/v2/schedule/pump/set', payload: JSON.stringify({ slots: [
    { enabled: true, on: '06:00', off: '06:00' }, ...valid.slots.slice(1)
  ] }) }).code, 'INVALID_SCHEDULE');
});

test('command payload size and relay IDs are bounded', () => {
  assert.equal(publish({ payload: 'x'.repeat(2049) }).code, 'INVALID_MESSAGE');
  assert.equal(publish({ topic: 'smartfarm/v2/schedule/admin/set', payload: 'DELETE' }).code, 'TOPIC_DENIED');
});
