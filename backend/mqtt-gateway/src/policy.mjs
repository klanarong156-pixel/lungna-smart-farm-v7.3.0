export const ROLES = Object.freeze(['owner', 'operator', 'viewer']);

export const READ_FILTERS = Object.freeze([
  'smartfarm/v2/status/online',
  'smartfarm/v2/status/device',
  'smartfarm/v2/sensor/dht11',
  'smartfarm/v2/relay/+/status',
  'smartfarm/v2/mode/status',
  'smartfarm/v2/emergency/status',
  'smartfarm/v2/system/error',
  'smartfarm/v2/schedule/+/status'
]);

export const RELAY_IDS = Object.freeze(['pump', 'zone1', 'lighthome', 'lightsala']);
const RELAY_COMMAND = /^smartfarm\/v2\/relay\/(pump|zone1|lighthome|lightsala)\/set$/;
const SCHEDULE_COMMAND = /^smartfarm\/v2\/schedule\/(pump|zone1|lighthome|lightsala)\/set$/;
const MODE_COMMAND = 'smartfarm/v2/mode/set';
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function normalizeRole(membership) {
  if (!membership || typeof membership !== 'object' || Array.isArray(membership)) return null;
  if (membership.active !== true || !ROLES.includes(membership.role)) return null;
  return membership.role;
}

export function canPublishCommands(role) {
  return role === 'owner' || role === 'operator';
}

export function topicMatches(filter, topic) {
  if (typeof filter !== 'string' || typeof topic !== 'string') return false;
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i += 1) {
    if (f[i] === '#') return i === f.length - 1;
    if (i >= t.length || (f[i] !== '+' && f[i] !== t[i])) return false;
  }
  return f.length === t.length;
}

export function isAllowedReadFilter(filter) {
  return READ_FILTERS.includes(filter);
}

function validateSchedule(payload) {
  if (payload === 'DELETE') return true;
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return false; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.slots) || parsed.slots.length !== 4) return false;
  const intervals = [];
  for (const slot of parsed.slots) {
    if (!slot || typeof slot !== 'object' || typeof slot.enabled !== 'boolean' || !CLOCK.test(slot.on) || !CLOCK.test(slot.off)) return false;
    if (!slot.enabled) continue;
    const toMinute = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
    const start = toMinute(slot.on);
    const end = toMinute(slot.off);
    if (start === end) return false;
    intervals.push(end > start ? [start, end] : [start, 1440], ...(end < start ? [[0, end]] : []));
  }
  intervals.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < intervals.length; i += 1) if (intervals[i][0] < intervals[i - 1][1]) return false;
  return true;
}

export function validateCommand({ role, topic, payload, qos, retain }) {
  if (!canPublishCommands(role)) return { ok: false, code: 'ROLE_DENIED' };
  if (typeof topic !== 'string' || typeof payload !== 'string' || Buffer.byteLength(payload, 'utf8') > 2048) {
    return { ok: false, code: 'INVALID_MESSAGE' };
  }
  if (qos !== 1 || retain !== false) return { ok: false, code: 'INVALID_PACKET_FLAGS' };
  if (RELAY_COMMAND.test(topic)) return ['ON', 'OFF'].includes(payload) ? { ok: true } : { ok: false, code: 'INVALID_RELAY_VALUE' };
  if (topic === MODE_COMMAND) return ['AUTO', 'MANUAL'].includes(payload) ? { ok: true } : { ok: false, code: 'INVALID_MODE' };
  if (SCHEDULE_COMMAND.test(topic)) return validateSchedule(payload) ? { ok: true } : { ok: false, code: 'INVALID_SCHEDULE' };
  return { ok: false, code: 'TOPIC_DENIED' };
}
