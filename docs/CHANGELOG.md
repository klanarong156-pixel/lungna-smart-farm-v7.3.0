## Unreleased — repository hardening and farm branding — 2026-12-02

- Dashboard แสดงอุณหภูมิจากเซ็นเซอร์เป็นทศนิยม 2 ตำแหน่งในค่าปัจจุบัน กราฟ และแจ้งเตือน พร้อมเพิ่ม app cache version และ PWA shell เป็น v32.
- Persisted Emergency Stop state in LittleFS and restore it before schedule evaluation; interrupted/invalid latch data fails closed. Hardware power-cycle and relay-load verification are still required.
- Vendored the pinned PubSubClient 2.8.0 source with a small RETAIN/DUP metadata patch; firmware rejects retained and duplicate command packets without changing MQTT topics or payloads. Time-based command expiry remains a coordinated protocol upgrade.
- Dashboard now disconnects the active MQTT client before clearing stored credentials.
- Added a visible guest-mode MQTT setup button and static Firebase rules contract regression test.
- Improved mobile touch targets for MQTT credentials/actions, system controls, weather metric tabs, refresh, and event filters; made the guest setup CTA and narrow-screen layout more resilient.
- Checked all seven dashboard routes at 320, 375, 390, and 430 px in Chromium with no page-level horizontal overflow; bumped reference stylesheet to v2.4.0 and PWA shell cache to v31.
- Finance CSV escapes formula-leading text and uses local calendar dates for defaults.
- Added `npm test` as an alias for the standard pre-deploy checks.
- Added the user-provided farm logo to the Dashboard and PWA icons; bumped the service-worker shell cache to v29.
- `npm test` and the PlatformIO compile-only firmware build pass locally (ESP8266 RAM 52.0%, Flash 57.2%). No release binary was regenerated, no live broker/ACL or Firebase emulator test was performed, hardware power-cycle/relay validation remains pending, and nothing was deployed or pushed.

## V7.2.1 — physical AP setup button and current release preparation — 2026-11-23

- Firmware source version is `V7.2.1-PHYSICAL-AP-BUTTON` and includes the physical AP setup button while retaining relay, MQTT, schedule, emergency and OTA safety behavior.
- Release artifact: `releases/firmware/SmartFarm_V7.2.1.bin` with matching SHA-256 checksum; compile-only builds remain distinct from deployment-configured EMQX builds.
- This commit prepares the source and documentation for release; physical flashing, MQTT/TLS authentication and relay/load verification still require the target device and deployment credentials.

### Safety hardening patch — 2026-11-25

- Added a 30-minute firmware pump runtime backstop with `PUMP_SAFETY_TIMEOUT`; hardware overload/float protection remains required.
- Emergency reset now keeps all relays OFF, enters `MANUAL`, and requires an explicit `AUTO` command to resume schedules.
- Emergency event timestamps use validated RTC/NTP epoch time when available instead of `millis()`.
- Read-only MQTT health check now requires a live non-retained ESP heartbeat and dashboard MQTT sessions clear stale control observations before re-authorizing controls.
- Firmware release workflow derives the artifact version from `SMARTFARM_VERSION`; checksum files use a consistent release-directory format.
- The existing checked-in V7.2.1 binary was not overwritten; a configured EMQX build and hardware validation are still required before publishing a new release artifact.

## EMQX Cloud Serverless broker migration — 2026-11-15 (feature branch; ยังไม่ deploy)

- เปลี่ยน Dashboard ให้รับ deployment-specific WSS endpoint บน port 8084 `/mqtt`; เก็บ endpoint คู่กับ credentials ตาม session/local storage และตรวจ scheme, port, path ก่อน connect.
- เปลี่ยน firmware source เป็น MQTTS port 8883 โดยล้าง CA ของ broker เดิมออกโดยตั้งใจ; ต้องใส่ endpoint และ CA จาก EMQX deployment จริงก่อน firmware จะเชื่อมต่อ. MQTT topics, relay logic และ safety behavior ไม่เปลี่ยน.
- เพิ่มเอกสารการตั้งค่า EMQX Serverless, authentication/ACL และการแยก Dashboard/device credentials; health check ปฏิเสธ plain MQTT/WS.
- Bump Dashboard assets เป็น v2.1.1 และ PWA shell cache เป็น v23. อัปเดต regression tests สำหรับ endpoint validation และ cache version.
- Release binary ใน `releases/firmware/` เป็น artifact จาก HiveMQ baseline; ต้อง build source ใหม่หลังตั้ง EMQX endpoint/CA และตรวจบนอุปกรณ์ก่อนใช้.
- ไม่บันทึก EMQX endpoint/credential จริง; ยังไม่ได้เชื่อม broker/hardware, build/release firmware หรือ deploy GitHub Pages. การเปลี่ยนแปลงอยู่บน feature branch แยกจาก `main` เพื่อ review.

