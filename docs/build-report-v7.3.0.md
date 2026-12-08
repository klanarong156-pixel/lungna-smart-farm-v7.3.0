# Build & Verification Report — V7.3.0

วันที่ตรวจ: 8 ธันวาคม 2026 (UTC+7)

## ผล build

- Source version: `V7.3.0-MQTT-V2-PINMAP`
- Target: PlatformIO `nodemcuv2` (ESP8266 NodeMCU)
- PlatformIO Core: 6.2.0
- คำสั่ง: `python3 -m platformio run -d firmware/esp8266 -e nodemcuv2`
- ผล: **PASS** — build สำเร็จและสร้าง `firmware.bin`
- การใช้หน่วยความจำจาก build log: RAM 42,688 / 81,920 bytes (52.1%); Flash 596,640 / 1,044,464 bytes (57.1%)
- Artifact: [`SmartFarm_V7.3.0.bin`](../releases/firmware/SmartFarm_V7.3.0.bin), 600,800 bytes
- SHA-256: `2f1040775431f0501a4c7c9bb03e55ec8f514c5d203010e3c9f1362af96cff19` — ตรวจด้วย `sha256sum -c` แล้ว **ผ่าน**

Build แสดง non-fatal warning เรื่อง signedness ใน vendored PubSubClient `publish_P()` และ Python escape-sequence warning จาก ESP8266 `elf2bin.py`; ไม่มี warning เหล่านี้ทำให้ build fail.

## ผลตรวจร่วมกับ Dashboard / MQTT

- `./scripts/pre-deploy-check.sh`: **ผ่านครบ** — JavaScript/JSON checks, unit/regression suites, Firebase Auth/RTDB rules, MQTT v2 contract, Service Worker cache และ firmware source contract
- ตรวจว่า Dashboard WSS hostname และ firmware TLS hostname ตรงกัน: **ผ่าน**; WSS endpoint `/mqtt` บน port 8084 ตอบ WebSocket handshake `HTTP 101`, และ firmware TLS endpoint บน port 8883 ผ่าน `openssl s_client` พร้อม hostname/CA verification. ไม่มีการส่ง MQTT PUBLISH. การตรวจนี้ไม่ยืนยัน username/password, ACL หรือ telemetry จริง
- Dashboard และ firmware ใช้ namespace `smartfarm/v2/`; ESP heartbeat ระบุ `mqtt_protocol: 2`; เอกสาร ACL แยกสิทธิ์ Dashboard/ESP และระบุ rollout v2 พร้อมกัน

## ขอบเขตที่ยังไม่ได้ทดสอบ

- ยังไม่ได้ sign in Firebase ด้วยบัญชีจริง และยังไม่ได้ตรวจ active membership/RTDB rules บน Firebase deployment ของเจ้าของระบบ
- ยังไม่ได้ใช้ MQTT credentials เพื่อ subscribe telemetry หรือยืนยัน ACL จริง
- ไม่ได้แฟลช binary ลง ESP8266 และไม่ได้ทดสอบ relay/pump, DHT11, DS3231, AP setup button, OTA หรือ boot behavior กับ hardware
- การกำหนด relay D0/D5/D6/D7 และ wiring ต้องตรวจบนบอร์ดจริงก่อนต่อโหลด; ปฏิบัติตามคำเตือน D0 pull-up 10 kΩ และ D3/GPIO0 boot strap ใน `docs/relay-logic.md`
- เปิด local preview ใน My Browser แล้ว: หน้า Login ปรากฏ, `body[data-auth-state="locked"]`, `#appShell` ยัง `hidden` และไม่มีการกรอกบัญชี/ลองลงชื่อเข้าใช้
- ตรวจ layout เพิ่มที่ 390×844 และ 1280×720 ด้วย Chromium screenshot: card/inputs/buttons อยู่ใน viewport และไม่พบ horizontal overflow จากภาพตรวจ

Binary นี้ compile จาก source และ broker host/CA ที่อยู่ในโครงการ แต่ไม่มี MQTT login password หรือ Wi-Fi credential ที่ฝังใน image; ต้อง provision credential บนอุปกรณ์อย่างปลอดภัยก่อนใช้งาน และตั้ง EMQX ACL ให้ตรงตามเอกสาร.
