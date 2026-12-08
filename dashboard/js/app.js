(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const money = n => new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB' }).format(n);
  const txt = v => v === null || v === undefined || v === '' ? 'ยังไม่มีข้อมูล' : String(v);
  const accessPolicy = () => window.SmartFarmAccessPolicy;
  const currentRole = () => document.body.dataset.userRole || '';
  const mayOperate = () => Boolean(accessPolicy()?.canOperate(currentRole()));
  const mayManageSettings = () => Boolean(accessPolicy()?.canManageSettings(currentRole()));
  const mayManageMqttConnection = () => Boolean(accessPolicy()?.canManageMqttConnection(currentRole()));
  const mayViewFinance = () => Boolean(accessPolicy()?.canViewFinance(currentRole()));
  const requireRole = (allowed, message) => { if (allowed()) return true; toast(message); return false; };
  const labels = { offline: 'ออฟไลน์', connecting: 'กำลังเชื่อมต่อ', online: 'ออนไลน์', reconnecting: 'กำลังเชื่อมต่อใหม่', error: 'ผิดพลาด' };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
  const schedulePending = new Set();
  let expandedEventId = null;
  const commandLabels = { confirming: 'รอยืนยันคำสั่ง', sending: 'กำลังส่งคำสั่ง', awaiting_ack: 'รอ ESP ยืนยัน', confirmed: 'ESP ยืนยันแล้ว', timeout: 'หมดเวลารอการยืนยัน', failed: 'คำสั่งไม่สำเร็จ', cancelled: 'ยกเลิกคำสั่งแล้ว' };
  let modePending = null, scheduleFeedback = '', toastTimer, activeFilter = 'all', selectedFarmRelay = null, scheduleDraftActive = false, scheduleDraft = null;
  let lastConnection = null, connectedSince = null, reconnectCount = 0, sensorUpdatedAt = null, lastHeartbeatSeen = 0;
  const EVENT_STORAGE_KEY = 'sf.dashboard.events.v1', SENSOR_STORAGE_KEY = 'sf.dashboard.sensor-history.v1';
  const SENSOR_ALERT_MAX_AGE_MS = 90 * 1000, sensorAlertConfig = window.SensorAlertConfig;
  let sensorAlertThresholds = sensorAlertConfig.load();
  const activeSensorAlerts = new Set();
  const HISTORY_WINDOW_MS = 24 * 60 * 60 * 1000, EVENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
  const events = [];
  try {
    const saved = JSON.parse(localStorage.getItem(EVENT_STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) events.push(...saved.filter(e => e && ['esp','mqtt','relay','system','error'].includes(e.type) && typeof e.title === 'string' && typeof e.detail === 'string' && Number.isFinite(e.at) && e.at <= Date.now() + 60000 && Date.now() - e.at < EVENT_WINDOW_MS).slice(0,150));
  } catch (_) { /* Keep the dashboard usable when browser storage is unavailable. */ }
  let sensorHistory = [];
  try {
    const saved = JSON.parse(localStorage.getItem(SENSOR_STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) sensorHistory = saved.filter(p => p && Number.isFinite(p.at) && p.at <= Date.now() + 60000 && Number.isFinite(p.temperature) && Number.isFinite(p.humidity) && Date.now() - p.at < HISTORY_WINDOW_MS).slice(-300);
  } catch (_) { sensorHistory = []; }
  function currentSensorAlerts(state) {
    if (!sensorUpdatedAt || Date.now() - sensorUpdatedAt > SENSOR_ALERT_MAX_AGE_MS) return [];
    return sensorAlertConfig.evaluate(state, sensorAlertThresholds);
  }
  function formatTemperature(value) { return Number.isFinite(value) ? value.toFixed(2) : 'ยังไม่มีข้อมูล'; }
  function recordSensorAlertTransitions(state) {
    const alerts = sensorAlertConfig.evaluate(state, sensorAlertThresholds);
    const next = new Set(alerts.map(alert => alert.key));
    for (const alert of alerts) {
      if (!activeSensorAlerts.has(alert.key)) {
        const value = alert.key === 'temperature' ? formatTemperature(alert.value) : alert.value.toFixed(1);
        addEvent('system', `${alert.label} เกินเกณฑ์แจ้งเตือน`, `${value} ${alert.unit} · เกณฑ์ >${alert.threshold} ${alert.unit}`, 'warning');
      }
    }
    for (const key of activeSensorAlerts) {
      if (next.has(key)) continue;
      if (!Number.isFinite(state[key])) { next.add(key); continue; }
      const label = key === 'temperature' ? 'อุณหภูมิ' : 'ความชื้น';
      const unit = key === 'temperature' ? '°C' : '% RH';
      const value = key === 'temperature' ? formatTemperature(state[key]) : state[key].toFixed(1);
      addEvent('system', `${label} กลับเข้าเกณฑ์`, `ค่าล่าสุด ${value} ${unit}`, 'ok');
    }
    activeSensorAlerts.clear();
    next.forEach(key => activeSensorAlerts.add(key));
  }
  events.forEach((event, index) => { if (!event.id) event.id = `event-${event.at}-${index}`; });
  function persistEvents() {
    try { localStorage.setItem(EVENT_STORAGE_KEY, JSON.stringify(events.filter(e => ['esp','mqtt','relay','system','error'].includes(e.type)).slice(0,150))); } catch (_) { /* Local history is optional. */ }
  }
  function recordSensorHistory(state) {
    if (!Number.isFinite(state.temperature) || !Number.isFinite(state.humidity)) return;
    const at = Date.now(), last = sensorHistory[sensorHistory.length - 1];
    if (last && at - last.at < 5 * 60 * 1000) return;
    sensorHistory.push({ at, temperature: state.temperature, humidity: state.humidity });
    sensorHistory = sensorHistory.filter(p => at - p.at < HISTORY_WINDOW_MS).slice(-300);
    try { localStorage.setItem(SENSOR_STORAGE_KEY, JSON.stringify(sensorHistory)); } catch (_) { /* Trend history is optional. */ }
  }
  function toast(message) { const t = $('toast'); t.textContent = message; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200); }
  function addEvent(type, title, detail, status = 'info', at = Date.now()) {
    events.unshift({ id: `event-${at}-${Math.random().toString(36).slice(2,8)}`, type, title, detail, status, at, readAt: null });
    if (events.length > 150) events.length = 150;
    persistEvents();
    renderEvents();
  }
  function eventGuidance(event) {
    const text = `${event.type} ${event.title} ${event.detail}`.toLowerCase();
    if (text.includes('emergency')) return ['Emergency Stop ถูกเปิดโดย firmware.', 'ตรวจสาเหตุที่อุปกรณ์/วงจรจริงก่อนดำเนินการต่อ', 'Dashboard ไม่ปลด safety lock และไม่สั่ง reset อัตโนมัติ'];
    if (text.includes('offline') || text.includes('heartbeat')) return ['ตรวจไฟเลี้ยงและ Wi-Fi ของ ESP8266', 'ตรวจการเชื่อมต่อ MQTT broker ในหน้า “ระบบ”', 'รอ heartbeat ใหม่ก่อนสั่งงาน · หากยังไม่มาให้ตรวจอุปกรณ์หน้างาน'];
    if (text.includes('relay') || text.includes('รอยืนยัน')) return ['รอ status จาก ESP8266 เพื่อยืนยันสถานะจริง', 'อย่าส่งคำสั่งซ้ำระหว่างที่คำสั่งเดิมยังรอผล', 'หากหมดเวลา ตรวจสถานะอุปกรณ์ก่อนลองใหม่'];
    if (text.includes('mqtt') || text.includes('broker')) return ['ตรวจสถานะ broker และข้อมูลเชื่อมต่อในหน้า “ระบบ”', 'การต่อ broker ได้ไม่ได้ยืนยันว่า ESP ออนไลน์', 'กลับมาสั่งงานเมื่อ ESP มี heartbeat ล่าสุด'];
    if (text.includes('dht11') || text.includes('sensor')) return ['รอข้อมูล sensor ชุดถัดไปจาก ESP', 'Dashboard ไม่เติมค่าแทนข้อมูลที่ขาด', 'ตรวจสายและการติดตั้ง sensor ที่อุปกรณ์จริงหากปัญหายังอยู่'];
    return ['เปิดหน้า “ระบบ” เพื่อดู diagnostics เพิ่มเติม', 'รายละเอียดนี้เป็นแนวทางตรวจสอบ ไม่ใช่ผลวินิจฉัยอัตโนมัติ'];
  }
  function renderEvents() {
    const root = $('eventList'); if (!root) return;
    const unreadCount = events.filter(event => !event.readAt).length;
    document.querySelectorAll('[data-alert-badge]').forEach(badge => { badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount); badge.hidden = unreadCount === 0; badge.closest('button')?.setAttribute('aria-label', unreadCount ? `แจ้งเตือน มี ${unreadCount} รายการที่ยังไม่อ่าน` : 'แจ้งเตือน'); });
    const rows = events.filter(e => activeFilter === 'all' || (activeFilter === 'unread' ? !e.readAt : e.type === activeFilter));
    root.innerHTML = rows.length ? rows.map((e,index) => {
      const id = e.id || `event-${e.at}-${index}`, open = expandedEventId === id, tips = eventGuidance(e);
      return `<article class="event-item ${e.readAt ? 'is-read' : 'is-unread'}"><span class="event-mark event-${esc(e.type)}">${({relay:'◉',temperature:'🌡',humidity:'💧',esp:'⌁',mqtt:'⌁',error:'!',system:'▣'})[e.type] || '•'}</span><div class="event-copy"><b>${esc(e.title)}</b><small>${esc(e.detail)}</small><div class="event-meta"><time>${new Date(e.at).toLocaleString('th-TH',{dateStyle:'short',timeStyle:'medium'})}</time><span class="event-status ${esc(e.status)}">${esc(e.status==='ok'?'รับข้อมูล':e.status==='error'?'ผิดพลาด':e.status==='warning'?'เตือน':e.status==='pending'?'รอยืนยัน':'ข้อมูล')}</span></div><button class="event-detail-toggle" type="button" data-event-toggle="${esc(id)}" aria-expanded="${open}">${open?'ซ่อนรายละเอียด':'ดูรายละเอียดและวิธีตรวจสอบ'} <span aria-hidden="true">${open?'⌃':'⌄'}</span></button>${open?`<div class="event-details"><b>รายละเอียด/แนวทาง</b><ul>${tips.map(t=>`<li>${esc(t)}</li>`).join('')}</ul><small>คำแนะนำเพื่อช่วยตรวจสอบเท่านั้น · ระบบไม่ได้ดำเนินการแก้ไขอุปกรณ์อัตโนมัติ</small></div>`:''}</div></article>`;
    }).join('') : '<p class="empty-state">ยังไม่มีเหตุการณ์ในหมวดนี้ · จะแสดงเมื่อ Dashboard ได้รับข้อมูลจริง</p>';
  }
  function setRecordsView(view) {
    const showFinance = view === 'finance';
    $('recordsEventsPanel').hidden = showFinance;
    $('recordsFinancePanel').hidden = !showFinance;
    $('recordsEventsTab').classList.toggle('active', !showFinance);
    $('recordsFinanceTab').classList.toggle('active', showFinance);
    $('recordsEventsTab').setAttribute('aria-selected', String(!showFinance));
    $('recordsFinanceTab').setAttribute('aria-selected', String(showFinance));
    $('recordsEventsTab').tabIndex = showFinance ? -1 : 0;
    $('recordsFinanceTab').tabIndex = showFinance ? 0 : -1;
    $('recordsEyebrow').textContent = showFinance ? 'FARM REPORTS' : 'ALERTS & EVENTS';
    $('recordsTitle').textContent = showFinance ? 'รายงานผลผลิตและการเงิน' : 'แจ้งเตือนและเหตุการณ์';
    $('recordsSubtitle').textContent = showFinance ? 'รายรับ–รายจ่ายและผลผลิตที่บันทึกในเบราว์เซอร์นี้' : 'เหตุการณ์จากอุปกรณ์และการตั้งค่าในเบราว์เซอร์นี้';
  }
  const monthlySummary = $('monthlyFinanceSummary');
  const recordsMobileQuery = window.matchMedia('(max-width: 759px)');
  const syncMonthlySummary = () => { if (monthlySummary) monthlySummary.open = !recordsMobileQuery.matches; };
  syncMonthlySummary();
  recordsMobileQuery.addEventListener('change', syncMonthlySummary);
  function navigate(requestedPage) {
    const openFinance = ['finance', 'reports'].includes(requestedPage);
    const openEvents = ['events', 'alerts', 'records'].includes(requestedPage);
    const aliases = { overview: 'home', sensor: 'sensors', control: 'water', 'device-diagnostics': 'devices', 'connection-page': 'system', settings: 'system', events: 'records', finance: 'records', reports: 'records', alerts: 'records' };
    if (!accessPolicy()?.mayAccessPage(currentRole(), requestedPage)) {
      requestedPage = 'home';
      toast('บัญชีนี้ไม่มีสิทธิ์เปิดหน้านี้');
    }
    let page = aliases[requestedPage] || requestedPage;
    if (!document.querySelector(`[data-page="${page}"]`)) page = 'home';
    document.querySelectorAll('.page').forEach(n => n.classList.toggle('active', n.dataset.page === page));
    const navPage = openFinance ? 'reports' : openEvents ? 'alerts' : page === 'weather' ? 'home' : (page === 'devices' || page === 'system' || page === 'profile') ? 'settings' : page;
    document.querySelectorAll('[data-nav]').forEach(n => n.classList.toggle('active', n.dataset.nav === navPage));
    const hashPage = openFinance ? 'finance' : (requestedPage === 'records' ? 'records' : openEvents ? 'events' : page);
    history.replaceState(null, '', `#${hashPage}`);
    window.scrollTo(0, 0);
    if (page === 'records') setRecordsView(openFinance ? 'finance' : 'events');
    if (page === 'system' && requestedPage === 'system') requestAnimationFrame(() => $('mqttPass')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
  document.querySelectorAll('[data-nav]').forEach(el => el.addEventListener('click', () => navigate(el.dataset.nav)));
  document.querySelectorAll('[data-route]').forEach(el => el.addEventListener('click', () => navigate(el.dataset.route)));
  document.querySelectorAll('[data-records-view]').forEach(el => el.addEventListener('click', () => navigate(el.dataset.recordsView)));
  window.addEventListener('hashchange', () => navigate(location.hash.slice(1)));
  navigate(location.hash.slice(1) || 'home');

  function openWaterRelay(relayId) {
    if (!SmartFarmConfig.relays.some(relay => relay.id === relayId)) return;
    selectedFarmRelay = relayId;
    $('scheduleRelay').value = relayId;
    scheduleFeedback = '';
    renderScheduleEditor(FarmState.get());
    navigate('water');
    requestAnimationFrame(() => {
      const card = [...document.querySelectorAll('#waterRelays [data-relay]')].find(item => item.dataset.relay === relayId);
      if (!card) return;
      card.classList.add('farm-relay-target');
      card.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
      card.focus({ preventScroll: true });
    });
  }
  document.querySelectorAll('[data-home-relay]').forEach(row => row.addEventListener('click', () => openWaterRelay(row.dataset.homeRelay)));

  const COMMAND_STEPS = ['ยืนยันคำสั่ง', 'กำลังส่ง', 'รอ ESP ยืนยัน', 'ยืนยันสถานะแล้ว'];
  function commandProgressMarkup(relayLabel, command) {
    if (command.state === 'idle') return '';
    const activeIndex = { confirming: 0, cancelled: 0, sending: 1, awaiting_ack: 2, confirmed: 3, timeout: 2, failed: 1 }[command.state] ?? 0;
    const steps = COMMAND_STEPS.map((label, index) => {
      const complete = command.state === 'confirmed' || index < activeIndex;
      const failed = ['failed', 'timeout'].includes(command.state) && index === activeIndex;
      const cancelled = command.state === 'cancelled' && index === 0;
      const current = index === activeIndex && !complete && !failed && !cancelled;
      const icon = complete ? '✓' : failed ? '!' : cancelled ? '–' : String(index + 1);
      const classes = [complete && 'is-complete', failed && 'is-failed', cancelled && 'is-cancelled', current && 'is-current'].filter(Boolean).join(' ');
      return `<li class="${classes}"><span>${icon}</span><small>${label}</small></li>`;
    }).join('');
    return `<section class="command-progress" data-state="${esc(command.state)}" aria-live="polite" aria-label="${esc(relayLabel)} · ${esc(commandLabels[command.state] || command.state)}"><div class="command-progress-heading"><b>สถานะคำสั่ง</b><span>${esc(commandLabels[command.state] || command.state)}</span></div><ol class="command-stepper">${steps}</ol><p>${esc(command.message)}</p></section>`;
  }
  function relayMarkup(r, s, simple = false) {
    const val = s.relays[r.id], state = val === true ? 'เปิดอยู่' : val === false ? 'ปิดอยู่' : 'ยังไม่มีข้อมูล';
    const command = relayCommandFlow.get(r.id), pending = relayCommandFlow.isPending(r.id);
    const dataState = val === true ? 'on' : val === false ? 'off' : 'unknown';
    const pressed = val === null ? 'mixed' : String(val === true);
    const action = !mayOperate() ? 'โหมดผู้ชม · ดูได้อย่างเดียว' : val === null ? 'ยังสั่งงานไม่ได้' : val ? 'ปิด' : 'เปิด';
    const disabledReason = !mayOperate() ? 'โหมดผู้ชม · ดูสถานะได้ แต่สั่งงานไม่ได้' : pending ? 'กำลังรอคำสั่งก่อนหน้า' : s.emergency?.active ? 'Emergency Stop ทำงาน · firmware ล็อกรีเลย์' : s.connection !== 'online' ? 'ปุ่มถูกปิด · MQTT ยังไม่เชื่อมต่อ' : s.espOnline !== true ? 'ปุ่มถูกปิด · รอ heartbeat ล่าสุดจาก ESP' : val === null ? 'ปุ่มถูกปิด · ยังไม่มีสถานะรีเลย์ล่าสุด' : '';
    return `<article class="card relay-card" data-relay="${esc(r.id)}" tabindex="-1"><div class="relay-top"><span class="relay-icon">${esc(r.icon)}</span></div><div class="relay-control"><div><div class="relay-name">${esc(r.label)}</div><div class="relay-state ${val === true ? 'on' : val === false ? 'off' : ''}">${pending ? commandLabels[command.state] : state}</div></div><button class="relay-switch" data-state="${dataState}" data-relay-toggle="${esc(r.id)}" aria-pressed="${pressed}" aria-label="${esc(r.label)} · ${esc(state)} · ${pending ? 'กำลังรอ ESP ยืนยัน' : action === 'ยังสั่งงานไม่ได้' ? action : `กดเพื่อ${action}`}" ${!mayOperate() || pending || s.connection !== 'online' || s.espOnline !== true || val === null || s.emergency?.active ? 'disabled' : ''}>${pending ? 'รอ ESP' : val === null ? 'รอข้อมูล' : val ? 'ปิด' : 'เปิด'}</button></div>${disabledReason ? `<p class="relay-disabled-reason" role="status">${esc(disabledReason)}</p>` : ''}${commandProgressMarkup(r.label, command)}</article>`;
  }
  function renderScheduleEditor(s, force = false) {
    const id = $('scheduleRelay').value, relay = SmartFarmConfig.relays.find(item => item.id === id), pending = schedulePending.has(id);
    if (scheduleDraft?.id !== id) scheduleDraft = null;
    if (scheduleDraftActive && !force && scheduleDraft?.id === id) { $('scheduleFeedback').textContent = scheduleFeedback; return; }
    const slots = scheduleDraft?.id === id ? scheduleDraft.slots : s.schedules?.[id]?.slots;
    $('scheduleModeHint').textContent = s.mode === 'AUTO' ? 'โหมด AUTO · ตารางที่บันทึกจะถูกใช้โดย ESP ตามเวลาของอุปกรณ์' : s.mode === 'MANUAL' ? 'โหมด MANUAL · ตารางจะทำงานเมื่อเปลี่ยน ESP กลับเป็น AUTO' : 'รอสถานะ AUTO/MANUAL จาก ESP';
    const editor = $('scheduleEditor');
    if (!Array.isArray(slots)) { editor.innerHTML = `<div class="schedule-empty">${s.espOnline === true ? 'กำลังรอ schedule/status จาก ESP สำหรับ' : 'เชื่อมต่อ MQTT และรอ ESP online เพื่ออ่านตารางของ'} ${esc(relay?.label || id)}</div>`; $('scheduleFeedback').textContent = scheduleFeedback; return; }
    const locked = !mayOperate() || pending || s.connection !== 'online' || s.espOnline !== true;
    const timePreset = (hour,index) => { const start = hour * 60 + index * 30; const format = minute => `${String(Math.floor(minute / 60) % 24).padStart(2,'0')}:${String(minute % 60).padStart(2,'0')}`; return { on: format(start), off: format(start + 30) }; };
    const enabledCount = slots.filter(slot => slot.enabled).length;
    editor.innerHTML = `<form id="scheduleForm" data-schedule-id="${esc(id)}">
      <div class="schedule-helper"><b>ตั้งเวลา 3 ขั้นตอน</b><span>เลือกช่วงเวลา → กดเพิ่มรอบหากต้องการ → บันทึกและรอ ESP ยืนยัน</span></div>
      <div class="schedule-quick-actions" role="group" aria-label="ตั้งตารางด่วน">
        <button type="button" data-add-schedule-slot ${locked||enabledCount>=slots.length?'disabled':''}>＋ เพิ่มรอบเวลา</button>
        <button type="button" data-schedule-preset="morning" ${locked?'disabled':''}>☀ ตั้งรอบเช้า 06:00–06:20</button>
        <button type="button" data-schedule-preset="evening" ${locked?'disabled':''}>☾ ตั้งรอบเย็น 17:00–17:20</button>
      </div>
      <p class="schedule-count">${enabledCount} / ${slots.length} รอบเปิดใช้งาน</p>
      <div class="schedule-slot-list">${slots.map((slot,index) => `<fieldset class="schedule-slot" data-schedule-slot="${index}" ${!slot.enabled?'data-disabled-slot="true"':''}><legend>รอบที่ ${index+1} ${slot.enabled?'<span class="schedule-active-label">เปิดใช้งาน</span>':'<span class="schedule-inactive-label">ยังไม่ตั้ง</span>'}</legend><label class="schedule-toggle"><input type="checkbox" data-slot-toggle="${index}" ${slot.enabled?'checked':''} ${locked?'disabled':''}><span>${slot.enabled?'เปิดใช้งานรอบนี้':'แตะเพื่อเปิดรอบนี้'}</span></label><div class="schedule-time-fields"><label>เวลาเปิด<input type="time" data-slot-time="${index}" data-field="on" value="${esc(slot.on)}" ${!slot.enabled||locked?'disabled':''} ${slot.enabled?'required':''}></label><label>เวลาปิด<input type="time" data-slot-time="${index}" data-field="off" value="${esc(slot.off)}" ${!slot.enabled||locked?'disabled':''} ${slot.enabled?'required':''}></label></div><div class="schedule-presets" role="group" aria-label="เติมเวลาแนะนำ รอบที่ ${index+1}"><button type="button" data-slot-preset="${index}" data-on="${timePreset(6,index).on}" data-off="${timePreset(6,index).off}" ${locked?'disabled':''}>เช้า ${timePreset(6,index).on}–${timePreset(6,index).off}</button><button type="button" data-slot-preset="${index}" data-on="${timePreset(17,index).on}" data-off="${timePreset(17,index).off}" ${locked?'disabled':''}>เย็น ${timePreset(17,index).on}–${timePreset(17,index).off}</button><button type="button" class="schedule-remove-slot" data-remove-schedule-slot="${index}" ${locked||!slot.enabled?'disabled':''}>ปิดรอบนี้</button></div></fieldset>`).join('')}</div><button class="button primary schedule-save" type="submit" ${locked?'disabled':''}>${pending?'กำลังรอ ESP ยืนยัน…':`บันทึกตาราง ${esc(relay?.label||id)}`}</button></form>`;
    $('scheduleFeedback').textContent = pending ? 'ส่งตารางแล้ว · กำลังรอ schedule/status จาก ESP' : scheduleFeedback;
  }
  function beginScheduleDraft() {
    const id = $('scheduleRelay').value;
    if (scheduleDraft?.id === id) return;
    const slots = FarmState.get().schedules?.[id]?.slots;
    if (Array.isArray(slots)) scheduleDraft = { id, slots: slots.map(slot => ({ ...slot })) };
  }
  function captureScheduleDraft() {
    const form = $('scheduleEditor').querySelector('#scheduleForm'); if (!form) return;
    const id = form.dataset.scheduleId;
    scheduleDraft = { id, slots: Array.from({ length: SmartFarmConfig.scheduleSlotCount }, (_, index) => ({
      enabled: Boolean(form.querySelector(`[data-slot-toggle="${index}"]`)?.checked),
      on: form.querySelector(`[data-slot-time="${index}"][data-field="on"]`)?.value || '00:00',
      off: form.querySelector(`[data-slot-time="${index}"][data-field="off"]`)?.value || '00:00'
    })) };
  }
  $('scheduleEditor').addEventListener('pointerdown', event => { if (event.target.matches('[data-slot-toggle], [data-slot-time]')) { beginScheduleDraft(); scheduleDraftActive = true; } });
  $('scheduleEditor').addEventListener('focusin', event => { if (event.target.matches('[data-slot-toggle], [data-slot-time]')) { beginScheduleDraft(); scheduleDraftActive = true; } });
  $('scheduleEditor').addEventListener('input', event => { if (event.target.matches('[data-slot-toggle], [data-slot-time]')) { beginScheduleDraft(); scheduleDraftActive = true; captureScheduleDraft(); } });
  $('scheduleEditor').addEventListener('change', event => { if (event.target.matches('[data-slot-toggle], [data-slot-time]')) { beginScheduleDraft(); scheduleDraftActive = true; captureScheduleDraft(); } });
  $('scheduleRelay').addEventListener('change', () => { scheduleDraftActive = false; scheduleDraft = null; scheduleFeedback = ''; renderScheduleEditor(FarmState.get()); });
  $('scheduleEditor').addEventListener('change', event => {
    const checkbox = event.target.closest('[data-slot-toggle]'); if (!checkbox) return;
    const index = checkbox.dataset.slotToggle, enabled = checkbox.checked;
    document.querySelectorAll(`[data-slot-time="${index}"]`).forEach(input => { input.disabled = !enabled || schedulePending.has($('scheduleRelay').value); input.required = enabled; });
  });
  $('scheduleEditor').addEventListener('click', event => {
    const refreshDraftUI = () => {
      const slots = [...$('scheduleEditor').querySelectorAll('[data-slot-toggle]')];
      const count = slots.filter(input => input.checked).length;
      const countLabel = $('scheduleEditor').querySelector('.schedule-count');
      if (countLabel) countLabel.textContent = `${count} / ${slots.length} รอบเปิดใช้งาน`;
      slots.forEach(input => {
        const index = input.dataset.slotToggle, enabled = input.checked;
        const fieldset = input.closest('.schedule-slot');
        const legend = fieldset?.querySelector('legend');
        if (legend) legend.innerHTML = `รอบที่ ${Number(index)+1} ${enabled?'<span class="schedule-active-label">เปิดใช้งาน</span>':'<span class="schedule-inactive-label">ยังไม่ตั้ง</span>'}`;
        const toggleText = input.parentElement?.querySelector('span');
        if (toggleText) toggleText.textContent = enabled ? 'เปิดใช้งานรอบนี้' : 'แตะเพื่อเปิดรอบนี้';
        fieldset?.querySelectorAll('[data-slot-time]').forEach(time => { time.disabled = !enabled; time.required = enabled; });
        const remove = fieldset?.querySelector('[data-remove-schedule-slot]');
        if (remove) remove.disabled = !enabled;
      });
    };
    const add = event.target.closest('[data-add-schedule-slot]');
    if (add && !add.disabled) {
      const first = [...$('scheduleEditor').querySelectorAll('[data-slot-toggle]')].find(input => !input.checked);
      if (first) {
        first.checked = true;
        first.dispatchEvent(new Event('change', { bubbles: true }));
        const index = first.dataset.slotToggle;
        const on = $('scheduleEditor').querySelector(`[data-slot-time="${index}"][data-field="on"]`);
        const off = $('scheduleEditor').querySelector(`[data-slot-time="${index}"][data-field="off"]`);
        on.value = index === '0' ? '06:00' : index === '1' ? '12:00' : index === '2' ? '17:00' : '20:00';
        off.value = index === '0' ? '06:20' : index === '1' ? '12:20' : index === '2' ? '17:20' : '20:20';
        scheduleFeedback = 'เพิ่มรอบแล้ว · ตรวจเวลาแล้วกดบันทึกตาราง';
        refreshDraftUI(); captureScheduleDraft();
      }
      return;
    }
    const bulk = event.target.closest('[data-schedule-preset]');
    if (bulk && !bulk.disabled) {
      const morning = bulk.dataset.schedulePreset === 'morning';
      const starts = morning ? ['06:00','06:30','07:00','07:30'] : ['17:00','17:30','18:00','18:30'];
      const ends = morning ? ['06:20','06:50','07:20','07:50'] : ['17:20','17:50','18:20','18:50'];
      const inputs = $('scheduleEditor').querySelectorAll('[data-slot-toggle]');
      inputs.forEach((input,index) => {
        input.checked = index === 0;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const on = $('scheduleEditor').querySelector(`[data-slot-time="${index}"][data-field="on"]`);
        const off = $('scheduleEditor').querySelector(`[data-slot-time="${index}"][data-field="off"]`);
        on.value = starts[index]; off.value = ends[index];
      });
      scheduleFeedback = `ตั้งรอบ${morning?'เช้า':'เย็น'}แล้ว · ตรวจสอบก่อนบันทึก`;
      refreshDraftUI(); captureScheduleDraft();
      return;
    }
    const remove = event.target.closest('[data-remove-schedule-slot]');
    if (remove && !remove.disabled) {
      const index = remove.dataset.removeScheduleSlot;
      const checkbox = $('scheduleEditor').querySelector(`[data-slot-toggle="${index}"]`);
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      scheduleFeedback = 'ปิดรอบที่เลือกแล้ว · กดบันทึกเพื่อส่งการเปลี่ยนแปลงไปยัง ESP';
      captureScheduleDraft(); scheduleDraftActive = true;
      renderScheduleEditor(FarmState.get(), true);
      return;
    }
    const preset = event.target.closest('[data-slot-preset]'); if (!preset || preset.disabled) return;
    const index = preset.dataset.slotPreset, checkbox = $('scheduleEditor').querySelector(`[data-slot-toggle="${index}"]`);
    if (!checkbox || checkbox.disabled) return;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    $('scheduleEditor').querySelector(`[data-slot-time="${index}"][data-field="on"]`).value = preset.dataset.on;
    $('scheduleEditor').querySelector(`[data-slot-time="${index}"][data-field="off"]`).value = preset.dataset.off;
    captureScheduleDraft(); scheduleDraftActive = true;
  });
  $('scheduleEditor').addEventListener('submit', async event => {
    if (event.target.id !== 'scheduleForm') return;
    event.preventDefault(); if (!requireRole(mayOperate, 'Viewer ไม่มีสิทธิ์สั่งงานหรือตั้งตาราง')) return; const id = event.target.dataset.scheduleId, state = FarmState.get();
    if (state.connection !== 'online' || state.espOnline !== true) { scheduleFeedback = 'ต้องเชื่อมต่อ MQTT และ ESP ก่อนบันทึก'; renderScheduleEditor(state); return; }
    if (!state.schedules[id]) { scheduleFeedback = 'ยังไม่ได้รับ schedule/status จาก ESP'; renderScheduleEditor(state); return; }
    captureScheduleDraft();
    const slots = scheduleDraft.slots;
    let normalized; try { normalized = FarmState.normalizeSchedule(id,{slots}); } catch(error) { scheduleFeedback = error.message; toast(error.message); renderScheduleEditor(state); return; }
    scheduleDraft = { id, slots: normalized.slots.map(slot => ({ ...slot })) };
    schedulePending.add(id); scheduleFeedback = 'กำลังส่งตารางไปยัง ESP…'; renderScheduleEditor(FarmState.get(), true);
    let confirmed = false;
    try { confirmed = await FarmMqtt.commandSchedule(id,normalized); if (!confirmed) throw Error('ESP ยังไม่ยืนยันตารางเวลานี้'); scheduleFeedback = 'ESP ยืนยันและรายงานตารางใหม่แล้ว'; addEvent('system','ESP ยืนยันตารางเวลา',SmartFarmConfig.relays.find(x=>x.id===id)?.label || id,'ok'); toast('บันทึกตารางเวลาเรียบร้อย'); }
    catch(error) { scheduleFeedback = `บันทึกไม่สำเร็จ: ${error.message}`; FarmState.addError('schedule-command',error.message); toast(error.message); }
    finally { schedulePending.delete(id); if (confirmed) { scheduleDraftActive = false; scheduleDraft = null; } else scheduleDraftActive = true; renderScheduleEditor(FarmState.get(), true); }
  });
  const relayCommandFlow = new RelayCommandMachine({
    relayIds: SmartFarmConfig.relays.map(relay => relay.id),
    getSnapshot: () => FarmState.get(),
    commandRelay: (id, target, hooks) => FarmMqtt.commandRelay(id, target, hooks),
    confirm: confirmRelayCommand,
    onChange: command => {
      if (command.state === 'sending') addEvent('relay', 'ส่งคำสั่ง Relay', `${SmartFarmConfig.relays.find(r => r.id === command.relayId)?.label || command.relayId}: ${command.target ? 'ON' : 'OFF'} · รอ ESP ยืนยัน`, 'pending');
      if (command.state === 'confirmed') { addEvent('relay', 'ESP ยืนยันคำสั่ง Relay', `${SmartFarmConfig.relays.find(r => r.id === command.relayId)?.label || command.relayId}: ${command.target ? 'ON' : 'OFF'}`, 'ok'); toast('ESP8266 ยืนยันสถานะแล้ว'); }
      if (command.state === 'timeout' || command.state === 'failed') { addEvent('error', commandLabels[command.state], command.message, command.state === 'timeout' ? 'warning' : 'error'); toast(command.message); }
      render(FarmState.get());
    }
  });
  function confirmRelayCommand({ relayId, target, snapshot }) {
    const label = SmartFarmConfig.relays.find(relay => relay.id === relayId)?.label || relayId;
    const dialog = $('commandConfirmDialog');
    if (!dialog?.showModal) return Promise.resolve(window.confirm(`ยืนยัน${target ? 'เปิด' : 'ปิด'}${label}หรือไม่?\nคำสั่งจะส่งไปยัง ESP8266`));
    $('commandConfirmTitle').textContent = `ยืนยัน${target ? 'เปิด' : 'ปิด'}${label}`;
    $('commandConfirmText').textContent = `สถานะปัจจุบัน: ${snapshot.relays[relayId] ? 'เปิด' : 'ปิด'} · โหมด ${snapshot.mode || 'ยังไม่ทราบ'}`;
    return new Promise(resolve => {
      let settled = false;
      const finish = value => { if (settled) return; settled = true; dialog.removeEventListener('close', onClose); resolve(value); };
      const onClose = () => finish(dialog.returnValue === 'confirm');
      $('cancelRelayCommand').onclick = () => { dialog.close('cancel'); finish(false); };
      $('confirmRelayCommand').onclick = () => { dialog.close('confirm'); finish(true); };
      dialog.returnValue = '';
      dialog.addEventListener('close', onClose, { once: true });
      dialog.showModal();
    });
  }
  function bindRelayButtons() {
    document.querySelectorAll('[data-relay-toggle]').forEach(btn => btn.addEventListener('click', async () => {
      if (!requireRole(mayOperate, 'Viewer ไม่มีสิทธิ์สั่งงานรีเลย์')) return;
      const id = btn.dataset.relayToggle, snapshot = FarmState.get();
      const target = snapshot.relays[id] === false;
      try { await relayCommandFlow.request(id, target); }
      catch (error) { toast(error.message); }
    }));
  }
  function detail(value, suffix = '') { return value === null || value === undefined || value === '' ? 'ยังไม่มีข้อมูล' : `${value}${suffix}`; }
  function renderHomeEquipment(s) {
    document.querySelectorAll('[data-home-relay]').forEach(row => {
      const value = s.relays?.[row.dataset.homeRelay];
      row.dataset.state = value === true ? 'on' : value === false ? 'off' : 'unknown';
      const label = value === true ? 'เปิดอยู่' : value === false ? 'ปิดอยู่' : 'รอข้อมูล';
      const status = row.querySelector('[data-home-relay-status]');
      if (status) status.textContent = label;
      row.setAttribute('aria-label', `${row.querySelector('span:not(.home-row-chevron)')?.textContent || row.dataset.homeRelay} · ${label} · เลือกเพื่อเปิดหน้าควบคุม`);
    });
  }
  function bindSensorAlertSettings() {
    const temperatureInput = $('sensorTempThreshold'), humidityInput = $('sensorHumidityThreshold'), feedback = $('sensorAlertFeedback');
    temperatureInput.value = String(sensorAlertThresholds.temperature); humidityInput.value = String(sensorAlertThresholds.humidity);
    $('sensorAlertForm').addEventListener('submit', event => {
      event.preventDefault();
      if (!requireRole(mayManageSettings, 'เฉพาะ Owner เท่านั้นที่จัดการการตั้งค่าได้')) return;
      try {
        const result = sensorAlertConfig.save({ temperature: temperatureInput.value === '' ? NaN : Number(temperatureInput.value), humidity: humidityInput.value === '' ? NaN : Number(humidityInput.value) });
        sensorAlertThresholds = result.settings;
        feedback.dataset.state = result.persisted ? 'saved' : 'session';
        feedback.textContent = result.persisted ? `บันทึกแล้ว · อุณหภูมิ >${sensorAlertThresholds.temperature} °C · ความชื้น >${sensorAlertThresholds.humidity}% RH · เก็บในเบราว์เซอร์นี้` : 'นำเกณฑ์ไปใช้แล้ว แต่เบราว์เซอร์ไม่อนุญาตให้บันทึกข้าม session';
        const state = FarmState.get();
        if (sensorUpdatedAt && Date.now() - sensorUpdatedAt <= SENSOR_ALERT_MAX_AGE_MS) recordSensorAlertTransitions(state);
        render(state); toast('บันทึกเกณฑ์แจ้งเตือนแล้ว');
      } catch (error) { feedback.dataset.state = 'error'; feedback.textContent = error.message; }
    });
    $('resetSensorAlertThresholds').addEventListener('click', () => {
      if (!requireRole(mayManageSettings, 'เฉพาะ Owner เท่านั้นที่จัดการการตั้งค่าได้')) return;
      temperatureInput.value = String(sensorAlertConfig.defaults.temperature); humidityInput.value = String(sensorAlertConfig.defaults.humidity);
      const result = sensorAlertConfig.save(sensorAlertConfig.defaults); sensorAlertThresholds = result.settings;
      feedback.dataset.state = result.persisted ? 'saved' : 'session';
      feedback.textContent = result.persisted ? 'คืนค่าเริ่มต้นตัวอย่างแล้ว · เก็บในเบราว์เซอร์นี้' : 'คืนค่าเริ่มต้นแล้ว · ใช้ใน session นี้เท่านั้น';
      const state = FarmState.get();
      if (sensorUpdatedAt && Date.now() - sensorUpdatedAt <= SENSOR_ALERT_MAX_AGE_MS) recordSensorAlertTransitions(state);
      render(state);
    });
  }
  function renderHomeAlert(s) {
    const card = $('homeAlert'), action = $('homeAlertAction'); let level = '', title = '', detailText = '', route = 'system', actionText = 'ตรวจระบบ';
    const sensorAlerts = currentSensorAlerts(s), health = deriveDashboardHealth(s);
    if (s.emergency?.active) { level = 'danger'; title = 'Emergency Stop ทำงานอยู่'; detailText = `Firmware ล็อกรีเลย์ทั้งหมด${s.emergency.source ? ` · แหล่งที่มา: ${s.emergency.source}` : ''}`; }
    else if (s.systemError) { level = 'danger'; title = `Firmware แจ้งเตือน: ${s.systemError.code}`; detailText = s.systemError.message; }
    else if (s.connection === 'error') { level = 'danger'; title = 'การเชื่อมต่อ MQTT มีปัญหา'; detailText = s.connectionReason || 'ตรวจสอบการเชื่อมต่อในหน้าระบบ'; }
    else if (s.connection === 'reconnecting') { level = 'warning'; title = 'กำลังเชื่อมต่อระบบฟาร์มใหม่'; detailText = s.connectionReason || 'กำลังรอการเชื่อมต่อกลับมา'; }
    else if (s.espOnline === false && (s.heartbeatAt > 0 || s.connection === 'online')) { level = 'danger'; title = 'ESP8266 ออฟไลน์'; detailText = 'ไม่ได้รับ heartbeat ล่าสุด · ตรวจสอบไฟและ Wi-Fi ของตัวควบคุม'; }
    else if (s.connection === 'connecting') { level = 'warning'; title = 'กำลังเชื่อมต่อ MQTT'; detailText = 'รอการยืนยันสถานะจาก ESP8266'; }
    else if (s.espOnline === true && health.rtc.alert) { const alert = health.rtc.alert; level = alert.level; title = alert.title; detailText = alert.detail; route = 'devices'; actionText = 'ดูสถานะ RTC'; }
    else if (sensorAlerts.length) { level = 'warning'; title = 'ค่าเซนเซอร์เกินเกณฑ์แจ้งเตือน'; detailText = sensorAlerts.map(alert => `${alert.label} ${alert.key === 'temperature' ? formatTemperature(alert.value) : alert.value.toFixed(1)} ${alert.unit} · เกณฑ์ >${alert.threshold} ${alert.unit}`).join(' · '); }
    card.dataset.level = level || 'clear'; card.hidden = !level;
    $('homeAlertTitle').textContent = title; $('homeAlertDetail').textContent = detailText;
    if (action) { action.dataset.route = route; action.textContent = actionText; }
  }
  function deriveDashboardHealth(s) {
    const d = s.device || {}, freshHeartbeat = s.espOnline === true;
    const source = typeof d.clockSource === 'string' ? d.clockSource.trim().toLowerCase() : '';
    const sourceLabel = source === 'rtc' || source === 'ds3231' ? 'DS3231' : source === 'ntp' ? 'NTP (สำรอง)' : source === 'none' ? 'ไม่มีแหล่งเวลา' : (d.clockSource ? String(d.clockSource) : 'ยังไม่มีข้อมูล');
    const clockValid = typeof d.clockValid === 'boolean' ? d.clockValid : null;
    const rtcKnown = typeof d.rtc === 'boolean';
    const rtcCoreState = !rtcKnown ? 'unknown' : clockValid === false ? 'danger' : d.rtc ? 'online' : 'warning';
    const rtcStatus = !rtcKnown ? 'ยังไม่มีข้อมูล' : d.rtc ? 'พร้อม' : 'ไม่พร้อม';
    const ntpStatus = d.ntp === true ? 'พร้อม' : d.ntp === false ? 'ไม่พร้อม' : source === 'ntp' ? 'ใช้งานเป็นแหล่งเวลา' : 'ยังไม่มีข้อมูล';
    const clockValidStatus = clockValid === true ? 'ผ่าน' : clockValid === false ? 'ไม่ผ่าน' : 'ยังไม่มีข้อมูล';
    let rtcAlert = null;
    if (clockValid === false) rtcAlert = { level: 'danger', title: d.rtc === false ? 'DS3231 ไม่พร้อมและเวลาไม่ผ่าน validation' : 'เวลาอุปกรณ์ไม่ผ่าน validation', detail: 'ESP รายงาน clockValid=false · อย่าพึ่งพาเวลาหรือตารางอัตโนมัติจนกว่าจะยืนยันแหล่งเวลาได้' };
    else if (d.rtc === false && source === 'ntp' && clockValid === true) rtcAlert = { level: 'warning', title: 'DS3231 ไม่พร้อม · ใช้ NTP สำรอง', detail: 'ESP รายงาน clockSource=NTP และ clockValid=true · เวลาที่แสดงอ้างอิง NTP; ตรวจ DS3231/แบตเตอรี่/สาย I²C เมื่อสะดวก' };
    else if (d.rtc === false) rtcAlert = { level: 'warning', title: 'DS3231 รายงานว่าไม่พร้อม', detail: `ESP รายงาน rtc=false${sourceLabel !== 'ยังไม่มีข้อมูล' ? ` · แหล่งเวลาที่รายงาน: ${sourceLabel}` : ''} · สถานะนี้ไม่ใช่หลักฐานว่า Wi-Fi ออฟไลน์` };
    const rtcMeta = !freshHeartbeat ? 'ไม่มี heartbeat สด · สถานะด้านล่างอาจเป็นข้อมูลล่าสุดที่ค้างอยู่' : source === 'ntp' ? `ใช้ NTP สำรอง · เวลา ${clockValid === true ? 'ผ่าน validation' : clockValid === false ? 'ไม่ผ่าน validation' : 'ยังไม่ยืนยัน'}` : sourceLabel !== 'ยังไม่มีข้อมูล' ? `แหล่งเวลา: ${sourceLabel}` : 'รอสถานะเวลาใน heartbeat';
    const rtc = { state: freshHeartbeat ? rtcCoreState : 'unknown', status: !freshHeartbeat && rtcKnown ? `ข้อมูลเก่า · ${rtcStatus}` : rtcStatus, source: sourceLabel, ntp: ntpStatus, clockValid: clockValidStatus, meta: rtcMeta, alert: freshHeartbeat ? rtcAlert : null };

    const hasSensorData = Number.isFinite(s.temperature) || Number.isFinite(s.humidity);
    const sensorAge = sensorUpdatedAt ? Date.now() - sensorUpdatedAt : Infinity;
    const dhtState = !hasSensorData ? 'unknown' : sensorAge > SENSOR_ALERT_MAX_AGE_MS ? 'warning' : 'online';
    const dht = { state: dhtState, status: !hasSensorData ? 'รอข้อมูล' : dhtState === 'warning' ? 'ข้อมูลเก่า' : 'กำลังส่งข้อมูล', meta: !hasSensorData ? 'ยังไม่มีค่าที่ได้รับ' : sensorUpdatedAt ? `ได้รับล่าสุด ${new Date(sensorUpdatedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}` : 'ได้รับค่าจาก DHT11' };

    const rawIp = typeof d.ip === 'string' ? d.ip.trim() : '';
    let network;
    if (!freshHeartbeat) network = { state: 'unknown', value: rawIp && rawIp !== '0.0.0.0' ? `${rawIp} · ข้อมูลเก่า` : 'รอ heartbeat', detail: 'ไม่มี heartbeat สด · ยังสรุปสถานะ Wi-Fi ปัจจุบันไม่ได้' };
    else if (d.wifi === false) network = { state: 'offline', value: 'Wi-Fi ออฟไลน์', detail: 'สถานะ Wi-Fi จาก telemetry' };
    else if (rawIp && rawIp !== '0.0.0.0') network = { state: 'online', value: rawIp, detail: 'IP ได้รับจาก heartbeat MQTT' };
    else if (rawIp === '0.0.0.0') network = { state: 'warning', value: 'รอ DHCP', detail: 'อุปกรณ์ยังไม่มี IP ที่ใช้งานได้' };
    else network = { state: 'unknown', value: 'IP ไม่ได้รายงาน', detail: 'ไม่พบค่า IP ใน heartbeat · ไม่ได้แปลว่า Wi-Fi ออฟไลน์' };
    const ip = { value: !freshHeartbeat && !rawIp ? 'ยังไม่มีข้อมูล' : rawIp || (d.wifi === false ? '—' : 'ยังไม่มีข้อมูล'), detail: !freshHeartbeat ? 'รอ heartbeat สด · ไม่สรุปสถานะ Wi-Fi' : d.wifi === false ? 'ESP รายงานว่า Wi-Fi ออฟไลน์' : rawIp && rawIp !== '0.0.0.0' ? 'ได้รับจาก heartbeat MQTT' : rawIp === '0.0.0.0' ? 'รอรับ IP จาก DHCP' : 'ไม่พบฟิลด์ IP ใน heartbeat MQTT', state: network.state };

    const connectionLabels = { offline: 'ยังไม่เชื่อมต่อ', connecting: 'กำลังเชื่อมต่อ', online: 'เชื่อมต่อแล้ว', reconnecting: 'กำลังเชื่อมต่อใหม่', error: 'เชื่อมต่อขัดข้อง' };
    const mqttState = s.connection === 'online' ? 'online' : s.connection === 'error' ? 'danger' : s.connection === 'connecting' || s.connection === 'reconnecting' ? 'warning' : 'unknown';
    const mqtt = { state: mqttState, status: connectionLabels[s.connection] || 'ยังไม่มีข้อมูล', meta: s.connectionReason || (s.connection === 'online' ? 'Broker เชื่อมต่อแล้ว' : 'สถานะการเชื่อมต่อ MQTT') };
    const espState = s.espOnline === true ? 'online' : s.espOnline === false ? 'offline' : 'unknown';
    const espMeta = [d.firmware ? `FW ${d.firmware}` : null, Number.isFinite(d.rssi) ? `RSSI ${d.rssi} dBm` : null].filter(Boolean).join(' · ') || (freshHeartbeat ? 'ESP8266 · heartbeat สด' : 'รอ heartbeat');
    return { d, freshHeartbeat, mqtt, esp: { state: espState, status: espState === 'online' ? 'ออนไลน์' : espState === 'offline' ? 'ออฟไลน์' : 'ยังไม่มีข้อมูล', meta: espMeta }, dht, rtc, network, ip };
  }
  function renderDashboardHealth(s) {
    const health = deriveDashboardHealth(s);
    const setText = (id, value) => { const el = $(id); if (el) el.textContent = value; };
    const setState = (id, state) => { const el = $(id); if (el) el.dataset.state = state; };
    [['healthMqtt', health.mqtt], ['healthEsp', health.esp], ['healthDht', health.dht], ['healthRtc', health.rtc], ['healthNetwork', health.network]].forEach(([id, item]) => setState(id, item.state));
    setText('homeMqttStatus', health.mqtt.status); setText('homeMqttMeta', health.mqtt.meta);
    setText('homeEsp', health.esp.status); setText('homeEspMeta', health.esp.meta); setState('homeEsp', health.esp.state);
    setText('homeDhtStatus', health.dht.status); setText('homeDhtMeta', health.dht.meta);
    setText('homeRtcStatus', health.rtc.status); setText('homeRtcMeta', health.rtc.meta);
    setText('homeNetworkStatus', health.network.value); setText('homeNetworkMeta', health.network.detail);
    setText('deviceEspStatus', health.esp.status); setState('deviceEspStatus', health.esp.state);
    setText('deviceIp', health.ip.value); setText('deviceIpStatus', health.ip.detail);
    const ipMetric = $('deviceIpMetric'); if (ipMetric) { if (health.ip.state === 'offline') ipMetric.dataset.emphasis = 'danger'; else if (health.ip.state === 'warning') ipMetric.dataset.emphasis = 'warning'; else delete ipMetric.dataset.emphasis; }
    setText('connectionDeviceIp', `IP ${health.ip.value} · ${health.ip.detail}`);
    setText('sensorStatus', health.dht.status); setState('sensorStatus', health.dht.state);
    setText('rtcState', health.rtc.status); setText('clockSourceState', health.rtc.source); setText('ntpState', health.rtc.ntp); setText('clockValidState', health.rtc.clockValid);
    setText('espClock', txt(health.d.time)); setText('espDate', txt(health.d.date));
    setText('rtcStatusBadge', health.rtc.status); setState('rtcStatusBadge', health.rtc.state); setState('rtcDeviceCard', health.rtc.state);
    const note = $('rtcFaultNote');
    if (note) { note.hidden = !health.rtc.alert; if (health.rtc.alert) { note.dataset.level = health.rtc.alert.level; setText('rtcNoticeTitle', health.rtc.alert.title); setText('rtcNoticeDetail', health.rtc.alert.detail); } }
  }
  function formatRuntime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return 'ยังไม่มีข้อมูล';
    const whole = Math.floor(seconds), mins = Math.floor(whole / 60), secs = whole % 60;
    return mins ? `${mins} นาที ${secs} วินาที` : `${secs} วินาที`;
  }
  function renderHomeSchedule(s) {
    const d = s.device || {}, schedule = s.schedules?.pump?.slots;
    const pump = s.relays?.pump;
    const pumpState = $('homePumpState');
    pumpState.dataset.state = pump === true ? 'on' : pump === false ? 'off' : 'unknown';
    pumpState.textContent = pump === true ? 'ปั๊มน้ำกำลังทำงาน' : pump === false ? 'ปั๊มน้ำหยุดทำงาน' : 'รอสถานะปั๊มน้ำ';
    $('homePumpRuntime').textContent = pump === true ? formatRuntime(d.pumpRuntimeSec) : pump === false ? '—' : 'รอข้อมูล';
    $('homeModeHint').dataset.mode = s.mode || 'unknown';
    $('homeModeHint').textContent = s.mode === 'AUTO' ? 'โหมด AUTO · ตารางควบคุมโดย ESP' : s.mode === 'MANUAL' ? 'โหมด MANUAL · ตารางไม่สั่งงานจนกว่าจะกลับ AUTO' : 'รอสถานะ AUTO/MANUAL จาก ESP';
    const clock = typeof d.time === 'string' ? /T([01]\d|2[0-3]):([0-5]\d):[0-5]\d(?:[+-]\d\d:\d\d|Z)$/.exec(d.time) : null;
    if (!Array.isArray(schedule)) { $('homeNextSchedule').textContent = 'รอตารางจาก ESP'; return; }
    if (s.mode !== 'AUTO') { $('homeNextSchedule').textContent = s.mode === 'MANUAL' ? 'ไม่ทำงานในโหมด MANUAL' : 'รอสถานะโหมดจาก ESP'; return; }
    if (!d.clockValid || !clock) { $('homeNextSchedule').textContent = 'รอเวลาที่ถูกต้องจาก ESP'; return; }
    const nowMinute = Number(clock[1]) * 60 + Number(clock[2]);
    const active = schedule.find(slot => {
      if (!slot.enabled) return false;
      const [sh, sm] = slot.on.split(':').map(Number), [eh, em] = slot.off.split(':').map(Number);
      const start = sh * 60 + sm, end = eh * 60 + em;
      return start < end ? nowMinute >= start && nowMinute < end : nowMinute >= start || nowMinute < end;
    });
    if (active) { $('homeNextSchedule').textContent = `อยู่ในช่วง ${active.on}–${active.off}`; return; }
    const upcoming = schedule.filter(slot => slot.enabled).map(slot => ({ slot, delta: (Number(slot.on.slice(0,2)) * 60 + Number(slot.on.slice(3,5)) - nowMinute + 1440) % 1440 })).sort((a,b) => a.delta - b.delta)[0];
    if (!upcoming) { $('homeNextSchedule').textContent = 'ยังไม่มีช่วงเวลาเปิดใช้งาน'; return; }
    const wait = upcoming.delta, label = wait === 0 ? 'ถึงเวลาเริ่มตอนนี้' : wait < 60 ? `อีก ${wait} นาที` : `อีก ${Math.floor(wait / 60)} ชม. ${wait % 60} นาที`;
    $('homeNextSchedule').textContent = `${upcoming.slot.on} · ${label}`;
  }
  function renderTrend() {
    const root = $('sensorTrendChart');
    if (!root) return;
    const samples = sensorHistory.filter(p => Date.now() - p.at < HISTORY_WINDOW_MS);
    if (samples.length < 2) { root.innerHTML = '<p class="empty-state">รอข้อมูลเซนเซอร์อย่างน้อย 2 จุด</p>'; return; }
    const row = (key, label, unit, color, precision = 1) => {
      const threshold = sensorAlertThresholds[key], values = samples.map(p => p[key]), min = Math.min(...values, threshold), max = Math.max(...values, threshold), span = max - min || 1;
      const firstAt = samples[0].at, elapsed = Math.max(1, samples[samples.length - 1].at - firstAt);
      const points = values.map((value,i) => `${((samples[i].at - firstAt) * 300 / elapsed).toFixed(1)},${(44 - ((value - min) / span) * 36).toFixed(1)}`).join(' ');
      const thresholdY = (44 - ((threshold - min) / span) * 36).toFixed(1);
      const firstTime = new Date(samples[0].at).toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit'}), lastTime = new Date(samples[samples.length - 1].at).toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit'});
      return `<div class="trend-row"><div class="trend-row-heading"><span>${label}</span><b>${values[values.length - 1].toFixed(precision)}${unit}</b></div><svg viewBox="0 0 300 52" role="img" aria-label="แนวโน้ม${label} ${samples.length} จุด จาก ${firstTime} ถึง ${lastTime} · เส้นประคือเกณฑ์แจ้งเตือน ${threshold}${unit}"><line x1="0" y1="46" x2="300" y2="46"/><line class="trend-threshold" x1="0" y1="${thresholdY}" x2="300" y2="${thresholdY}"/><polyline points="${points}" stroke="${color}"/></svg><small>${firstTime}<span>${lastTime}</span></small></div>`;
    };
    root.innerHTML = row('temperature','อุณหภูมิ',' °C','#E67624',2) + row('humidity','ความชื้น',' %','#078AAD');
  }
  function renderSensorDetails(s) {
    const temp = Number.isFinite(s.temperature) ? `${formatTemperature(s.temperature)} °C` : 'ยังไม่มีข้อมูล';
    const humidity = Number.isFinite(s.humidity) ? `${s.humidity.toFixed(1)} % RH` : 'ยังไม่มีข้อมูล';
    $('sensorDetailTemp').textContent = temp;
    $('sensorDetailHumidity').textContent = humidity;
    $('sensorTempThresholdSummary').textContent = `${sensorAlertThresholds.temperature} °C`;
    $('sensorHumidityThresholdSummary').textContent = `${sensorAlertThresholds.humidity} % RH`;
    const status = $('sensorFreshness');
    if (!Number.isFinite(s.temperature) && !Number.isFinite(s.humidity)) {
      status.textContent = 'ไม่มีข้อมูล'; status.dataset.state = 'unknown'; status.className = 'status-badge neutral';
      $('sensorDetailUpdated').textContent = 'ยังไม่มี timestamp จากข้อมูลจริง';
      return;
    }
    if (!sensorUpdatedAt) {
      status.textContent = 'ไม่ทราบความสดใหม่'; status.dataset.state = 'unknown'; status.className = 'status-badge neutral';
      $('sensorDetailUpdated').textContent = 'ยังไม่มีเวลาได้รับข้อมูลที่ยืนยันได้';
      return;
    }
    const age = Math.max(0, Date.now() - sensorUpdatedAt);
    const stale = age > SENSOR_ALERT_MAX_AGE_MS;
    status.textContent = stale ? 'ข้อมูลเก่า · Stale' : 'ข้อมูลล่าสุด';
    status.dataset.state = stale ? 'stale' : 'fresh';
    status.className = stale ? 'status-badge stale' : 'status-badge online';
    $('sensorDetailUpdated').textContent = `ได้รับข้อมูล ${new Date(sensorUpdatedAt).toLocaleString('th-TH')}`;
  }
  function renderTodaySummary() {
    const today = new Date();
    const todayEvents = events.filter(e => { const d = new Date(e.at); return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate(); });
    const relays = todayEvents.filter(e => e.type === 'relay').length;
    const alerts = todayEvents.filter(e => e.status === 'error' || e.status === 'warning' || (e.type === 'mqtt' && e.status === 'pending')).length;
    $('todayRelayChanges').textContent = String(relays); $('todayAlerts').textContent = String(alerts);
    $('todaySummaryNote').textContent = todayEvents.length ? `บันทึกในเบราว์เซอร์นี้ · ${todayEvents.length} เหตุการณ์` : 'ไม่มีเหตุการณ์ที่บันทึกไว้วันนี้';
  }
  function renderHomeInsights(s) {
    renderHomeAlert(s); renderHomeSchedule(s); renderTrend(); renderTodaySummary(); renderSensorDetails(s);
  }
  function render(s) {
    const conn = $('connection'); conn.dataset.state = s.connection; conn.querySelector('span').textContent = `MQTT · ${labels[s.connection] || s.connection}`;
    const connectionCopy = { offline: ['พร้อมเชื่อมต่อ', 'รอ MQTT password สำหรับการเชื่อมต่อครั้งแรก', 'พร้อม'], connecting: ['กำลังเชื่อมต่อ MQTT', 'กำลังตรวจสอบ broker และสมัครรับข้อมูลจากฟาร์ม', 'กำลังเชื่อมต่อ'], online: ['เชื่อมต่อ MQTT แล้ว', 'กำลังรอ heartbeat และสถานะจริงจาก ESP8266', 'ออนไลน์'], reconnecting: ['กำลังเชื่อมต่อใหม่', s.connectionReason || 'ระบบจะลองเชื่อมต่อใหม่อัตโนมัติ', 'กำลังลองใหม่'], error: ['เชื่อมต่อไม่สำเร็จ', s.connectionReason || 'ตรวจสอบ password และการเข้าถึง broker', 'ต้องตรวจสอบ'] }[s.connection] || ['สถานะ MQTT', s.connectionReason || 'ยังไม่มีข้อมูล', 'ตรวจสอบ'];
    const heroConnection = $('heroConnection'); if (heroConnection) { heroConnection.dataset.state = s.connection; heroConnection.querySelector('b').textContent = `MQTT · ${labels[s.connection] || s.connection}`; }
    if ($('profileMqtt')) $('profileMqtt').textContent = labels[s.connection] || s.connection;
    if ($('profileConnectionReason')) $('profileConnectionReason').textContent = s.connectionReason || 'ยังไม่มีรายละเอียด';
    if ($('mqttAutoStatus')) $('mqttAutoStatus').textContent = connectionCopy[0];
    if ($('mqttAutoDetail')) $('mqttAutoDetail').textContent = connectionCopy[1];
    if ($('connectionHeroState')) { $('connectionHeroState').textContent = connectionCopy[2]; $('connectionHeroState').dataset.state = s.connection; }
    const espStatus = s.espOnline === true ? 'ออนไลน์' : s.espOnline === false ? 'ออฟไลน์' : 'ยังไม่มีข้อมูล';
    $('mqttReason').textContent = s.connectionReason;
    $('waterMode').textContent = txt(s.mode); $('waterModeLabel').textContent = txt(s.mode); $('homeModeStatus').textContent = s.mode ? `โหมด ${s.mode}` : 'รอโหมดจาก ESP'; $('modeFeedback').textContent = modePending ? `กำลังรอ ESP ยืนยัน ${modePending}…` : '';
    const waterDot = document.querySelector('[data-status-for="waterDevice"]'); if (waterDot) waterDot.dataset.state = s.espOnline === true ? 'online' : s.espOnline === false ? 'offline' : 'unknown';
    document.querySelectorAll('[data-mode]').forEach(b => { b.disabled = !mayOperate() || s.connection !== 'online' || s.espOnline !== true || Boolean(modePending); b.classList.toggle('primary', s.mode === b.dataset.mode); });
    $('waterDevice').textContent = espStatus; $('systemEsp').textContent = espStatus;
    const temp = Number.isFinite(s.temperature) ? `${formatTemperature(s.temperature)} °C` : 'ยังไม่มีข้อมูล', humid = detail(s.humidity, ' %'); $('temperature').textContent = temp; $('humidity').textContent = humid; renderHomeEquipment(s);
    const heartbeatLabel = s.heartbeatAt ? new Date(s.heartbeatAt).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'รอข้อมูล';
    if ($('heroHeartbeat')) $('heroHeartbeat').textContent = `ESP · ${espStatus}${s.heartbeatAt ? ` · ${Math.max(0,Math.floor((Date.now()-s.heartbeatAt)/1000))} วินาที` : ''}`;
    if ($('heroUpdated')) $('heroUpdated').textContent = heartbeatLabel === 'รอข้อมูล' ? 'ยังไม่มีข้อมูล' : `อัปเดต ${heartbeatLabel}`;
    if ($('profileHeartbeat')) $('profileHeartbeat').textContent = s.heartbeatAt ? `Heartbeat ${heartbeatLabel}` : 'ยังไม่มี heartbeat ล่าสุด';
    $('headerUpdated').textContent = heartbeatLabel; $('deviceControllerUpdated').textContent = heartbeatLabel;
    $('waterRelays').innerHTML = SmartFarmConfig.relays.map(r => relayMarkup(r,s)).join(''); bindRelayButtons();
    if (selectedFarmRelay) [...document.querySelectorAll('#waterRelays [data-relay]')].find(item => item.dataset.relay === selectedFarmRelay)?.classList.add('farm-relay-target');

    const d = s.device || {}, firmware = txt(d.firmware), uptime = Number.isFinite(d.uptimeSec) ? `${Math.floor(d.uptimeSec/3600)} ชม. ${Math.floor((d.uptimeSec%3600)/60)} นาที` : null;
    $('firmwareVersion').textContent = firmware; $('footerFirmware').textContent = firmware; $('deviceFirmware').textContent = firmware; $('connectionFirmware').textContent = firmware; $('deviceId').textContent = txt(d.device_id);
    if ($('profileFirmware')) $('profileFirmware').textContent = firmware;
    renderDashboardHealth(s);
    $('deviceUptime').textContent = txt(uptime); $('deviceRssi').textContent = detail(Number.isFinite(d.rssi)?d.rssi:null,' dBm'); $('deviceHeap').textContent = detail(Number.isFinite(d.heap)?d.heap:null,' bytes'); $('deviceReset').textContent = txt(d.resetReason);
    $('connectionRssi').textContent = detail(Number.isFinite(d.rssi)?d.rssi:null,' dBm'); $('deviceTemp').textContent = temp; $('deviceHumidity').textContent = humid; $('sensorUpdated').textContent = sensorUpdatedAt ? new Date(sensorUpdatedAt).toLocaleString('th-TH') : 'ยังไม่มีข้อมูล';

    $('connectedSince').textContent = connectedSince ? new Date(connectedSince).toLocaleString('th-TH') : 'ยังไม่มีข้อมูล'; $('reconnectCount').textContent = String(reconnectCount); $('connectionHeartbeat').textContent = s.heartbeatAt ? new Date(s.heartbeatAt).toLocaleString('th-TH') : 'ยังไม่มีข้อมูล'; $('heartbeatAge').textContent = s.heartbeatAt ? `${Math.max(0,Math.floor((Date.now()-s.heartbeatAt)/1000))} วินาที` : 'ยังไม่มีข้อมูล';
    $('systemEmergency').textContent = s.emergency ? (s.emergency.active ? 'ทำงานอยู่' : 'ปกติ') : 'ยังไม่มีข้อมูล'; $('systemEmergencySource').textContent = s.emergency?.source ? `แหล่งที่มา: ${s.emergency.source}` : 'รอสถานะจาก ESP8266'; $('systemFirmwareError').textContent = s.systemError?.code || 'ยังไม่มีข้อมูล'; $('systemFirmwareErrorDetail').textContent = s.systemError?.message || 'ยังไม่มีข้อมูล';
    $('lastError').textContent = s.errors?.length ? `${s.errors[0].kind}: ${s.errors[0].message}` : 'ยังไม่มีข้อมูล';
    if ($('scheduleRelay') && !scheduleDraftActive) renderScheduleEditor(s);
    renderHomeInsights(s);
  }
  bindSensorAlertSettings();
  document.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', async () => { if (!requireRole(mayOperate, 'Viewer ไม่มีสิทธิ์เปลี่ยนโหมด')) return; modePending = button.dataset.mode; render(FarmState.get()); try { const ok = await FarmMqtt.commandMode(modePending); if (ok) { addEvent('relay','ESP ยืนยันโหมด',button.dataset.mode,'ok'); toast(`ESP ยืนยันโหมด ${button.dataset.mode}`); } else toast('ไม่สามารถยืนยันโหมดจาก ESP ได้'); } catch(error) { FarmState.addError('mode-command',error.message); toast(error.message); } finally { modePending = null; render(FarmState.get()); } }));
  document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => { activeFilter = button.dataset.filter; document.querySelectorAll('[data-filter]').forEach(b=>b.classList.toggle('active',b===button)); renderEvents(); }));
  renderEvents();
  $('eventList').addEventListener('click', event => {
    const button = event.target.closest('[data-event-toggle]'); if (!button) return;
    const item = events.find(entry => entry.id === button.dataset.eventToggle); if (!item) return;
    expandedEventId = expandedEventId === item.id ? null : item.id;
    if (!item.readAt) { item.readAt = Date.now(); persistEvents(); }
    renderEvents();
  });
  FarmState.subscribe((snapshot,event) => {
    const previous = lastConnection;
    if (event === 'initial') lastConnection = snapshot.connection;
    else if (event.startsWith('connection:')) {
      const status = snapshot.connection;
      if (status === 'online' && previous !== 'online') { connectedSince = Date.now(); addEvent('mqtt','MQTT Connected','เชื่อมต่อ broker แล้ว','ok'); }
      if (status === 'reconnecting' && previous !== 'reconnecting') { reconnectCount++; addEvent('mqtt','MQTT Reconnecting',snapshot.connectionReason,'pending'); }
      if ((status === 'offline' || status === 'error') && previous !== status) addEvent('mqtt',status==='error'?'MQTT Error':'MQTT Disconnected',snapshot.connectionReason,status==='error'?'error':'info');
      lastConnection = status;
    } else if (event === 'device:update' && snapshot.heartbeatAt > lastHeartbeatSeen) { lastHeartbeatSeen=snapshot.heartbeatAt; addEvent('esp','ESP Heartbeat',`${snapshot.device?.firmware||'Firmware ไม่รายงาน'}${Number.isFinite(snapshot.device?.rssi)?` · RSSI ${snapshot.device.rssi} dBm`:''}`,'ok',snapshot.heartbeatAt); }
    else if (event === 'esp:offline') addEvent('esp','ESP Offline',snapshot.connectionReason,'error');
    else if (event === 'sensor:update') { sensorUpdatedAt=Date.now(); recordSensorHistory(snapshot); recordSensorAlertTransitions(snapshot); if(Number.isFinite(snapshot.temperature))addEvent('temperature','DHT11 Temperature',`${formatTemperature(snapshot.temperature)} °C`,'ok'); if(snapshot.humidity!==null)addEvent('humidity','DHT11 Humidity',`${snapshot.humidity} %`,'ok'); }
    else if (event === 'emergency:update') addEvent('error', snapshot.emergency?.active ? 'Emergency Stop Active' : 'Emergency Stop Reset', snapshot.emergency?.source || 'ESP8266', snapshot.emergency?.active ? 'error' : 'ok');
    else if (event.startsWith('relay:')) { const id=event.slice(6),relay=SmartFarmConfig.relays.find(r=>r.id===id); addEvent('relay','Relay Status',`${relay?.label||id}: ${snapshot.relays[id]?'ON':'OFF'}`,'ok'); }
    else if (event === 'error') { const err=snapshot.errors[0]; if(err)addEvent('error',`Error · ${err.kind}`,err.message,'error',err.at); }
    render(snapshot);
  });
  window.setInterval(() => renderHomeInsights(FarmState.get()), 60000);
  $('connectBtn').addEventListener('click', () => { if(!requireRole(mayManageMqttConnection,'ไม่มีสิทธิ์จัดการการเชื่อมต่อ MQTT'))return; const ok=FarmMqtt.connect($('mqttPass').value,$('rememberMqtt').checked); $('mqttFeedback').textContent=ok?'กำลังเริ่มเชื่อมต่อ EMQX…':'กรอก MQTT password ให้ถูกต้อง'; if(ok)$('mqttPass').value=''; });
  $('disconnectBtn').addEventListener('click', () => { if(requireRole(mayManageMqttConnection,'ไม่มีสิทธิ์จัดการการเชื่อมต่อ MQTT'))FarmMqtt.disconnect(); });
  $('clearCredentials').addEventListener('click', () => { try { FarmMqtt.disconnect(); for(const store of [localStorage,sessionStorage]) for(const key of ['sf.mqtt.url','sf.mqtt.user','sf.mqtt.pass'])store.removeItem(key); $('brokerHost').textContent=SmartFarmConfig.mqtt.url; $('mqttUser').textContent=SmartFarmConfig.mqtt.defaultUsername; $('mqttPass').value=''; $('rememberMqtt').checked=false; $('mqttFeedback').textContent='ตัดการเชื่อมต่อและล้าง MQTT credential ที่บันทึกในเบราว์เซอร์แล้ว'; toast('ตัดการเชื่อมต่อและล้าง credential แล้ว'); } catch(error) { $('mqttFeedback').textContent=`ล้างข้อมูลไม่สำเร็จ: ${error.message}`; } });
  const credentials=FarmMqtt.credentials(); $('brokerHost').textContent=credentials.url; $('mqttUser').textContent=credentials.user; $('rememberMqtt').checked=credentials.remember;
  if (credentials.pass && credentials.url) {
    $('mqttFeedback').textContent='พบ credential ที่บันทึกไว้ · กำลังเชื่อมต่ออัตโนมัติ…';
    window.setTimeout(() => FarmMqtt.autoConnect(), 180);
  } else if (credentials.pass) {
    $('mqttFeedback').textContent='กรอก MQTT password แล้วกดบันทึกและเชื่อมต่อ';
  } else {
    $('mqttFeedback').textContent='กรอก MQTT password เพื่อเริ่มเชื่อมต่อ';
  }

  function loadFinance() { try { const x=JSON.parse(localStorage.getItem('sf.finance')||'[]'); return Array.isArray(x)?x:[]; } catch(e) { FarmState.addError('finance-storage',e.message); return []; } }
  function paintFinance() {
    if (!mayViewFinance()) return;
    const rows=loadFinance().sort((a,b)=>b.date.localeCompare(a.date)), income=rows.filter(x=>x.type==='income').reduce((a,x)=>a+x.amount,0), expense=rows.filter(x=>x.type==='expense').reduce((a,x)=>a+x.amount,0), receivables=rows.filter(x=>x.type==='income').reduce((a,x)=>a+Math.max(0,x.amount-(x.paid||0)),0);
    $('incomeTotal').textContent=money(income); $('expenseTotal').textContent=money(expense); $('netTotal').textContent=money(income-expense); $('receivablesTotal').textContent=money(receivables);
    const now=new Date(), monthKey=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`, monthRows=rows.filter(x=>String(x.date||'').startsWith(monthKey));
    const monthIncome=monthRows.filter(x=>x.type==='income').reduce((a,x)=>a+x.amount,0), monthExpense=monthRows.filter(x=>x.type==='expense').reduce((a,x)=>a+x.amount,0);
    $('monthIncome').textContent=money(monthIncome); $('monthExpense').textContent=money(monthExpense); $('monthNet').textContent=money(monthIncome-monthExpense);
    $('financeList').innerHTML=rows.length?rows.slice(0,100).map(x=>`<article class="finance-item"><div><b>${esc(x.description)}</b><small>${esc(x.date)} · ${x.type==='income'?'รายรับ':'รายจ่าย'}${x.product?' · '+esc(x.product):''}${x.buyer?' · '+esc(x.buyer):''}${x.type==='income'?` · รับแล้ว ${money(x.paid||0)} · ค้างรับ ${money(Math.max(0,x.amount-(x.paid||0)))}`:''}</small></div><strong class="${esc(x.type)}">${x.type==='income'?'+':'−'}${money(x.amount)}</strong></article>`).join(''):'<div class="empty-state">ยังไม่มีข้อมูลในสมุดบันทึกนี้</div>';
  }
  const localDate = (date=new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  const safeCsvCell = value => { const text=String(value??''); const guarded=/^[\s\u0000-\u001f]*[=+\-@]/.test(text)?`'${text}`:text; return `"${guarded.replaceAll('"','""')}"`; };
  $('financeForm').elements.date.value=localDate();
  $('financeForm').addEventListener('submit',e=>{e.preventDefault();if(!requireRole(mayViewFinance,'บัญชีนี้ไม่มีสิทธิ์จัดการข้อมูลการเงิน'))return;const f=new FormData(e.currentTarget),amount=Number(f.get('amount'));if(!(amount>0&&Number.isFinite(amount))){toast('กรุณาระบุจำนวนเงินที่ถูกต้อง');return;}const rows=loadFinance(),type=f.get('type'),paid=type==='income'?Number(f.get('paid')||0):0;if(!Number.isFinite(paid)||paid<0||paid>amount){toast('ยอดรับเงินต้องอยู่ระหว่าง 0 ถึงมูลค่ารายการ');return;}rows.push({id:crypto.randomUUID(),type,description:String(f.get('description')).trim(),amount,paid,date:f.get('date')||localDate(),product:String(f.get('product')||'').trim(),quantity:Number(f.get('quantity'))||null,unit:String(f.get('unit')||'').trim(),buyer:String(f.get('buyer')||'').trim(),balanceDue:type==='income'?amount-paid:0});localStorage.setItem('sf.finance',JSON.stringify(rows));paintFinance();e.currentTarget.reset();e.currentTarget.elements.date.value=localDate();toast('บันทึกรายการแล้ว');});
  function exportFinanceCsv() { const rows=loadFinance(); if(!rows.length){toast('ยังไม่มีรายการให้ส่งออก');return;} const csv=['วันที่,ประเภท,รายละเอียด,จำนวนเงิน,รับเงินแล้ว,ยอดค้างรับ,ผลผลิต,ปริมาณ,หน่วย,ผู้รับซื้อ',...rows.map(x=>[x.date,x.type==='income'?'รายรับ':'รายจ่าย',x.description,x.amount,x.paid||0,Math.max(0,x.amount-(x.paid||0)),x.product||'',x.quantity||'',x.unit||'',x.buyer||''].map(safeCsvCell).join(','))].join('\r\n'); const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'})); a.download='lungna-finance.csv'; a.click(); URL.revokeObjectURL(a.href); }
  document.querySelectorAll('#exportFinance,[data-export-finance]').forEach(button=>button.addEventListener('click',()=>{if(requireRole(mayViewFinance,'บัญชีนี้ไม่มีสิทธิ์ส่งออกข้อมูลการเงิน'))exportFinanceCsv();}));
  $('clearLocal').addEventListener('click',()=>{if(!requireRole(mayViewFinance,'บัญชีนี้ไม่มีสิทธิ์ล้างข้อมูลการเงิน'))return;if(confirm('ลบข้อมูลการเงินทั้งหมดที่เก็บในเบราว์เซอร์นี้หรือไม่?')){localStorage.removeItem('sf.finance');paintFinance();toast('ล้างข้อมูลการเงินแล้ว');}}); paintFinance();

  const weatherCodes={0:'ท้องฟ้าแจ่มใส',1:'ส่วนใหญ่แจ่มใส',2:'มีเมฆบางส่วน',3:'มีเมฆมาก',45:'หมอก',48:'หมอก',51:'ฝนปรอยเล็กน้อย',53:'ฝนปรอย',55:'ฝนปรอยหนัก',61:'ฝนเล็กน้อย',63:'ฝนปานกลาง',65:'ฝนหนัก',80:'ฝนซู่',81:'ฝนซู่ปานกลาง',82:'ฝนซู่หนัก',95:'พายุฝนฟ้าคะนอง',96:'ฝนฟ้าคะนองและลูกเห็บ',99:'พายุฝนฟ้าคะนองรุนแรง'};
  const weatherIcons={0:'☀',1:'☀',2:'⛅',3:'☁',45:'≋',48:'≋',51:'🌧️',53:'🌧️',55:'🌧️',61:'🌧️',63:'🌧️',65:'🌧️',80:'🌧️',81:'🌧️',82:'🌧️',95:'⛈️',96:'⛈️',99:'⛈️'};
  const weatherMetrics={
    cloud_cover:{label:'ปริมาณเมฆ',unit:'%',field:'cloud_cover'},
    precipitation_probability:{label:'โอกาสฝน',unit:'%',field:'precipitation_probability'},
    wind_speed_10m:{label:'ความเร็วลม',unit:' km/h',field:'wind_speed_10m'}
  };
  let hourlyWeatherRows=[];
  let selectedWeatherMetric='precipitation_probability';
  function paintHourlyWeather(){
    const host=$('hourlyForecast'),metric=weatherMetrics[selectedWeatherMetric];
    if(!hourlyWeatherRows.length){host.innerHTML='<p class="weather-hourly-empty">ข้อมูลรายชั่วโมงยังไม่พร้อมใช้งาน</p>';return;}
    host.innerHTML=hourlyWeatherRows.map((hour,index)=>{
      const code=Number(hour.weather_code),kind=code>=95?'storm':([51,53,55,61,63,65,80,81,82].includes(code)?'rain':([0,1].includes(code)?'clear':'cloud'));
      const raw=hour[metric.field],value=Number.isFinite(raw)?`${Math.round(raw)}${metric.unit}`:'—';
      const time=String(hour.time||'').slice(11,13),temperature=Number.isFinite(hour.temperature_2m)?`${Math.round(hour.temperature_2m)}°`:'—';
      return `<div class="weather-hour-item" data-weather-kind="${kind}"><span class="weather-hour-time">${index===0?'ตอนนี้':time}</span><span class="weather-hour-icon" aria-hidden="true">${weatherIcons[code]||'☁'}</span><b class="weather-hour-value">${value}</b><strong class="weather-hour-temp">${temperature}</strong></div>`;
    }).join('');
  }
  document.querySelectorAll('[data-weather-metric]').forEach(button=>button.addEventListener('click',()=>{
    selectedWeatherMetric=button.dataset.weatherMetric;
    document.querySelectorAll('[data-weather-metric]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
    paintHourlyWeather();
  }));
  function updateRainNotice(rows){
    const alert=$('weatherAlert'),title=$('weatherAlertTitle'),text=$('weatherAlertText'),next=rows.slice(0,6);
    const chances=next.map(row=>row.precipitation_probability).filter(Number.isFinite),rain=next.map(row=>row.precipitation).filter(Number.isFinite),total=rain.reduce((sum,value)=>sum+value,0);
    if(!chances.length){alert.dataset.level='unknown';title.textContent='ยังไม่มีข้อมูลโอกาสฝน';text.textContent='ไม่สามารถประเมินแนวโน้มฝนรายชั่วโมงได้ในขณะนี้';return;}
    const peak=Math.max(...chances);
    $('weatherRain').textContent=`${peak}%`;
    const rainSummary=total>0?` · คาดฝนสะสมประมาณ ${total.toFixed(1)} มม.`:'';
    if(peak>=70||total>=10){alert.dataset.level='warning';title.textContent='เฝ้าระวังฝนในพื้นที่';text.textContent=`โอกาสฝนสูงสุด ${peak}% ใน 6 ชั่วโมงข้างหน้า${rainSummary}`;}
    else if(peak>=40||total>=1){alert.dataset.level='watch';title.textContent='มีแนวโน้มฝนในพื้นที่';text.textContent=`โอกาสฝนสูงสุด ${peak}% ใน 6 ชั่วโมงข้างหน้า${rainSummary}`;}
    else {alert.dataset.level='clear';title.textContent='ยังไม่พบสัญญาณฝนสูง';text.textContent='พยากรณ์ 6 ชั่วโมงข้างหน้าไม่พบโอกาสฝนสูงในพื้นที่อ้างอิง';}
  }
  async function loadWeather() {
    const btn=$('weatherRefresh');btn.disabled=true;$('weatherError').textContent='';
    try {
      const {latitude,longitude,timezone}=SmartFarmConfig.weather;
      const url=`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,precipitation,cloud_cover,wind_speed_10m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=${encodeURIComponent(timezone)}&forecast_days=3`;
      const res=await fetch(url,{signal:AbortSignal.timeout(12000)});if(!res.ok)throw Error(`Weather API HTTP ${res.status}`);const d=await res.json();if(typeof d.current?.temperature_2m!=='number')throw Error('ข้อมูลพยากรณ์ไม่สมบูรณ์');
      const currentCode=Number(d.current.weather_code),currentLabel=weatherCodes[currentCode]||'สภาพอากาศ';
      $('forecastTemp').textContent=`${Math.round(d.current.temperature_2m)}°C`; $('forecastSummary').textContent=currentLabel; $('weatherCurrentIcon').textContent=weatherIcons[currentCode]||'☼'; $('weatherHumidity').textContent=Number.isFinite(d.current.relative_humidity_2m)?`${d.current.relative_humidity_2m}%`:'ไม่มีข้อมูล'; $('weatherWind').textContent=Number.isFinite(d.current.wind_speed_10m)?`${Math.round(d.current.wind_speed_10m)} km/h`:'ไม่มีข้อมูล';
      $('forecastUpdated').textContent=`Open-Meteo · ${new Date(d.current.time).toLocaleString('th-TH')}`;
      const times=d.hourly?.time||[],currentHour=String(d.current.time||'').slice(0,13);let start=times.findIndex(time=>String(time).slice(0,13)>=currentHour);if(start<0)start=0;
      hourlyWeatherRows=times.slice(start,start+24).map((time,index)=>({time,temperature_2m:d.hourly.temperature_2m?.[start+index],precipitation_probability:d.hourly.precipitation_probability?.[start+index],precipitation:d.hourly.precipitation?.[start+index],cloud_cover:d.hourly.cloud_cover?.[start+index],wind_speed_10m:d.hourly.wind_speed_10m?.[start+index],weather_code:d.hourly.weather_code?.[start+index]}));
      paintHourlyWeather();updateRainNotice(hourlyWeatherRows);
      const days=d.daily?.time||[];$('forecastDays').innerHTML=days.length?days.map((date,i)=>`<div class="forecast-day"><span class="forecast-date">${new Date(date+'T12:00:00').toLocaleDateString('th-TH',{weekday:'short',day:'numeric',month:'short'})}</span><span class="forecast-icon" aria-hidden="true">${weatherIcons[d.daily.weather_code[i]]||'☼'}</span><b>${Math.round(d.daily.temperature_2m_max[i])}° / ${Math.round(d.daily.temperature_2m_min[i])}°</b><span>${weatherCodes[d.daily.weather_code[i]]||'สภาพอากาศ'}</span><small>โอกาสฝน ${d.daily.precipitation_probability_max[i]??'—'}%</small></div>`).join(''):'<span class="muted">ไม่มีพยากรณ์รายวัน</span>';
    } catch(e) { $('weatherError').textContent=`โหลดพยากรณ์ไม่สำเร็จ: ${e.message}`; $('forecastSummary').textContent='Weather API ไม่พร้อมใช้งาน'; $('weatherAlert').dataset.level='unknown';$('weatherAlertTitle').textContent='ไม่สามารถโหลดพยากรณ์ได้';$('weatherAlertText').textContent='โปรดลองโหลดข้อมูลอีกครั้งเมื่อเชื่อมต่ออินเทอร์เน็ต';$('hourlyForecast').innerHTML='<p class="weather-hourly-empty">ข้อมูลรายชั่วโมงยังไม่พร้อมใช้งาน</p>';FarmState.addError('weather',e.message); }
    finally { btn.disabled=false; }
  }
  $('weatherRefresh').addEventListener('click',loadWeather); loadWeather();
  $('systemCheck').addEventListener('click',async()=>{if(!requireRole(mayManageSettings,'เฉพาะ Owner เท่านั้นที่ตรวจสอบการตั้งค่าได้'))return;const result=$('systemCheckResult');result.textContent='กำลังตรวจไฟล์และความพร้อมของระบบ…';try{const paths=['./index.html','./css/app.css','./css/reference-layout.css','./css/operations-dashboard.css','./assets/illustrations/farm-landscape.webp','./manifest.json','./sw.js','./js/config.js','./js/state.js','./js/mqtt.js','./js/command-flow.js','./js/sensor-alerts.js','./js/ai-config.js','./js/ai-assistant.js','./js/app.js'];const checks=await Promise.all(paths.map(async p=>{const r=await fetch(p,{cache:'no-store'});return r.ok;}));const manifest=await fetch('./manifest.json',{cache:'no-store'});await manifest.json();result.textContent=checks.every(Boolean)?'ตรวจไฟล์ Dashboard, ภาพประกอบ และ manifest ผ่าน · MQTT/ESP ยังต้องตรวจจากการเชื่อมต่อจริง':'พบไฟล์ที่โหลดไม่สำเร็จ';}catch(e){result.textContent=`ตรวจระบบไม่สำเร็จ: ${e.message}`;}});
  $('reloadDashboard').addEventListener('click',async()=>{if(navigator.serviceWorker?.controller){const regs=await navigator.serviceWorker.getRegistrations();await Promise.all(regs.map(r=>r.update()));}location.reload();});
  if('serviceWorker' in navigator) window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(e=>FarmState.addError('service-worker',e.message)));
  window.addEventListener('farm:esp-timeout',()=>toast('ไม่ได้รับ heartbeat จาก ESP · แสดงออฟไลน์')); window.addEventListener('farm:presence-offline',()=>toast('ESP รายงานออฟไลน์'));
})();
