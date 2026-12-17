(() => {
  'use strict';

  const relays = Object.fromEntries(SmartFarmConfig.relays.map(relay => [relay.id, null]));
  const relayObservedAt = Object.fromEntries(SmartFarmConfig.relays.map(relay => [relay.id, null]));
  const schedules = Object.fromEntries(SmartFarmConfig.relays.map(relay => [relay.id, null]));
  const state = {
    connection: 'offline', connectionReason: 'ยังไม่ได้เชื่อมต่อ',
    espOnline: null, heartbeatAt: 0, device: null, mode: null,
    modeObservedAt: null, temperature: null, humidity: null, sensorObservedAt: null,
    relays, relayObservedAt, schedules, emergency: null, emergencyObservedAt: null, systemError: null, errors: []
  };
  const listeners = new Set();

  function emit(event) {
    const snapshot = structuredClone(state);
    listeners.forEach(listener => listener(snapshot, event));
    window.dispatchEvent(new CustomEvent('farm:state', { detail: { state: snapshot, event } }));
  }

  function parseTime(value) {
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      throw Error('เวลาในตารางต้องอยู่ในรูปแบบ HH:MM (00:00–23:59)');
    }
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  }

  function toSegments(slot) {
    const start = parseTime(slot.on);
    const end = parseTime(slot.off);
    if (start === end) throw Error('เวลาเริ่มและสิ้นสุดของช่วงที่เปิดใช้งานต้องต่างกัน');
    if (start < end) return [[start, end]];
    return [[start, 1440], [0, end]];
  }

  function normalizeSchedule(id, payload) {
    if (!Object.hasOwn(state.schedules, id)) throw Error(`ไม่รู้จัก schedule ของ relay ${id}`);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Array.isArray(payload.slots)) {
      throw Error('รูปแบบ schedule status ไม่ถูกต้อง');
    }
    if (payload.slots.length !== SmartFarmConfig.scheduleSlotCount) {
      throw Error(`ตารางต้องมี ${SmartFarmConfig.scheduleSlotCount} ช่วงเวลา`);
    }

    const slots = payload.slots.map((slot, index) => {
      if (!slot || typeof slot !== 'object' || Array.isArray(slot) || typeof slot.enabled !== 'boolean') {
        throw Error(`ข้อมูลช่วงเวลาที่ ${index + 1} ไม่ถูกต้อง`);
      }
      const on = typeof slot.on === 'string' ? slot.on : '';
      const off = typeof slot.off === 'string' ? slot.off : '';
      if (slot.enabled) {
        parseTime(on);
        parseTime(off);
        if (on === off) throw Error(`ช่วงเวลาที่ ${index + 1}: เวลาเริ่มและสิ้นสุดต้องต่างกัน`);
      } else {
        // Firmware publishes 00:00 for empty slots; tolerate empty inputs from callers.
        if (on) parseTime(on);
        if (off) parseTime(off);
      }
      return { enabled: slot.enabled, on: on || '00:00', off: off || '00:00' };
    });

    for (let first = 0; first < slots.length; first++) {
      if (!slots[first].enabled) continue;
      const firstSegments = toSegments(slots[first]);
      for (let second = first + 1; second < slots.length; second++) {
        if (!slots[second].enabled) continue;
        const secondSegments = toSegments(slots[second]);
        const overlaps = firstSegments.some(([aStart, aEnd]) => secondSegments.some(([bStart, bEnd]) => Math.max(aStart, bStart) < Math.min(aEnd, bEnd)));
        if (overlaps) throw Error(`ช่วงเวลาที่ ${first + 1} และ ${second + 1} ทับซ้อนกัน`);
      }
    }
    return { slots };
  }

  function setConnection(status, reason = '') {
    state.connection = status;
    state.connectionReason = reason;
    // Broker connection state and last-known device telemetry are separate.
    // Preserve relay/schedule/mode/ESP values during transient reconnects;
    // explicit ESP offline signals and heartbeat timeout clear device state.
    if (status === 'offline') {
      state.espOnline = false;
      state.heartbeatAt = 0;
      state.device = null;
      state.mode = null;
      Object.keys(state.relays).forEach(id => { state.relays[id] = null; });
      Object.keys(state.relayObservedAt).forEach(id => { state.relayObservedAt[id] = null; });
      state.modeObservedAt = null;
      state.emergencyObservedAt = null;
      Object.keys(state.schedules).forEach(id => { state.schedules[id] = null; });
    }
    emit(`connection:${status}`);
  }

  function beginMqttSession() {
    // A broker reconnect is a new observation session. Never authorize a
    // control action with relay/mode/schedule data from the previous session.
    state.espOnline = null;
    state.heartbeatAt = 0;
    state.device = null;
    state.mode = null;
    state.modeObservedAt = null;
    Object.keys(state.relays).forEach(id => { state.relays[id] = null; });
    Object.keys(state.relayObservedAt).forEach(id => { state.relayObservedAt[id] = null; });
    Object.keys(state.schedules).forEach(id => { state.schedules[id] = null; });
    state.emergencyObservedAt = null;
    emit('mqtt:session-start');
  }

  function setEspOffline(reason = 'offline') {
    state.espOnline = false;
    state.heartbeatAt = 0;
    state.device = null;
    state.mode = null;
    state.connectionReason = reason;
    Object.keys(state.relays).forEach(id => { state.relays[id] = null; });
    Object.keys(state.relayObservedAt).forEach(id => { state.relayObservedAt[id] = null; });
    state.modeObservedAt = null;
    state.emergencyObservedAt = null;
    Object.keys(state.schedules).forEach(id => { state.schedules[id] = null; });
    emit('esp:offline');
  }

  function setDevice(obj, retained = false) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.online !== 'boolean' || typeof obj.mqtt !== 'boolean') {
      throw Error('device heartbeat payload invalid');
    }
    state.device = obj;
    if (!retained) {
      state.heartbeatAt = Date.now();
      state.espOnline = obj.online && obj.mqtt;
    }
    emit('device:update');
  }

  function setSensor(obj, retained = false) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('DHT11 payload must be object');
    for (const key of ['temperature', 'humidity']) {
      if (!Object.hasOwn(obj, key) || typeof obj[key] !== 'number' || !Number.isFinite(obj[key])) {
        throw Error(`invalid sensor field ${key}`);
      }
    }
    // Firmware publishes both readings atomically; reject partial payloads before
    // mutating state so a missing field cannot clear a valid value or its alert.
    state.temperature = obj.temperature;
    state.humidity = obj.humidity;
    state.sensorObservedAt = retained ? null : Date.now();
    emit(retained ? 'sensor:retained' : 'sensor:update');
  }

  function setRelay(id, payload, retained = false) {
    if (!Object.hasOwn(state.relays, id)) throw Error(`unknown relay ${id}`);
    if (payload !== 'ON' && payload !== 'OFF') throw Error('invalid relay state');
    state.relays[id] = payload === 'ON';
    state.relayObservedAt[id] = retained ? null : Date.now();
    emit(retained ? `retained:relay:${id}` : `relay:${id}`);
  }

  function setSchedule(id, payload) {
    state.schedules[id] = normalizeSchedule(id, payload);
    emit(`schedule:${id}`);
  }

  function setMode(payload, retained = false) {
    if (!['AUTO', 'MANUAL'].includes(payload)) throw Error('unsupported firmware mode');
    state.mode = payload;
    state.modeObservedAt = retained ? null : Date.now();
    emit(retained ? 'mode:retained' : 'mode:update');
  }

  function setEmergency(obj, retained = false) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.active !== 'boolean') {
      throw Error('emergency status payload invalid');
    }
    state.emergency = { active: obj.active, source: typeof obj.source === 'string' ? obj.source : '', at: Number.isFinite(obj.at) ? obj.at : null };
    state.emergencyObservedAt = retained ? null : Date.now();
    emit(retained ? 'emergency:retained' : 'emergency:update');
  }

  function setSystemError(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.code !== 'string' || typeof obj.message !== 'string') {
      throw Error('system error payload invalid');
    }
    state.systemError = { code: obj.code, message: obj.message, at: Number.isFinite(obj.at) ? obj.at : Date.now() };
    addError(`firmware:${obj.code}`, obj.message);
    emit('system-error');
  }

  function addError(kind, message) {
    const item = { kind: String(kind), message: String(message), at: Date.now() };
    state.errors = [item, ...state.errors].slice(0, 20);
    emit('error');
    console.error('[SmartFarm]', item);
  }

  function subscribe(listener) {
    listeners.add(listener);
    listener(structuredClone(state), 'initial');
    return () => listeners.delete(listener);
  }

  window.FarmState = Object.freeze({
    get: () => structuredClone(state), subscribe, setConnection, beginMqttSession, setEspOffline,
    setDevice, setSensor, setRelay, setSchedule, setMode, setEmergency, setSystemError, normalizeSchedule, addError
  });
})();