## AI วิเคราะห์สถานะระบบแบบอ่านอย่างเดียว — 2026-11-08 (feature branch; ยังไม่ deploy)

- เพิ่ม AI analysis แบบผู้ใช้กดเอง ส่ง snapshot allowlist จาก MQTT/ESP, heartbeat, DHT11, thresholds, relay states, mode, Emergency Stop และ firmware; retained relay/mode/E-Stop inactive ถูกทำเป็น unknown จนมี live evidence, active E-Stop คง fail-safe, และ retained status ไม่ยืนยันคำสั่งใหม่. ไม่ส่ง credentials, IP, finance, schedule, raw logs หรือพิกัด
- เพิ่ม Cloudflare Worker backend พร้อม server-side Turnstile validation, exact-origin CORS, payload/schema validation, output allowlist, hashed-IP approximate rate limit และ server-only API key. ไม่มี function/tool calling หรือเส้นทางสั่ง MQTT/relay
- ปุ่ม AI ปิดอยู่เป็นค่าเริ่มต้นจนตั้ง Worker endpoint และ public Turnstile site key; ผู้ให้บริการ/secret, model, usage budget และ rate-limit namespace ต้องตั้งโดยผู้ดูแลก่อนเปิดใช้
- เพิ่ม regression tests สำหรับ privacy allowlist, stale data, CORS, Turnstile, limits, failure handling และ worker output; bump Dashboard assets เป็น v2.1.0 และ shell cache เป็น v21
- ไม่มี API key/account secret ถูกบันทึก, ไม่มี Worker deploy, ไม่มีการเรียก AI จริง, ไม่มีการเปลี่ยน firmware/MQTT contract, hardware หรือ GitHub Pages production

## Dashboard V2 — ปรับหน้าตาและเมนูหลัก 4 รายการ — 2026-11-07 (feature branch; ยังไม่ deploy)

- Applied the user-approved bright green/blue mobile-first visual direction, four primary tabs (Home, Reports, Alerts, Profile), contextual access to existing Water/Devices/System/Weather routes, and new illustrative crop/pump/hero/AI assets.
- Kept device readings sourced from ESP/MQTT only; soil moisture, crop age, yield, Firebase profile, AI recommendations and user-account claims remain unavailable until supported by verified data/services. The alert badge reflects actual unread local events and stays hidden at zero.
- Preserved finance ledger, event history, thresholds, weather and existing MQTT topics/payloads; moved finance summary into Reports and retained event filters under Alerts. Added Profile links to existing diagnostics and settings.
- Revalidated relay state after confirmation to prevent sending if heartbeat, emergency state, connection or relay status changes while the dialog is open.
- Bumped Dashboard assets to v2.0.0 and PWA shell cache to v20. No firmware, broker, GitHub Pages deployment or hardware was changed/tested by this branch.

## VNext Frontend interaction foundation — 2026-11-05

- Reworked the Home overview to prioritize pump state, real DHT11 readings, the four installed relays, and actionable summaries; removed the non-geographic illustrative farm map and decorative quote from the primary screen.
- Reduced primary navigation from six items to five while retaining the regional weather route through a contextual Home link and preserving direct/legacy routes.
- Added a frontend relay command state machine with confirmation, send lifecycle, ESP status acknowledgement, offline/heartbeat/emergency guards, duplicate prevention, and explicit timeout/failure/cancel states. MQTT topic, payload, QoS, retain, and firmware behavior are unchanged.
- Added expandable event guidance and unread filtering; recommendations are informational only and do not claim automated diagnosis or action.
- Bumped dashboard asset versions and offline shell cache. Added mock-adapter regression tests; no live broker or hardware test is claimed.

## Dashboard sensor threshold alerts — 2026-10-30
- Added editable DHT11 temperature and relative-humidity alert thresholds under the existing System settings page; browser-local sample defaults are 35 °C and 80% RH.
- Home shows an in-app warning only for a recent real sensor reading (90-second freshness limit); alert transitions are added to the local event timeline without logging every sample.
- Added dashed threshold guides to the 24-hour sensor trend chart, input validation, browser-storage fallback, regression tests, and Service Worker shell/cache-busting updates.
- Dashboard now rejects incomplete or null DHT11 payloads atomically, preserving the last valid readings and preventing an active threshold alert from being cleared by a missing field.
- Firmware, MQTT topics/payloads, relay behavior, and safety controls are unchanged. No operating-system push notification is implemented.

