window.SmartFarmConfig = Object.freeze({
  mqtt: {
    url: 'wss://w1ee1d8d.ala.asia-southeast1.emqxsl.com:8084/mqtt',
    transport: 'wss',
    port: 8084,
    path: '/mqtt',
    defaultUsername: 'smartfarm-dashboard',
    // Three missed 10-second firmware beats provide tolerance for Wi-Fi jitter.
    heartbeatTimeoutMs: 30000,
    commandTimeoutMs: 9000,
    scheduleCommandTimeoutMs: 15000,
    topics: {
      online: 'smartfarm/v2/status/online',
      device: 'smartfarm/v2/status/device',
      dht11: 'smartfarm/v2/sensor/dht11',
      relayStatus: id => `smartfarm/v2/relay/${id}/status`,
      relaySet: id => `smartfarm/v2/relay/${id}/set`,
      modeStatus: 'smartfarm/v2/mode/status',
      modeSet: 'smartfarm/v2/mode/set',
      emergencyStatus: 'smartfarm/v2/emergency/status',
      systemError: 'smartfarm/v2/system/error',
      scheduleStatus: id => `smartfarm/v2/schedule/${id}/status`,
      scheduleSet: id => `smartfarm/v2/schedule/${id}/set`
    },
    subscriptions: [
      'smartfarm/v2/status/online',
      'smartfarm/v2/status/device',
      'smartfarm/v2/sensor/dht11',
      'smartfarm/v2/relay/+/status',
      'smartfarm/v2/mode/status',
      'smartfarm/v2/emergency/status',
      'smartfarm/v2/system/error',
      'smartfarm/v2/schedule/+/status'
    ]
  },
  scheduleSlotCount: 4,
  relays: [
    { id: 'pump', label: 'ปั๊มน้ำ', pin: 'D5 / GPIO14', icon: '◉' },
    { id: 'zone1', label: 'โซน 1', pin: 'D6 / GPIO12', icon: '🌿' },
    { id: 'lighthome', label: 'ไฟบ้าน', pin: 'D7 / GPIO13', icon: '⌂' },
    { id: 'lightsala', label: 'ไฟศาลา', pin: 'D0 / GPIO16', icon: '✦' }
  ],
  // Coarse regional forecast reference only; never use the farm's exact position.
  weather: { latitude: 7.5, longitude: 100.0, timezone: 'Asia/Bangkok' }
});
