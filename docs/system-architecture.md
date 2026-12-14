# สถาปัตยกรรมระบบ Smart Farm: ESP8266, EMQX, Firebase Auth และ Dashboard

## ข้อเสนอหลัก

### สถานะ implementation ปัจจุบัน

เลือกแนวทาง A: คง EMQX Serverless และเพิ่ม MQTT WebSocket gateway. Source gateway อยู่ใน `backend/mqtt-gateway/`: ตรวจ Firebase ID token ด้วย Firebase Admin SDK, อ่าน membership จาก `/members/{uid}`, เชื่อม EMQX ผ่าน server-side credentials และจำกัด read/command topics ตาม role. Dashboard ใช้ Firebase identity ผ่าน WSS; ESP8266 ยังคง MQTT/TLS โดยตรงด้วย credential ประจำอุปกรณ์และสัญญา MQTT v2 เดิม.

Gateway, policy tests และ mock WebSocket tests ถูกเพิ่มใน working tree แล้ว แต่ยัง **ไม่ได้ deploy** ไป Cloud Run, ยังไม่ได้ตั้ง EMQX gateway principal/ACL หรือ service secrets, และยังไม่ได้ทดสอบ Firebase/EMQX จริงหรือ hardware. Dashboard URL เดิมจึงยังเป็น deployment ก่อนการเปลี่ยนแปลง.

ในเอกสารนี้ `owner`, `operator` และ `viewer` เป็น role ปัจจุบัน: owner/operator ควบคุมตาม policy; viewer อ่านอย่างเดียว. อย่าใช้คำว่า admin แทน operator ในการกำหนดสิทธิ์.

## ขอบเขตและสมมติฐานจากโปรเจกต์

เอกสารนี้ยึด firmware `V7.3.0-MQTT-V2-PINMAP` และ namespace ปัจจุบัน `smartfarm/v2/` เป็นฐาน มี topic สถานะ, sensor, relay, mode, schedule, emergency และ diagnostics รายการ topic/ACL ราย topic อยู่ในเอกสารออกแบบ MQTT ของโปรเจกต์ การเพิ่ม farm/device identifier ให้ทำเป็น schema รุ่นใหม่ ไม่ควรเปลี่ยน prefix เดิมแบบเงียบ ๆ

สมมติว่า Dashboard เป็นเว็บแอปที่ใช้ Firebase Auth และเชื่อม MQTT ผ่าน WebSocket Secure (WSS) โดยตรงเมื่อใช้ broker token แบบเหมาะสม ระบบ backend อาจเป็น Cloud Functions หรือ Cloud Run; ใช้บริการเดียวกันสำหรับ API, การตรวจสิทธิ์, ออก token และบันทึก audit ได้

## ภาพรวมองค์ประกอบและขอบเขตความเชื่อถือ

```mermaid
flowchart LR
  subgraph FIELD[ภาคสนาม: ไม่เชื่อถือเครือข่าย]
    SENS[เซนเซอร์ / รีเลย์ / ปั๊ม]
    MCU[ESP8266\nlocal safety + control loop]
    SENS --> MCU
  end

  subgraph CLOUD[Cloud boundary]
    BROKER[EMQX Cloud\nMQTT over TLS / WSS\nAuthentication + ACL]
    AUTH[Firebase Auth\nLogin / ID token]
    API[Backend API / Token Broker\nFirebase Admin SDK\nrole + membership + validation]
    DB[(Firebase RTDB\n/members/{uid} / audit metadata)]
    BROKER <--> API
    AUTH -->|ID token over HTTPS| API
    API <--> DB
  end

  subgraph CLIENT[ผู้ใช้]
    ADMIN[Dashboard owner/operator]
    VIEW[Dashboard ผู้ชม]
  end

  ADMIN -->|HTTPS login| AUTH
  VIEW -->|HTTPS login| AUTH
  ADMIN -->|request short-lived MQTT token| API
  VIEW -->|request short-lived MQTT token| API
  ADMIN <-->|WSS MQTT: subscribe + approved commands| BROKER
  VIEW <-->|WSS MQTT: subscribe only| BROKER
  MCU <-->|MQTT/TLS telemetry, commands, status| BROKER
```