# Changelog

## V7.3.0 — Firebase Auth gate, MQTT protocol v2, approved pin map — 2026-12-08

- Enabled Firebase Email/Password + active RTDB membership before Dashboard modules load; no public sign-up, fail-closed authorization, session persistence, live membership watcher, and logout/disconnect flow.
- Migrated Dashboard and ESP8266 topics to `smartfarm/v2/` and added `mqtt_protocol: 2` to firmware status; payload/ACK/safety semantics remain documented. EMQX ACL change and coordinated rollout are required.
- Firmware pin map: relays D5/D6/D7/D0; DS3231 D2/D1; DHT11 D4; AP button D3. Removed conflicting physical Wi-Fi-reset button; Serial `RESET_WIFI` remains.
- **Verification/build/hardware status is pending** until the matching tests, PlatformIO build, browser preview, and hardware checks are recorded in `build-report-v7.3.0.md`.



## Security and CI hardening — 2026-10-28

- Replaced insecure Telegram TLS with CA trust-anchor and clock validation.
- Added Dashboard emergency-stop and firmware-error visibility from MQTT status topics.
- Added Pull Request dashboard validation and firmware source contract checks.
- Disabled HTTP OTA by default and normalized compiler date/time for reproducible firmware builds.

## Mobile Records refinement — 2026-10-19

- Converted the monthly finance summary in the Events tab to a disclosure: open by default on desktop, collapsed by default on phones, while preserving the monthly values and CSV action.
- Reduced the empty event timeline's minimum height and enlarged Records tab/filter touch targets; bumped Dashboard to v1.6.4 and the offline shell cache to `lungna-shell-v14`.
- Replaced umbrella symbols in rain forecasts with cloud-and-rain icons, and a cloud-and-lightning icon for thunderstorms.

## Mobile weather refinement — 2026-10-19

- Collapsed the secondary current-conditions metrics into a compact disclosure so the hourly forecast stays prominent on phones; added a swipe hint, horizontal snap behavior, shorter hour tiles and extra end-of-page clearance above the fixed bottom navigation.
- Bumped Dashboard to v1.6.3 and offline shell cache to `lungna-shell-v13` with versioned CSS/JS URLs.

## Hourly weather forecast redesign — 2026-10-18

- Replaced the weather page's default three-day grid with a dark, horizontally scrollable 24-hour forecast inspired by the supplied reference, including cloud, rain-probability and wind metric toggles; kept the daily outlook available in a collapsed section.
- Added a six-hour rain-trend notice based on regional Open-Meteo hourly probability/precipitation values. The notice identifies itself as model-based, not an official Thai Meteorological Department warning.
- Preserved the current-condition summary and approximate regional location; bumped the Dashboard label to v1.6.2 and offline shell cache to `lungna-shell-v12`.

## Farm map and sage background refinement — 2026-10-18

- Moved the Home map's ไฟบ้าน status marker over the illustrated house and ไฟศาลา over the pavilion; relay IDs and control behavior are unchanged.
- Changed the main page background from warm ivory to a soft pale sage, preserving warm-white cards and readable contrast; matched the browser/PWA theme colors.
- Bumped the Dashboard label to v1.6.1 and the offline shell cache to `lungna-shell-v11`.

## Approved-reference dashboard implementation — 2026-10-18

- Replaced the previously published visual treatment with the user-approved reference direction across Home, Water, Devices, System, Weather and Records; aligned desktop sidebar/mobile navigation, condensed status cards, full-width relay and device rows, stepped system setup, and monthly finance summary.
- Kept existing MQTT, relay/mode/schedule acknowledgements, safety behavior, weather source, session event history and browser-local finance storage; repaired duplicate RTC and device IP DOM surfaces.
- Converted the two reference-led farm illustrations to WebP (without changing their aspect ratios) to reduce transferred image data; updated the PWA shell cache to `lungna-shell-v10` and the Dashboard label to v1.6.0.
- Validated all repository Node regression tests, JavaScript syntax, JSON and static asset paths; physical ESP/MQTT behavior remains unverified without hardware.

## Compact field-journal dashboard — 2026-10-17

- Applied the approved warm-ivory, forest-green and muted-terracotta visual direction across all six dashboard routes, with tighter spacing and a responsive desktop sidebar/mobile navigation.
- Removed the duplicate global ESP badge, consolidated the regional-weather caveats, and split Events and Finance into tabs while preserving legacy `#events` and `#finance` links and local finance data.
- Preserved existing relay, AUTO/MANUAL, schedule, telemetry and safety behavior; bumped the PWA shell cache to `lungna-shell-v9` and updated the app theme metadata.

