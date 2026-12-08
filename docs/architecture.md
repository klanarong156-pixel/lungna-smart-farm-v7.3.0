# Architecture

```text
Browser Dashboard (GitHub Pages / PWA)
  ├── single FarmState (live source of truth in browser)
  ├── single FarmMqtt manager (WSS TLS, MQTT.js)
  │     ├── subscribes to firmware status topics
  │     └── sends non-retained command topics → EMQX Cloud Serverless (WSS 8084)
  ├── Firebase Email/Password + RTDB membership check → invite-only UI gate
  ├── Finance ledger → browser localStorage (independent of MQTT; owner UI only)
  └── Weather forecast → Open-Meteo HTTPS (separate from DHT11)
                     ⇵ MQTT/TLS 8883
              ESP8266 NodeMCU (controller)
              ├── 4-channel relay / pump / local AUTO + schedule
              ├── DHT11 D4, RTC DS3231 SDA D2 / SCL D1
              ├── relays D5/D6/D7/D0 · AP setup D3
              ├── emergency + OTA safety state
              └── firmware V7.3.0-MQTT-V2-PINMAP · MQTT smartfarm/v2
```

## Source of truth / state boundaries

- Relay, mode, DHT sensor and ESP liveness come from ESP/MQTT; cloud storage is never a relay controller.
- Broker ONLINE is not the same as ESP ONLINE. ESP liveness requires a fresh heartbeat (10-second cadence; 30-second watchdog); retained snapshots never establish liveness.
- All relay values initialize to `null`; only strict `ON`/`OFF` payloads update them.
- Finance works while MQTT is disconnected. Current Finance implementation is browser-local and does not sync between devices.
- Weather API reports forecast values in its own UI; it never fills sensor values.
- Firmware owns AUTO, relay switching, scheduling, emergency handling and OTA safety.
- EMQX deployment endpoint and MQTT credentials are deployment-specific. Dashboard uses WSS port 8084 at `/mqtt`; ESP8266 uses TLS port 8883 with the CA downloaded from that deployment's Overview page.

## Data model for later backend integration

```json
{
  "farm": {"id":"string","name":"string","timezone":"Asia/Bangkok"},
  "plots": [{"id":"string","farmId":"string","name":"string","area":{"value":"number","unit":"string"},"createdAt":"ISO-8601"}],
  "crops": [{"id":"string","plotId":"string","name":"string","variety":"string","plantedAt":"YYYY-MM-DD","expectedHarvestAt":"YYYY-MM-DD|null"}],
  "harvests": [{"id":"string","cropId":"string","harvestedAt":"ISO-8601","quantity":{"value":"number","unit":"string"},"unitPrice":"number|null","buyerId":"string|null"}],
  "financeEntries": [{"id":"string","type":"income|expense","category":"string","description":"string","amount":"number","currency":"THB","occurredAt":"ISO-8601","harvestId":"string|null","counterpartyId":"string|null","paidAmount":"number","balanceDue":"number"}],
  "buyers": [{"id":"string","name":"string","contact":"string|null"}],
  "weatherObservations": [{"source":"provider|sensor","observedAt":"ISO-8601","values":"object"}],
  "users": [{"id":"string","role":"owner|operator|viewer"}],
  "settings": {"farmId":"string","preferences":"object"}
}
```

## Hosting caveat

Dashboard is a static app deployed from `dashboard/` using GitHub Actions. Firebase Email/Password sign-in and an active RTDB `/members/{uid}` record gate loading the dashboard JavaScript; allowed roles are `owner`, `operator`, and `viewer`. RTDB rules allow each authenticated user to read only their own membership record and prohibit client writes. No users or member records are provisioned by this source change.

This is not complete privacy or backend authorization. GitHub Pages still serves static source/assets publicly, browser-side finance remains in localStorage, and UI role checks do not constrain MQTT messages at EMQX. Use EMQX ACLs with narrowly scoped topic permissions and separate credentials for Dashboard and firmware; enforce roles at a trusted backend/broker integration before treating roles as a security boundary. Firmware credentials are provisioned on device and are not checked into this repository. The active broker host and CA must be copied from the target EMQX deployment before building firmware; the repository intentionally does not guess a deployment-specific CA.