**เส้นแบ่งความเชื่อถือ:** Browser, Wi-Fi/อินเทอร์เน็ต และอุปกรณ์ภาคสนามถือเป็น client ที่อาจถูกโจมตีได้ Gateway บังคับ role/topic/payload ของ browser ก่อน relay ไปยัง EMQX; EMQX ACL ยังต้องจำกัด gateway service identity และ device identity. Backend เชื่อถือได้หลังตรวจ token และ membership จากแหล่งข้อมูลฝั่ง server

## หน้าที่ของแต่ละองค์ประกอบ

| องค์ประกอบ | หน้าที่ | สิ่งที่ไม่ควรทำ |
|---|---|---|
| ESP8266 | อ่าน sensor, รัน control logic, publish telemetry/status, subscribe เฉพาะ command topic, ใช้ local failsafe | ไม่เก็บ Firebase user token; ไม่รับคำสั่งจากผู้ใช้โดยไม่ผ่าน broker ACL; ไม่พึ่ง cloud เพื่อหยุดปั๊มเมื่อเกิดเหตุอันตราย |
| EMQX | รับ MQTT/TLS และ WSS, ตรวจ client authentication, บังคับ ACL, ส่งต่อ topic, บันทึก connection/authorization events | ไม่ใช้ default allow; ไม่ถือ PUBACK ว่าอุปกรณ์ทำคำสั่งสำเร็จ |
| Firebase Auth | Login, session และออก Firebase ID token ให้ผู้ใช้ | ไม่กำหนดสิทธิ์ MQTT ด้วยค่าที่ browser ส่งเอง |
| Backend API / Token Broker | ตรวจ ID token ด้วย Firebase Admin SDK, ตรวจสถานะผู้ใช้/สมาชิกฟาร์ม/role, ตรวจคำสั่งตาม policy, ออก MQTT token หรือ credential ตามแผน | ไม่ส่ง secret signing key หรือ service account ไป browser; ไม่ใช้ Firebase ID token เป็น MQTT token โดยไม่ตรวจความเข้ากันได้ |
| Firebase Realtime Database หรือฐานข้อมูล | เก็บ membership, role, farm/device mapping และ audit metadata | ไม่เปิด public read/write สำหรับข้อมูลสิทธิ์ |
| Dashboard | แสดงข้อมูลตามสิทธิ์, ขอ credential ตามบทบาท, ส่งคำสั่งตาม schema, แสดง pending/success/failure | ไม่ฝัง broker password ระยะยาว, private key หรือ MQTT credential ใน JavaScript bundle |

## เส้นทางการเชื่อมต่อและข้อมูล

### 1. เข้าสู่ระบบและขอสิทธิ์

1. ผู้ใช้เข้าสู่ระบบผ่าน Firebase Auth และ browser ขอ Firebase ID token
2. Dashboard ส่ง token ในข้อความ auth แรกของ WSS session ไป gateway
3. Gateway ตรวจ token (รวม revoked token) ด้วย Firebase Admin SDK และอ่าน `/members/{uid}`
4. Gateway ปฏิเสธ inactive/role ที่ไม่รู้จัก; role ที่ยืนยันแล้วผูกกับ session ฝั่ง server
5. Gateway เปิด EMQX TLS connection ด้วย service credential ที่เก็บ server-side
6. Viewer ให้ subscribe ได้เฉพาะ allowlist; owner/operator ส่งเฉพาะ command topics/payload ที่ตรวจแล้ว
7. Gateway re-check membership/role ตามช่วงเวลาและ session หมดอายุเพื่อให้ client refresh token
8. EMQX authorization จำกัดสิทธิ์ upstream ของ gateway และ ESP โดย deny-by-default

การตรวจสิทธิ์ที่ backend ทุกครั้งสำคัญกว่าการซ่อนปุ่มใน UI เพราะผู้ใช้สามารถเรียก MQTT API เองได้

### 2. Telemetry จากฟาร์มไป Dashboard

1. ESP อ่าน sensor และสถานะ relay ตามรอบ firmware
2. ESP publish ไปยัง topic ที่กำหนดใน `smartfarm/v2/` ผ่าน TLS โดยใช้ device identity เฉพาะตัว
3. EMQX ตรวจ certificate/password และ publish ACL ของอุปกรณ์
4. Broker กระจายข้อความให้ Dashboard ที่มี subscribe ACL เท่านั้น
5. Dashboard ตรวจ topic และ payload schema ก่อนแสดงผล พร้อมระบุ timestamp/ความสดของข้อมูล
6. หากต้องเก็บ historical telemetry ให้เพิ่ม consumer/backend ที่ subscribe เฉพาะ sensor/status แล้วบันทึกลงฐานข้อมูล time-series หรือบริการจัดเก็บที่เลือก ไม่ควรใช้ retained message เป็นคลังประวัติ

