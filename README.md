# สวนลุงนะ SMART FARM

Production baseline สำหรับ dashboard และ ESP8266 Smart Farm โดยแยก live control, records, weather และเครื่องมือระบบอย่างชัดเจน. **ESP8266 คือ controller ของ pump/relay/AUTO/MANUAL/schedule/safety**; dashboard อ่าน status และส่ง command ผ่าน MQTT เท่านั้น. Cloud/Firebase ไม่ได้ควบคุม Relay. โครงสร้างโฟลเดอร์และกติกาการวางไฟล์อยู่ใน [`docs/repository-structure.md`](docs/repository-structure.md).

## Architecture

Dashboard GitHub Pages/PWA ↔ Firebase-authenticated WebSocket MQTT Gateway (Cloud Run target) ↔ EMQX Cloud Serverless ↔ ESP8266 NodeMCU ↔ relay/pump/sensor. Gateway implementation and mock tests are in `backend/mqtt-gateway/`; production deployment/configuration is still pending. Finance ledger เป็น local-only และทำงานโดยไม่ต้องมี MQTT. Weather forecast ใช้ Open-Meteo แยกจาก DHT11. ภาพรวม deployment ปัจจุบันอยู่ใน [`docs/architecture.md`](docs/architecture.md); แบบ end-to-end และ target architecture อยู่ใน [`docs/system-architecture.md`](docs/system-architecture.md).

## Dashboard

Dashboard แสดง Firebase Email/Password login ก่อนเปิดแอป และ fail-closed จนกว่าจะตรวจพบ membership ที่ `members/{uid}` ซึ่ง `active: true` และ role เป็น `owner`, `operator` หรือ `viewer`. Role policy ควบคุมการเข้าหน้า การสั่ง relay/mode/schedule การจัดการ MQTT/threshold และข้อมูลการเงิน; แยกการยืนยันตัวตน Firebase ออกจากการอนุญาต MQTT ที่ EMQX. Home แสดงเฉพาะข้อมูลจริงจาก MQTT/ESP และ DHT11 โดยไม่สร้าง telemetry ที่ firmware ไม่มี. ดูวิธีตั้งค่าที่ [`docs/dashboard.md`](docs/dashboard.md), [`docs/firebase-auth-setup.md`](docs/firebase-auth-setup.md) และ [`docs/ai-assistant.md`](docs/ai-assistant.md).

Dashboard เชื่อม WSS ไปยัง MQTT Gateway หลัง Firebase Auth; Gateway ตรวจ ID token และ `/members/{uid}` จาก Realtime Database แล้วเชื่อม EMQX ด้วย credentials ฝั่ง server. Viewer อ่านอย่างเดียว; owner/operator ส่งได้เฉพาะ relay/mode/schedule ตาม validation. ตั้ง URL จริงใน `dashboard/js/config.js` หลัง deploy gateway. Firmware คง TLS `8883`, namespace `smartfarm/v2/` และ protocol marker `mqtt_protocol: 2`; command semantics ไม่เปลี่ยน. Weather page เรียก Open-Meteo แยกจาก DHT11.

## MQTT

EMQX Cloud Serverless: ESP8266 ใช้ MQTT over TLS port `8883` ด้วย device credential; Dashboard ใช้ WebSocket Gateway ที่ตรวจ Firebase Auth (ไม่เชื่อม broker ตรง). Gateway ใช้ upstream TLS `8883` และ credential ฝั่ง server; browser ไม่ได้รับ EMQX credential. Topics: `smartfarm/v2/status/online`, `smartfarm/v2/status/device`, `smartfarm/v2/sensor/dht11`, `smartfarm/v2/relay/{pump|zone1|lighthome|lightsala}/{set|status}`, `smartfarm/v2/mode/{set|status}`, `smartfarm/v2/schedule/{id}/{set|status}`. Exact contract/payload ใน [`docs/mqtt-topics.md`](docs/mqtt-topics.md); วิธีตั้ง endpoint, CA และสิทธิ์อยู่ใน [`docs/firmware.md`](docs/firmware.md). ใช้ broker authorization จำกัด topic scope และแยก credential ระหว่าง gateway กับ ESP. Endpoint/CA จริงยังต้องใส่จาก deployment ของเจ้าของระบบ.

## Hardware and firmware

