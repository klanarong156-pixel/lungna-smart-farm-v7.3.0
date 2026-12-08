# MQTT Topics และ Payload

Current Dashboard and firmware source `V7.3.0-MQTT-V2-PINMAP` use the versioned namespace `smartfarm/v2/`; the retained device heartbeat includes `mqtt_protocol: 2`. Firmware v7.3 does not subscribe to legacy `smartfarm/` commands. Update EMQX ACLs and roll out Dashboard plus firmware together; do not assume mixed v1/v2 clients are compatible. Historical baseline analysis remains in `compatibility-report.md`.

| Topic | Direction | Payload | Retain | หมายเหตุ |
|---|---|---|---:|---|
| `smartfarm/v2/status/online` | ESP → clients | `true` / `false` | yes | `false` เป็น LWT; retained `true` ไม่ยืนยันว่า ESP live อยู่ |
| `smartfarm/v2/status/device` | ESP → clients | device JSON | yes | heartbeat มี firmware/device id/uptime/network/OTA/safety diagnostics; ใช้ non-retained heartbeat สำหรับ liveness |
| `smartfarm/v2/sensor/dht11` | ESP → clients | JSON ตัวเลข finite `temperature` และ `humidity` (ต้องมีทั้งคู่) | no | ไม่เติมค่า default 0; payload ที่ขาด/มีค่า null จะถูกปฏิเสธทั้งชุดและคงค่าดีล่าสุดไว้ |
| `smartfarm/v2/relay/{pump,zone1,lighthome,lightsala}/status` | ESP → clients | `ON` / `OFF` | yes | เป็น source of truth ของ relay |
| `smartfarm/v2/relay/{id}/set` | Dashboard → ESP | `ON` / `OFF` | no | QoS 1; UI รอ status topic กลับมา |
| `smartfarm/v2/mode/status` | ESP → clients | `AUTO` / `MANUAL` | yes | ค่า `SCHEDULE` ไม่ใช่ firmware mode ที่ตรวจพบ |
| `smartfarm/v2/mode/set` | Dashboard → ESP | `AUTO` / `MANUAL` | no | QoS 1; UI รอ mode/status ยืนยัน |
| `smartfarm/v2/schedule/{id}/set` | Dashboard → ESP | `{"slots":[{"enabled":true,"on":"06:00","off":"06:15"}, ...]}` หรือ `DELETE` | no | QoS 1; dashboard ส่ง 4 slots แล้วรอ status ที่ตรงกันจาก ESP |
| `smartfarm/v2/schedule/{id}/status` | ESP → clients | `{"slots":[{"enabled":true,"on":"06:00","off":"06:15"}, ...]}` | yes | มี 4 slots; ส่งเมื่อ MQTT reconnect และหลังบันทึก schedule |
| `smartfarm/v2/emergency/status` | ESP → clients | emergency JSON | yes | safety lock เป็นของ firmware; dashboard แสดงเป็น critical alert |
| `smartfarm/v2/system/error` | ESP → clients | diagnostic JSON | no | dashboard แสดงใน system alert และ event timeline |

Schedule/relay IDs: `pump`, `zone1`, `lighthome`, `lightsala`. แต่ละรีเลย์มี 4 slots ต่อวัน; ใช้เวลา `HH:MM` ใน timezone ที่ ESP ตั้งจาก RTC/NTP. Slots ที่เปิดใช้งานห้ามทับซ้อน; ข้ามเที่ยงคืนได้. ตารางทำงานเมื่อ ESP อยู่ AUTO. Dashboard validate ก่อน publish และจะแจ้งสำเร็จเมื่อได้รับ `schedule/status` ตรงกับค่าที่ส่งเท่านั้น; timeout ไม่ถือว่าเป็นการบันทึกสำเร็จ.

Dashboard connection ONLINE หมายถึง MQTT broker connection สำเร็จ; ESP ONLINE ต้องอาศัย live heartbeat จาก device (ส่งทุก 10 วินาที, timeout 30 วินาที) ไม่ใช่เพียง browser MQTT connection. Heartbeat JSON เป็น retained เพื่อให้ subscriber ใหม่อ่าน diagnostics ล่าสุดได้ แต่ retained packet เพียงอย่างเดียวไม่ยืนยัน liveness. Firmware ตรวจ JSON/buffer/publish failure และพิมพ์ `HEARTBEAT: MQTT publish FAILED` พร้อมขนาด payload และ heap ลง Serial; ตรวจ MQTT buffer, TLS, credentials และ ACL หากพบข้อความนี้. การส่ง MQTT PUBACK อย่างเดียวไม่ใช่ ESP schedule acknowledgement.

Firmware rejects inbound command PUBLISH packets with RETAIN or DUP set before command handling; broker-side ACL must still restrict publisher identities and topic scope. Dashboard publishes commands with `retain: false`. The current ESP PubSubClient uses MQTT 3.1.1 and has no MQTT 5 Message Expiry property, so a time-based command TTL is not implemented; adding it requires a versioned command-envelope migration and coordinated dashboard/device rollout. QoS retransmissions marked DUP are rejected rather than risking replayed actuation; inspect device diagnostics if an authorized command is reported as stale.

Read-only health check ต้องได้รับ `smartfarm/v2/status/device` แบบ non-retained/live อย่างน้อยหนึ่ง packet; retained heartbeat เพียงอย่างเดียวถือว่า stale และต้อง FAIL. หลัง `EMERGENCY_RESET` firmware จะคง relay OFF และต้องได้รับ `smartfarm/v2/mode/set` เป็น `AUTO` แยกต่างหากเพื่อ resume schedule. เมื่อปั๊มทำงานเกิน maximum runtime firmware จะตัด OFF และ publish `PUMP_SAFETY_TIMEOUT`.