สถานะ online ควรใช้ LWT และ retained status ตามสัญญา topic ปัจจุบัน ส่วน sensor readings ที่เปลี่ยนต่อเนื่องไม่ควร retain โดยไม่จำเป็น เพราะค่าเก่าอาจถูกเข้าใจผิดว่าเป็นค่าปัจจุบัน

### 3. คำสั่งจาก owner/operator ไป ESP8266

1. owner/operator เลือกอุปกรณ์และคำสั่งใน UI
2. Dashboard ตรวจ role เพื่อประสบการณ์ผู้ใช้ แต่ยังถือว่า broker ACL เป็นตัวตัดสินจริง
3. Backend ตรวจ ID token และ membership ตามนโยบายที่เลือก หากต้องควบคุม command policy เข้ม ให้ Dashboard เรียก HTTPS command API แทนการ publish เอง
4. คำสั่งต้องผ่าน validation: topic อยู่ใน allowlist, relay ID ถูกต้อง, payload ถูก schema, ค่าอยู่ในช่วงที่อนุญาต, command ID ไม่ซ้ำ และ `retain=false`
5. EMQX ปฏิเสธ publish หาก identity ไม่มีสิทธิ์
6. ESP รับเฉพาะ topic `/set` ที่ได้รับอนุญาต และตรวจ payload อีกชั้นก่อนลงมือ
7. ESP เปลี่ยนสถานะเมื่อ logic และ safety checks อนุญาต แล้ว publish status/ack กลับ
8. Dashboard แสดง `pending` จนพบ ack ที่มี command ID เดียวกัน หรือแสดง timeout/failure ตามเวลาที่กำหนด

MQTT QoS 1 อาจส่งซ้ำได้ จึงควรออกแบบคำสั่งให้ idempotent เช่น “ตั้ง relay เป็น ON” แทนคำสั่ง “toggle” และให้ ESP จำ/ปฏิเสธ command ID ซ้ำในช่วงเวลาที่เหมาะสม

### 4. คำสั่งของ viewer และการควบคุมอันตราย

`viewer` มีสิทธิ์ subscribe ข้อมูลอ่านอย่างเดียว ไม่มี publish ACL ทุก topic `viewer` ต้องถูกปฏิเสธโดย EMQX แม้จะพยายาม publish ผ่าน MQTT client อื่น ส่วน `emergency/set`, configuration และการตั้งค่า Telegram/reminder/AI ควรปิดจาก Dashboard ทั่วไป จนกว่าจะระบุผู้รับผิดชอบและ policy เฉพาะ

การป้องกันทางกายภาพอยู่ใน firmware และวงจรควบคุมด้วย เช่น watchdog, timeout, safe default หลัง broker หลุด, จำกัดเวลาปั๊มทำงาน, interlock และ manual stop ในพื้นที่จริง Broker ACL ไม่ได้แทนวงจรตัดไฟหรือการตรวจ feedback จากอุปกรณ์

## รูปแบบ Topic และ identity

### ปัจจุบัน: farm เดียว / namespace v2

รักษา topic ปัจจุบันเพื่อไม่ให้ firmware/Dashboard รุ่นติดตั้งเสียความเข้ากันได้:

```text
smartfarm/v2/status/online
smartfarm/v2/status/device
smartfarm/v2/sensor/dht11
smartfarm/v2/relay/{relayId}/status
smartfarm/v2/relay/{relayId}/set
smartfarm/v2/mode/{status|set}
smartfarm/v2/schedule/{scheduleId}/{status|set}
smartfarm/v2/emergency/{status|set}
smartfarm/v2/system/error
```

ฝั่ง ESP ใช้ identity เช่น `device-farm01-controller01` ที่ผูก credential กับอุปกรณ์เดียว Dashboard ใช้ MQTT identity แยกจาก ESP และแยก ผู้มีสิทธิ์ควบคุม/ผู้ชม การใช้ broker username ร่วมกันระหว่างผู้ใช้ทำให้ audit และการเพิกถอนรายบุคคลอ่อนลง

### อนาคต: หลายฟาร์ม/หลายอุปกรณ์

กำหนด schema รุ่นใหม่ก่อนเพิ่ม tenant boundary ลง topic:

```text
smartfarm/v3/farms/{farmId}/devices/{deviceId}/sensor/{sensorId}
smartfarm/v3/farms/{farmId}/devices/{deviceId}/status/online
smartfarm/v3/farms/{farmId}/devices/{deviceId}/relay/{relayId}/status
smartfarm/v3/farms/{farmId}/devices/{deviceId}/relay/{relayId}/set
```

ACL ของ device จำกัด `{farmId}/{deviceId}` ของตัวเอง ส่วน Dashboard token จำกัด `{farmId}` ที่ membership อนุญาต ห้ามให้ client ทั่วไปมี wildcard `+` หรือ `#` ครอบทุก farm การย้าย v2 ไป v3 ต้องมีช่วงรองรับทั้งสองรุ่นและทดสอบ retained topics, ACL, firmware และ Dashboard ก่อนตัด v2

## Authentication, authorization และทางเลือกของ EMQX

### ทางเลือกที่เลือก: EMQX Serverless + MQTT WebSocket Gateway

Serverless เหมาะกับการเริ่มต้นขนาดเล็ก; Gateway ตรวจ Firebase ID token/membership แล้วเชื่อม broker ด้วย credential ฝั่ง server. Browser ไม่ได้รับ credential EMQX. ตั้ง EMQX principal/ACL แบบ least privilege ให้ gateway อ่าน status ที่จำเป็นและ publish เฉพาะ command topics; แยก ESP device principal และ deny-by-default. Gateway รับ WebSocket ที่ `/ws`, ทำ session timeout และ recheck membership เป็นระยะ.

ข้อจำกัดคือ MQTT credential ที่ส่งไป browser สามารถถูกอ่านและนำไปใช้ซ้ำได้ หาก `owner`/`operator` ใช้บัญชี role ร่วมกัน การตรวจ audit รายบุคคลและการเพิกถอนรายคนทำได้ยากกว่า อย่าส่ง username/password กลางไว้ใน source code หรือไฟล์ config ที่ public หากต้องการเก็บ secret จาก browser ให้ backend เป็นผู้จ่ายหลังตรวจสิทธิ์ แต่การปกปิด credential หลังส่งถึง browser ทำไม่ได้

นี่คือแนวทางที่ implement ใน repository: Dashboard ส่ง read subscriptions/command ผ่าน WSS ไป gateway; gateway ตรวจทุกคำสั่งและส่งต่อ MQTT. Viewer subscribe ได้อย่างเดียว; owner/operator ส่ง relay/mode/schedule ได้. ESP contract เดิมไม่เปลี่ยน.

### ทางเลือกที่ 2: EMQX Dedicated Flex

Dedicated Flex เหมาะเมื่อระบบต้องการ JWT authentication, token อายุสั้น, ACL รายผู้ใช้/ฟาร์ม, private networking หรือการแยกทรัพยากร Backend ตรวจ Firebase ID token ก่อน จากนั้นออก MQTT JWT ของแอปที่มี `exp`, username/client ID และ ACL เฉพาะ user/role/farm ให้ EMQX ตรวจลายเซ็นและบังคับ topic permissions

Private signing key อยู่ใน secret manager ฝั่ง backend เท่านั้น กำหนด key rotation, token TTL, client ID binding และขั้นตอน revoke เมื่อผู้ใช้ออกจาก farm การเพิกถอน token ที่ยังไม่หมดอายุอาจต้อง disable identity, ปิด session ที่เชื่อมอยู่ หรือใช้ TTL สั้นร่วมกับกระบวนการตัด connection

การเลือก Dedicated ไม่ได้สร้าง policy ให้อัตโนมัติ ต้องเปิด deny-by-default, ตรวจ authorizer order และทดสอบทุก role หากต้นทุนคงที่สูงกว่าที่โครงการรับได้ ให้เริ่ม Serverless โดยใช้ gateway สำหรับคำสั่งที่มีผลต่ออุปกรณ์

## แบบข้อมูลคำสั่งและการตอบรับ

ตัวอย่าง payload เชิงแนวคิดสำหรับคำสั่ง relay:

```json
{
  "commandId": "01J...",
  "deviceId": "controller01",
  "requestedBy": "firebase-uid",
  "issuedAt": "2026-12-14T00:00:00Z",
  "expiresAt": "2026-12-14T00:00:30Z",
  "action": "set",
  "value": "ON"
}
```