อ้างอิง source จริง: ESP8266 NodeMCU/ESP-12E, four-channel relay; pump D5, zone1 D6, house light D7, pavilion light D0/GPIO16; relay active LOW. DHT11 D4/GPIO2; DS3231 SDA D2/GPIO4, SCL D1/GPIO5; AP setup D3/GPIO0. ดู [`docs/relay-logic.md`](docs/relay-logic.md). Firmware source V7.3.0-MQTT-V2-PINMAP อยู่ใน [`firmware/esp8266`](firmware/esp8266/README.md), and the matching [`V7.3.0 binary`](releases/firmware/SmartFarm_V7.3.0.bin) has passed the local PlatformIO build and SHA-256 check. The older V7.2.0/V7.2.1 binaries in `releases/firmware/` must not be flashed with the new pin map or MQTT v2 rollout. Check [`build report`](docs/build-report-v7.3.0.md); actual wiring and MQTT credential/ACL checks still require the owner's device and broker account.

## Deploy GitHub Pages

1. Push main branch.
2. In repository Settings → Pages, set source to **GitHub Actions**.
3. Workflow `.github/workflows/pages.yml` uploads contents of `dashboard/` to Pages.
4. Expected URL: https://klanarong156-pixel.github.io/lungna-smart-farm/ (available only after Pages has been enabled and Actions deploy succeeds).

ดูคำสั่ง deploy, การตั้งค่า Firebase Hosting และการแยก public configuration ออกจาก Worker secrets ที่ [`docs/deployment.md`](docs/deployment.md). Manual Pages deployment ใช้ได้เมื่อเลือก branch `main`.

PWA needs HTTPS. The current Dashboard shell cache is `lungna-shell-v36`; Service Worker activation removes only older `lungna-shell-*` caches and preserves unrelated caches on the same origin. AI Worker ต้อง deploy/ตั้งค่าแยกจาก GitHub Pages และฟีเจอร์จะยังไม่ทำงานจนกว่าจะตั้ง URL กับ public Turnstile site key; secret ใช้ Cloudflare Worker secrets เท่านั้น. HTTP OTA is disabled by default; use password-protected ArduinoOTA on the trusted LAN.

## Firebase, weather, data

Firebase Email/Password Authentication และ RTDB membership gate ทำงานก่อนโหลด app modules. Firebase Web config เป็น public client configuration ไม่ใช่ private key. วิธี provision บัญชี/role อยู่ใน [`docs/firebase-auth-setup.md`](docs/firebase-auth-setup.md); RTDB rules แบบ deny-by-default mirror ไว้ใน `database.rules.json`. GitHub Pages ยังคงเผยแพร่ source/static assets; Gateway ตรวจ membership/role ฝั่ง server และจำกัดคำสั่ง; EMQX authorization ต้องจำกัด gateway service identity กับ device identity แบบ deny-by-default. ดูข้อจำกัดและแนวทาง backend ใน `docs/architecture.md`.

## Tests and known limits

Static/regression tests validate JS/JSON, Firebase Auth membership/role policy, MQTT state/relay/mode/schedule acknowledgement, seven routes with four primary navigation items, actionable event details, command state flow, unique control surfaces and Service Worker cache isolation. Run `./scripts/pre-deploy-check.sh` before every deployment; it checks JavaScript syntax/manifest, runs unit/regression tests, and runs the firmware contract test. GitHub Pages and firmware workflows call the same script before creating deployment artifacts. For a hardware-safe, read-only MQTT check, run `npm ci` followed by `MQTT_HEALTHCHECK=1 MQTT_URL=wss://... MQTT_USERNAME=... MQTT_PASSWORD=... EXPECTED_FIRMWARE=V7.3.0-MQTT-V2-PINMAP ./scripts/pre-deploy-check.sh`; it subscribes only to heartbeat, DHT11, relay status, emergency and system-error topics and never publishes relay/mode/schedule commands. Without `MQTT_HEALTHCHECK=1`, the hardware check is skipped. Browser visual checks are run at desktop and mobile widths; they do not substitute for actual hardware. Physical MQTT/ESP integration, relay/pump safety tests and OTA require actual hardware/broker access. Schedule editing uses the existing firmware contract; firmware rejection cases without status response surface as timeouts. Finance persistence remains local to each browser and is not protected by a backend. See [`docs/relay-test-matrix.md`](docs/relay-test-matrix.md) and [`docs/compatibility-report.md`](docs/compatibility-report.md).

## Version

Current source candidate: **V7.3.0**; firmware string: `V7.3.0-MQTT-V2-PINMAP`; release/build/hardware validation status is recorded in `docs/build-report-v7.3.0.md`. See [CHANGELOG](docs/CHANGELOG.md) for release status.