## Initial full dashboard redesign — 2026-10-17 (superseded 2026-10-18)

- Expanded the redesign from Home to every route and reduced primary navigation from seven entries to six real-use workspaces: Home, Water, Devices, System, Weather, Records.
- Mapped the four user-marked device points as relative schematic markers; selecting a marker only opens the existing Water control and never sends a command from Home.
- Merged MQTT connection and actual web-system tools into System; removed the unused static admin-info shortcut and the uninstalled Soil Sensor card. Preserved relay/schedule safety, credential handling, and firmware acknowledgement.
- Consolidated session-only event history and browser-local finance records under Records, preserving finance entries, clear confirmation, and CSV export. Added legacy hash aliases.
- Replaced visible exact farm-point weather labels with a coarse regional forecast reference; the forecast may differ from conditions at the parcel and remains separate from DHT11/control.
- The initial visual variant was superseded by the user-approved reference implementation above; cache v8 is historical only.

## Bright Farm dashboard refresh — 2026-10-16

- Reworked the dashboard into a brighter farm-oriented visual hierarchy with clearer status cards, warmer accents, and a simplified connection workspace.
- Added automatic MQTT connection on page load when credentials already exist in browser storage; first-time setup still requires the operator to enter the password and credentials are never committed to source.
- Added live connection hero status and bumped the PWA shell cache to `lungna-shell-v6` so the new UI is picked up after deployment.

## Dashboard UX refresh — 2026-10-15

- Rebuilt Home as a farm command center, consolidated water mode/relay/schedule controls into one dedicated page, removed repeated sensor and relay panels, and trimmed inactive settings shortcuts/placeholders.
- Reorganized Water, Devices, Weather and Settings into page-specific workspaces while preserving all MQTT, schedule, finance, weather and device-detail workflows.
- Added a modern leaf-and-field emblem and refreshed the PWA icons; the Thai farm name remains rendered as real text.
- Bumped the offline shell to `lungna-shell-v5`; Service Worker activation now deletes only older `lungna-shell-*` caches and preserves other applications' caches.
- Added regression coverage for unique control surfaces and cache isolation. Firmware, MQTT topics/payloads and safety logic are unchanged.

## V7.2.0 — production baseline

- Initialize clean production repository, mobile-first dashboard, MQTT state manager with relay/mode ACKs and bounded exponential reconnect, PWA shell, local finance ledger with receivables/export, weather forecast view, and compatibility documentation.
- Firmware source based on audited `V7.2.0-OTA-STABLE` from New140869; relay pin mapping and safety logic retained.
- PlatformIO NodeMCU build succeeds; RAM 51.6%, Flash 58.0%; release binary and SHA-256 verified in `releases/firmware/` and `docs/build-report.md`.
- Dashboard schedule editor configures four daily slots per relay, validates HH:MM and overlaps (including overnight intervals), publishes the existing MQTT contract, and waits for `schedule/status` before claiming success.
- Static regression and dashboard browser smoke tests pass. Physical ESP/MQTT integration, real relay behavior and OTA remain pending hardware verification.

## Dashboard UI refresh — 2026-10-10

- Reorganized the application into the requested seven shared-shell pages: Home, Water, Devices, Connection, Weather, Settings, and Data/Events.
- Added shared green design tokens, distinct MQTT/ESP badges, desktop sidebar, seven-item mobile bottom navigation with safe-area padding, and consistent footer.
- Added device inventory populated only from firmware telemetry, explicit not-installed Soil Sensor state, real connection details, and session-observed MQTT event filters.
- Expanded Open-Meteo presentation to current humidity/wind/rain chance and three-day forecast; weather remains separate from DHT11.
- Preserved the existing local-only finance ledger within the Data page; did not change firmware or MQTT topics/payloads.
- Bumped PWA cache to `lungna-shell-v3` so users receive the updated app shell. Hardware/MQTT integration is not claimed as tested by this UI update.

## Dashboard usability pass

- Direct mobile/desktop navigation now includes Water; removed inaccessible Reports navigation, duplicate shortcuts, the empty crop-information card and the AI panel that required unconfigured backend/Turnstile.
- Guest MQTT connection is the prominent starting action; credential persistence is explained accurately, owner-only controls are not shown in Guest Control, and access wording reflects current operator permissions.
- Updated the Service Worker shell cache to v30 and removed unused AI/crop assets from the active offline shell.