ESP ไม่ควรเชื่อ `requestedBy` ว่าเป็นหลักฐานตัวตน เพราะ payload มาจาก client; field นี้ใช้ audit correlation เมื่อ backend เป็นผู้ตรวจและ publish หรือเมื่อ token/identity ผูกกับผู้ใช้แล้วเท่านั้น รูปแบบ ack ควรสะท้อนผลจริง:

```json
{
  "commandId": "01J...",
  "deviceId": "controller01",
  "result": "applied",
  "state": "ON",
  "reportedAt": "2026-12-14T00:00:02Z"
}
```

ใน namespace ปัจจุบันให้รักษา payload contract ที่ firmware ใช้อยู่ หากจะเพิ่ม command ID และ ack topic ควรออกแบบ compatibility version ใหม่และทดสอบ integration ก่อน deploy

## Availability, offline และความทนทาน

| เหตุการณ์ | Dashboard | Backend/EMQX | ESP8266 |
|---|---|---|---|
| Wi-Fi หรือ broker หลุด | แสดงข้อมูล stale/offline และปิดปุ่มที่อาจทำให้เข้าใจว่าคำสั่งสำเร็จ | บันทึก disconnect/authorization errors; ไม่ควร queue คำสั่งค้างแบบไม่หมดอายุ | เข้า safe state ตามชนิดโหลด; reconnect แบบ exponential backoff และสุ่ม jitter |
| token หมดอายุ | หยุด publish, ขอ token ใหม่ผ่าน HTTPS หลัง Firebase session ยัง valid แล้ว reconnect | ปฏิเสธ token หมดอายุ | ไม่เกี่ยวกับ Firebase; ใช้ device credential และ reconnect policy |
| Firebase/API ใช้งานไม่ได้ | ไม่ออก MQTT identity ใหม่; แจ้งผู้ใช้และคง/ตัด connection ตาม policy | ปิดการออกสิทธิ์ใหม่; token เดิมมีผลได้จนหมดอายุ จึงควรกำหนด TTL | ทำงานตาม local safety policy และไม่รับคำสั่งใหม่ถ้าไม่มี broker |
| sensor/data ค้าง | แสดงเวลา last-seen และเตือน stale data | ตรวจอัตราข้อความผิดปกติและ session churn | ส่ง heartbeat พร้อม timestamp/uptime ตามความสามารถ |
| คำสั่งไม่สำเร็จ | แสดง pending แล้ว timeout หรือ failure; ให้ operator ตรวจสถานะจริง | บันทึก authorization และ command correlation | ปฏิเสธ payload ผิด, หมดอายุ, ซ้ำ หรือขัดกับ interlock |

การควบคุมปั๊มหรือวาล์วต้องทำงานได้อย่างปลอดภัยแม้ cloud, Firebase หรือ Wi-Fi ขัดข้อง กำหนดแต่ละโหลดให้ชัดว่าเมื่อ offline ควรคงสถานะ, ปิด หรือใช้ local schedule ตามผลกระทบด้านความปลอดภัย

## Observability และ audit

เก็บข้อมูลที่ช่วยวิเคราะห์เหตุการณ์โดยไม่บันทึก secret หรือ token เต็มรูปแบบ:

- Backend: Firebase UID, farm ID, role ที่ใช้ตัดสินใจ, ผล allow/deny, token issuance time, expiry, request correlation ID
- EMQX: client ID, username/identity, connect/disconnect, auth failures, ACL denies, session count และ traffic
- ESP: firmware version, device identity, reconnect count, uptime, sensor freshness, command ID/result และ reset reason
- Dashboard: command pending/ack/timeout และ last-seen time โดยไม่เก็บ Firebase ID token ใน log

ตั้ง alert สำหรับ ACL deny เพิ่มขึ้นผิดปกติ, device offline นาน, sensor stale, reconnect loop และคำสั่งควบคุมที่ไม่มี ack อย่าเปิด MQTT debug logs ที่พิมพ์ credential หรือ payload ลับใน production

## การ rollout แนะนำ

