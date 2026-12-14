(() => {
  'use strict';
  const cfg = SmartFarmConfig.mqtt;
  const topics = cfg.topics;
  const canOperate = () => Boolean(window.SmartFarmAccessPolicy?.canOperate(document.body?.dataset?.userRole || ''));
  const canManageConnection = () => Boolean(window.SmartFarmAccessPolicy?.canManageMqttConnection(document.body?.dataset?.userRole || ''));
  const readOnlyRejection = () => Promise.reject(Error('โหมดผู้ชมเป็นแบบอ่านอย่างเดียว ไม่สามารถส่งคำสั่ง MQTT ได้'));
  let requestSequence = 0;
  const nextRequestId = prefix => `${prefix}_${Date.now().toString(36)}_${(++requestSequence).toString(36)}`;

  function createGatewayClient(url) {
    const handlers = new Map();
    const pending = new Map();
    let socket = null;
    let closedByUser = false;
    const client = {
      connected: false,
      on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return this; },
      emit(name, ...args) { for (const fn of handlers.get(name) || []) { try { fn(...args); } catch (error) { console.error('gateway event handler failed', error); } } },
      removeAllListeners() { handlers.clear(); },
      send(message) {
        if (socket?.readyState !== WebSocket.OPEN) return false;
        socket.send(JSON.stringify(message)); return true;
      },
      subscribe(topic, options, callback) {
        const requestId = nextRequestId('sub');
        pending.set(requestId, { kind: 'suback', callback });
        if (!this.send({ type: 'subscribe', requestId, topics: [topic] })) {
          pending.delete(requestId); callback?.(Error('MQTT gateway ยังไม่เชื่อมต่อ'));
        }
      },
      publish(topic, payload, options, callback) {
        const requestId = nextRequestId('pub');
        pending.set(requestId, { kind: 'puback', callback });
        if (!this.send({ type: 'publish', requestId, topic, payload: String(payload), qos: options?.qos ?? 0, retain: Boolean(options?.retain) })) {
          pending.delete(requestId); callback?.(Error('MQTT gateway ยังไม่เชื่อมต่อ'));
        }
      },
      end(force = true) {
        closedByUser = true; this.connected = false;
        if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'client_disconnect');
        for (const item of pending.values()) item.callback?.(Error('ยกเลิกการเชื่อมต่อ'));
        pending.clear();
      },
      reconnect() { closedByUser = false; openSocket(); }
    };

    async function openSocket() {
      if (closedByUser) return;
      try {
        if (!cfg.gatewayUrl || cfg.gatewayUrl.includes('YOUR_CLOUD_RUN')) throw Error('ยังไม่ได้ตั้งค่า MQTT Gateway URL ใน dashboard/js/config.js');
        const provider = window.SmartFarmAuth;
        if (!provider?.getIdToken) throw Error('Firebase Auth token provider ยังไม่พร้อม');
        const token = await provider.getIdToken(true);
        if (closedByUser) return;
        socket = new WebSocket(url);
        const thisSocket = socket;
        thisSocket.addEventListener('open', () => {
          if (socket !== thisSocket || closedByUser) return;
          thisSocket.send(JSON.stringify({ type: 'auth', idToken: token }));
        });
        thisSocket.addEventListener('message', event => {
          if (socket !== thisSocket || closedByUser) return;
          let message; try { message = JSON.parse(event.data); } catch { return client.emit('error', Error('Gateway ส่ง JSON ไม่ถูกต้อง')); }
          if (message.type === 'connected') { client.connected = true; client.emit('connect'); return; }
          if (message.type === 'message') { client.emit('message', message.topic, message.payload, { retain: Boolean(message.retain) }); return; }
          if (message.type === 'status') { client.emit(message.state === 'reconnecting' ? 'offline' : 'error', Error(message.code || message.state)); return; }
          if (message.type === 'puback' || message.type === 'suback') {
            const item = pending.get(message.requestId); if (!item || item.kind !== message.type) return;
            pending.delete(message.requestId);
            item.callback?.(message.error ? Error(message.error) : null, message.granted);
          }
        });
        thisSocket.addEventListener('error', () => client.emit('error', Error('เชื่อมต่อ MQTT Gateway ไม่สำเร็จ')));
        thisSocket.addEventListener('close', event => {
          if (socket !== thisSocket) return;
          client.connected = false;
          for (const item of pending.values()) item.callback?.(Error('การเชื่อมต่อ Gateway ขาด'));
          pending.clear();
          if (event.code === 4401 && event.reason === 'session_refresh_required') {
            closedByUser = false;
          } else if ([4401, 4403].includes(event.code)) {
            closedByUser = true;
            client.emit('error', Error(event.code === 4403 ? 'Firebase membership ถูกปฏิเสธหรือเปลี่ยนแปลง' : 'Firebase authentication หมดอายุหรือไม่ผ่าน'));
          }
          client.emit('close', event);
        });
      } catch (error) {
        client.emit('error', error);
        client.emit('close', { code: 1006, reason: error.message });
      }
    }
    queueMicrotask(() => void openSocket());
    return client;
  }

  const manager = {
    client: null, manualStop: false, connecting: false, subscribed: new WeakSet(), pending: new Map(), pendingMode: null,
    pendingSchedules: new Map(), watchdog: null, reconnectTimer: null, reconnectAttempt: 0,
    credentialKeys: ['sf.mqtt.user', 'sf.mqtt.pass', 'sf.mqtt.url'],

    clearCredentials() {
      try { for (const store of [localStorage, sessionStorage]) for (const key of this.credentialKeys) store.removeItem(key); return true; }
      catch (error) { FarmState.addError('storage', error.message); return false; }
    },
    credentials() { this.clearCredentials(); return { url: cfg.gatewayUrl, user: 'Firebase Authentication', pass: '', remember: false }; },
    saveCredentials() { if (!canManageConnection()) throw Error('ไม่มีสิทธิ์จัดการการเชื่อมต่อ MQTT'); this.clearCredentials(); return cfg.gatewayUrl; },

    autoConnect() {
      if (!document.body?.dataset?.userRole) return false;
      return this.connect();
    },
    connect() {
      if (!document.body?.dataset?.userRole) { FarmState.setConnection('error', 'ต้องเข้าสู่ระบบ Firebase ก่อน'); return false; }
      if (this.client || this.connecting) this.disconnect();
      this.manualStop = false; this.connecting = true;
      const client = createGatewayClient(cfg.gatewayUrl);
      this.client = client;
      FarmState.setConnection('connecting', 'กำลังเชื่อมต่อ MQTT Gateway ด้วย Firebase Auth');
      client.on('connect', () => {
        if (this.client !== client) return;
        clearTimeout(this.reconnectTimer); this.reconnectTimer = null; this.reconnectAttempt = 0; this.connecting = false;
        FarmState.beginMqttSession(); FarmState.setConnection('online', 'เชื่อมต่อ MQTT Gateway แล้ว');
        this.subscribe(client); this.startWatchdog();
      });
      client.on('offline', () => { if (this.client === client) { this.connecting = true; FarmState.setConnection('reconnecting', 'MQTT Gateway กำลังเชื่อมต่อใหม่'); } });
      client.on('close', () => {
        if (this.client !== client) return;
        this.subscribed.delete(client);
        this.connecting = !this.manualStop;
        FarmState.setConnection(this.manualStop ? 'offline' : 'reconnecting', this.manualStop ? 'ตัดการเชื่อมต่อแล้ว' : 'Gateway socket ปิด');
        this.resolveAll('การเชื่อมต่อขาดก่อนยืนยันสถานะ'); if (!this.manualStop) this.scheduleReconnect(client);
      });
      client.on('error', error => {
        if (this.client !== client) return;
        FarmState.addError('mqtt-gateway', error.message || String(error));
        if (/authentication|membership|Firebase Auth token provider|Gateway URL/i.test(error.message || '')) {
          this.manualStop = true; clearTimeout(this.reconnectTimer); this.reconnectTimer = null; this.connecting = false; this.client = null; client.end(true);
          FarmState.setConnection('error', error.message || 'Gateway authentication failed'); this.resolveAll('Gateway authentication failed');
        }
      });
      client.on('message', (topic, payload, packet) => this.message(topic, payload, Boolean(packet?.retain)));
      return true;
    },
    subscribe(client) {
      if (this.subscribed.has(client)) return;
      this.subscribed.add(client);
      for (const topic of cfg.subscriptions) client.subscribe(topic, { qos: 0 }, error => {
        if (error) FarmState.addError('mqtt-subscribe', `${topic}: ${error.message || error}`);
      });
    },
    scheduleReconnect(client) {
      if (this.manualStop || this.reconnectTimer || this.client !== client) return;
      const delay = Math.min(3000 * (2 ** this.reconnectAttempt), 60000); this.reconnectAttempt += 1;
      FarmState.setConnection('reconnecting', `จะลองเชื่อมต่ออีกครั้งใน ${Math.round(delay / 1000)} วินาที`);
      this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; if (!this.manualStop && this.client === client) client.reconnect(); }, delay);
    },
    disconnect() {
      this.manualStop = true; this.connecting = false; clearTimeout(this.reconnectTimer); this.reconnectTimer = null;
      clearInterval(this.watchdog); this.watchdog = null; const client = this.client; this.client = null;
      this.resolveAll('ยกเลิกการเชื่อมต่อ'); if (client) { client.removeAllListeners(); client.end(true); }
      FarmState.setConnection('offline', 'ตัดการเชื่อมต่อโดยผู้ใช้');
    },

    message(topic, value, retained) {
      try {
        if (topic === topics.online) {
          if (['false', '0', 'offline'].includes(value.trim().toLowerCase())) { FarmState.setEspOffline('ESP LWT offline'); window.dispatchEvent(new CustomEvent('farm:presence-offline')); }
          return;
        }
        if (topic === topics.device) { const device = JSON.parse(value); if (device.mqtt_protocol !== 2) throw Error('ESP ใช้ MQTT protocol ที่ไม่รองรับ (ต้องเป็น v2)'); FarmState.setDevice(device, retained); return; }
        if (topic === topics.dht11) { FarmState.setSensor(JSON.parse(value), retained); return; }
        if (topic === topics.modeStatus) {
          const mode = value.trim(); FarmState.setMode(mode, retained);
          if (!retained && this.pendingMode?.target === mode) { clearTimeout(this.pendingMode.timer); this.pendingMode.resolve(true); this.pendingMode = null; }
          return;
        }
        if (topic === topics.emergencyStatus) { FarmState.setEmergency(JSON.parse(value), retained); return; }
        if (topic === topics.systemError) { FarmState.setSystemError(JSON.parse(value)); return; }
        const scheduleTopic = /^smartfarm\/v2\/schedule\/([^/]+)\/status$/.exec(topic);
        if (scheduleTopic) {
          const id = scheduleTopic[1], schedule = FarmState.normalizeSchedule(id, JSON.parse(value)); FarmState.setSchedule(id, schedule);
          const pending = this.pendingSchedules.get(id);
          if (pending && !retained) {
            if (JSON.stringify(pending.target.slots) === JSON.stringify(schedule.slots)) { clearTimeout(pending.timer); this.pendingSchedules.delete(id); pending.resolve(true); }
            else { pending.lastReported = schedule; pending.mismatchCount = (pending.mismatchCount || 0) + 1; FarmState.addError('schedule-ack-mismatch', `${id}: ESP รายงานตารางไม่ตรงกับที่ส่ง (ครั้งที่ ${pending.mismatchCount})`); }
          }
          return;
        }
        if (topic.startsWith('smartfarm/v2/relay/') && topic.endsWith('/status')) {
          const id = topic.split('/')[3], status = value.trim(); FarmState.setRelay(id, status, retained);
          const pending = this.pending.get(id);
          if (!retained && pending?.target === (status === 'ON')) { clearTimeout(pending.timer); this.pending.delete(id); pending.resolve(true); }
          return;
        }
        FarmState.addError('unknown-topic', topic);
      } catch (error) { FarmState.addError('invalid-payload', `${topic}: ${error.message}`); }
    },
    commandRelay(id, target, hooks = {}) {
      if (!canOperate()) return readOnlyRejection();
      if (!Object.hasOwn(FarmState.get().relays, id)) return Promise.reject(Error('unknown relay'));
      if (!this.client?.connected) return Promise.reject(Error('MQTT ยังไม่เชื่อมต่อ'));
      if (this.pending.has(id)) return Promise.reject(Error('กำลังรอการยืนยันคำสั่งก่อนหน้า'));
      const request = { target, resolve: null, reject: null, timer: null };
      const promise = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; request.timer = setTimeout(() => { this.pending.delete(id); reject(Error('ไม่สามารถยืนยันสถานะได้ภายในเวลาที่กำหนด')); }, cfg.commandTimeoutMs); });
      this.pending.set(id, request);
      this.client.publish(topics.relaySet(id), target ? 'ON' : 'OFF', { qos: 1, retain: false }, error => {
        if (!error) { try { hooks.onPublished?.(); } catch (e) { FarmState.addError('command-flow-hook', e.message || String(e)); } return; }
        clearTimeout(request.timer); this.pending.delete(id); request.reject(error); FarmState.addError('mqtt-publish', error.message || String(error));
      });
      return promise;
    },
    commandMode(mode) {
      if (!canOperate()) return readOnlyRejection();
      if (!['AUTO', 'MANUAL'].includes(mode)) return Promise.reject(Error('ไม่รองรับ mode นี้ใน firmware'));
      if (!this.client?.connected) return Promise.reject(Error('MQTT ยังไม่เชื่อมต่อ'));
      if (this.pendingMode) return Promise.reject(Error('กำลังรอการยืนยัน mode ก่อนหน้า'));
      const request = { target: mode, resolve: null, reject: null, timer: null };
      const promise = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; request.timer = setTimeout(() => { this.pendingMode = null; reject(Error('ไม่สามารถยืนยัน mode จาก ESP ได้ภายในเวลาที่กำหนด')); }, cfg.commandTimeoutMs); });
      this.pendingMode = request;
      this.client.publish(topics.modeSet, mode, { qos: 1, retain: false }, error => { if (error) { clearTimeout(request.timer); this.pendingMode = null; request.reject(error); FarmState.addError('mqtt-publish', error.message || String(error)); } });
      return promise;
    },
    commandSchedule(id, payload) {
      if (!canOperate()) return readOnlyRejection();
      let target; try { target = FarmState.normalizeSchedule(id, payload); } catch (error) { return Promise.reject(error); }
      if (!this.client?.connected) return Promise.reject(Error('MQTT ยังไม่เชื่อมต่อ'));
      if (FarmState.get().espOnline !== true) return Promise.reject(Error('ESP ออฟไลน์หรือยังไม่มี heartbeat ล่าสุด'));
      if (this.pendingSchedules.has(id)) return Promise.reject(Error('กำลังรอ ESP ยืนยันตารางเวลานี้'));
      const request = { target, resolve: null, reject: null, timer: null, lastReported: null, mismatchCount: 0 };
      const promise = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; request.timer = setTimeout(() => { this.pendingSchedules.delete(id); reject(Error(`บันทึกไม่สำเร็จ:${request.lastReported ? ' ESP รายงานตารางกลับมาแต่ไม่ตรงกับค่าที่ส่ง' : ' ไม่ได้รับ schedule/status กลับจาก ESP'} ตรวจสอบว่า ESP ใช้เฟิร์มแวร์ที่รองรับตาราง MQTT และดูสถานะอุปกรณ์`)); }, cfg.scheduleCommandTimeoutMs || cfg.commandTimeoutMs); });
      this.pendingSchedules.set(id, request);
      this.client.publish(topics.scheduleSet(id), JSON.stringify(target), { qos: 1, retain: false }, error => {
        if (error) { clearTimeout(request.timer); this.pendingSchedules.delete(id); request.reject(Error(`ส่งตารางผ่าน MQTT ไม่สำเร็จ: ${error.message || String(error)}`)); FarmState.addError('mqtt-schedule-publish', error.message || String(error)); }
      });
      return promise;
    },
    resolveAll(reason) {
      for (const [id, pending] of this.pending) { clearTimeout(pending.timer); this.pending.delete(id); pending.resolve(false); FarmState.addError('command-unconfirmed', `${id}: ${reason}`); }
      if (this.pendingMode) { clearTimeout(this.pendingMode.timer); this.pendingMode.resolve(false); this.pendingMode = null; FarmState.addError('mode-unconfirmed', reason); }
      for (const [id, pending] of this.pendingSchedules) { clearTimeout(pending.timer); this.pendingSchedules.delete(id); pending.resolve(false); FarmState.addError('schedule-unconfirmed', `${id}: ${reason}`); }
    },
    startWatchdog() {
      clearInterval(this.watchdog); const connectedAt = Date.now();
      this.watchdog = setInterval(() => {
        const state = FarmState.get(), reference = state.heartbeatAt || connectedAt;
        if (Date.now() - reference > cfg.heartbeatTimeoutMs && state.espOnline !== false) { FarmState.setEspOffline('ESP heartbeat timeout'); this.resolveAll('ESP heartbeat timeout'); window.dispatchEvent(new CustomEvent('farm:esp-timeout')); FarmState.addError('heartbeat-timeout', 'ESP8266 heartbeat timed out'); }
      }, 3000);
    }
  };
  window.FarmMqtt = manager;
})();
