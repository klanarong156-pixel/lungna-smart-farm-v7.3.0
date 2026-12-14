# Build & Verification Report — V7.3.0

ตรวจล่าสุด: 14 ธันวาคม 2026 (UTC+7)

## Firmware build

- Firmware source: `V7.3.0-MQTT-V2-PINMAP` (ESP8266 NodeMCU / PlatformIO `nodemcuv2`). ไม่มีการเปลี่ยน command/topic semantics ของ firmware ใน gateway work.
- Build: PlatformIO Core 6.2.0, `pio run -d firmware/esp8266` — **PASS**.
- Memory: RAM 42,752 / 81,920 bytes (52.2%); Flash 597,264 / 1,044,464 bytes (57.2%).
- Output: [`SmartFarm_V7.3.0.bin`](../releases/firmware/SmartFarm_V7.3.0.bin), 601,424 bytes.
- SHA-256: `3d99fbbd11743b5e37a83b934bb2a7f22a23a86283c3a05bf326c547ea2ed6b2` — `sha256sum -c` **PASS**.
- Binary uses only the public EMQX hostname and CA from the firmware source header. Wi-Fi, MQTT login password and OTA password are provisioned on the device, not compiled into this image.

## Source and gateway tests

- `./scripts/pre-deploy-check.sh`: **PASS** (Dashboard JS/JSON, auth/role and UI regressions, state/MQTT v2 contract, service-worker cache, firmware source contract). Optional broker health check was skipped; it requires owner-supplied credentials and does not publish control messages.
- `backend/mqtt-gateway`: **9 tests PASS** across policy and local mocked WebSocket/MQTT integration; `npm audit --omit=dev`: **0 vulnerabilities**.
- Gateway tests verify active membership role gates, exact read allowlist, command schema/QoS/retain checks, viewer publish denial, Firebase auth denial and origin rejection. They do not verify live Firebase, EMQX, Cloud Run or device behavior.

## Deployment and hardware status

- Gateway code and Dashboard transport are in the working copy, but Cloud Run is **not deployed**. EMQX gateway service identity/ACL/secrets, Firebase production IAM/ADC and the real `gatewayUrl` are not configured. The deployed GitHub Pages URL has not received these changes and cannot yet connect using the new gateway transport.
- No live Firebase sign-in or membership check, live EMQX subscription/command test, or browser end-to-end test was performed.
- The firmware was compiled but not flashed. Relay/pump, DHT11, DS3231, Wi-Fi reconnect, OTA and boot/safety behavior still require the owner's hardware. Verify actual wiring and the D0/D3 boot-strap cautions in `docs/relay-logic.md` before connecting loads.

Until the Gateway is deployed and the Dashboard's public WSS URL is configured, the firmware binary is a build artifact only—not evidence that the complete system is live or hardware-validated.