1. **ตรึงสัญญาปัจจุบัน:** บันทึก topic, payload, QoS, retain, LWT และ firmware version ที่ติดตั้งจริง
2. **สร้าง identities:** credential แยก ESP แต่ละตัว; role identity แยก ผู้มีสิทธิ์ควบคุม/ผู้ชม หรือ token issuer เมื่อใช้ Dedicated
3. **ตั้ง deny-by-default:** อนุญาต ESP publish เฉพาะ status/telemetry และ subscribe เฉพาะ command; ผู้ชม อ่านอย่างเดียว; ผู้มีสิทธิ์ควบคุม publish เฉพาะ relay/mode/schedule ที่อนุมัติ
4. **ทำ backend auth gate:** ตรวจ Firebase token, membership, active state และ farm scope ทุกครั้งก่อนออกสิทธิ์ MQTT
5. **ทดสอบ authorization:** ทดสอบ allow และ deny แยก ESP/ผู้มีสิทธิ์ควบคุม/ผู้ชม/ผู้ไม่มีสิทธิ์ รวมถึง `#`, `/set`, emergency และ config topics
6. **ทดสอบ command lifecycle:** QoS 1, non-retained, duplicate delivery, timeout, ack และ stale state ด้วยโหลดจำลองก่อนต่อปั๊มจริง
7. **ทดสอบ failure mode:** ตัด Wi-Fi, EMQX, Firebase/API และไฟเลี้ยง ให้ตรวจ safe state และ recovery
8. **เปิดใช้เป็นกลุ่มเล็ก:** เริ่มกับอุปกรณ์หนึ่งตัวและผู้ใช้ทดสอบ เก็บ metrics ก่อนเพิ่มอุปกรณ์
9. **เตรียม v3 เมื่อมีหลายฟาร์ม:** ออกแบบ tenant-aware topic/ACL, dual-run migration และแผน rollback

## ข้อเสนอ deployment สำหรับโปรเจกต์นี้

ระยะเริ่มต้นให้รักษา `smartfarm/v2/` และใช้อุปกรณ์ credential แยกราย ESP เปิด deny-by-default และให้ backend ตรวจ Firebase membership ก่อนจ่าย role credential หากต้องเปิดควบคุมจาก Dashboard โดยตรง ให้ประเมินความเสี่ยงของ broker password ที่ browser ถืออยู่ และอย่าใช้ credential ร่วมโดยไม่จำเป็น

หากต้องการ audit รายคน, revoke ผู้ใช้ทันทีขึ้น, token อายุสั้น หรือหลายฟาร์ม ให้ใช้ Dedicated Flex กับ backend-issued MQTT JWT ที่จำกัด ACL ตาม UID/farm หรือใช้ HTTPS command gateway เพื่อลด broker access จาก browser เลือกตามงบและความต้องการด้าน isolation โดยแยกต้นทุน broker ออกจากค่า backend, database, logging และ egress ทั้งระบบ

## แหล่งอ้างอิงและเอกสารโปรเจกต์

- [Firebase ผู้มีสิทธิ์ควบคุม: Verify ID Tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
- [Firebase ผู้มีสิทธิ์ควบคุม: Custom Claims](https://firebase.google.com/docs/auth/admin/custom-claims)
- [EMQX Cloud: Authentication overview](https://docs.emqx.com/en/cloud/latest/deployments/auth_overview.html)
- [EMQX Cloud: JWT authentication](https://docs.emqx.com/en/cloud/latest/deployments/jwt_auth.html)
- [EMQX: JWT ACL format](https://docs.emqx.com/en/emqx/latest/guides/access-control/authn/acl.html)
- [EMQX Cloud: ACL best practices](https://docs.emqx.com/en/cloud/latest/best_practices/acl_v5.html)
- โปรเจกต์ Smart Farm: `mqtt-topics.md`, `mqtt-firmware-provisioning.md`, `firmware.md`, `dashboard-emqx-setup.md`, `firebase-auth-setup.md`
- รายงาน ACL และการเปรียบเทียบ EMQX: [เอกสารออกแบบ MQTT Topic และ ACL](mqtt-topic-acl-emqx-comparison.md)


## Implementation และ deployment status

Gateway code/tests และ Dashboard transport integration อยู่ใน source tree ปัจจุบัน; Cloud Run endpoint ยังไม่สร้าง/ตั้งค่า, EMQX credentials และ ACL ยังต้อง provision จากเจ้าของบัญชี, Firebase production permissions ยังต้องตรวจ, และ hardware test ยังไม่ได้ทำ. ขั้นตอนตั้งค่าอยู่ใน `backend/mqtt-gateway/README.md`. Dashboard ที่ GitHub Pages อยู่เดิมจะยังไม่ทำงานผ่าน gateway จนกว่า backend จะ deploy และใส่ URL จริงใน `dashboard/js/config.js`; การแก้ใน local repo ยังไม่เผยแพร่.
