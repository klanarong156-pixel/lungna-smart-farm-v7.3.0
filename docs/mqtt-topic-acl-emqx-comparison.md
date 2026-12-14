# ออกแบบ MQTT Topic และ ACL สำหรับ Smart Farm

## ข้อเสนอแนะหลัก

แนวทางที่เลือกสำหรับรุ่นปัจจุบัน: คง namespace `smartfarm/v2/`, ใช้ ESP8266 ต่อ EMQX โดยตรงด้วย per-device identity และให้ browser ต่อผ่าน `backend/mqtt-gateway/`. Firebase Auth/membership/role ถูกตรวจที่ gateway; EMQX เห็น server-side gateway principal ไม่ใช่ผู้ใช้ browser โดยตรง. ห้ามฝัง/ส่ง broker credentials ให้ browser.

EMQX Cloud Serverless เหมาะกับระบบขนาดเล็กและมีต้นทุนต่ำ แต่ไม่มี JWT Authentication, HTTP Authentication หรือ external authorization จึงใช้ Firebase ID token เป็น MQTT credential โดยตรงไม่ได้ หากต้องการ token อายุสั้นและ ACL รายผู้ใช้แบบไดนามิก Dedicated Flex รองรับทางเลือกเหล่านี้มากกว่า เอกสาร EMQX ระบุข้อจำกัดและ feature matrix ไว้ชัดเจน [Authentication](https://docs.emqx.com/en/cloud/latest/deployments/auth_overview.html) · [Product Plans](https://docs.emqx.com/en/cloud/latest/price/plans.html)

## 1. หลักการแยกความรับผิดชอบ

- **Firebase Auth:** ยืนยันตัวตนผู้ใช้และบัญชีที่ล็อกอิน
- **ระบบจัดการสมาชิก/บทบาท:** ระบุผู้ใช้เป็น `admin` หรือ `viewer` ใน farm ที่กำหนด
- **Backend ที่เชื่อถือได้:** ตรวจ Firebase ID token และสถานะ membership ก่อนออกสิทธิ์ MQTT
- **EMQX:** บังคับ Publish/Subscribe ACL ตาม MQTT identity ที่เชื่อมต่อจริง
- **ESP8266:** ใช้ device identity ของตัวเอง ไม่ใช้ Firebase user/password

อย่าเชื่อค่าบทบาทที่ส่งมาจาก browser เช่น `{role: "admin"}` โดยไม่ตรวจ ID token และข้อมูลสมาชิกฝั่ง server Firebase แนะนำให้กำหนด custom claims จาก privileged server และตรวจ ID token บน backend ก่อนใช้ยืนยันตัวตน [Firebase custom claims](https://firebase.google.com/docs/auth/admin/custom-claims) · [Firebase verify ID tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens)

## 2. Topic ที่เข้ากันได้กับ firmware ปัจจุบัน

โค้ดปัจจุบันใช้ `smartfarm/v2/` และไม่รับคำสั่งจาก namespace รุ่นเก่าที่ไม่มี `/v2/` การเปลี่ยน prefix หรือเพิ่ม farm/device ID ต้องปล่อย Dashboard และ firmware ที่เข้ากันได้พร้อมกัน ดูสัญญา topic ในเอกสารของโปรเจกต์ `mqtt-topics.md` และ `mqtt-firmware-provisioning.md`

| Topic | ทิศทางปกติ | QoS/retain ตามสัญญาปัจจุบัน | ACL หลัก |
|---|---|---|---|
| `smartfarm/v2/status/online` | ESP → clients | retained; LWT `false` | ESP publish; Admin/Viewer subscribe |
| `smartfarm/v2/status/device` | ESP → clients | retained heartbeat/diagnostics | ESP publish; Admin/Viewer subscribe |
| `smartfarm/v2/sensor/dht11` | ESP → clients | non-retained | ESP publish; Admin/Viewer subscribe |
| `smartfarm/v2/relay/{id}/status` | ESP → clients | retained | ESP publish; Admin/Viewer subscribe |
| `smartfarm/v2/relay/{id}/set` | Dashboard → ESP | QoS 1, non-retained | Admin publish; ESP subscribe |
| `smartfarm/v2/mode/status` | ESP → clients | retained | ESP publish; Admin/Viewer subscribe |
| `smartfarm/v2/mode/set` | Dashboard → ESP | QoS 1, non-retained | Admin publish; ESP subscribe |
| `smartfarm/v2/schedule/{id}/status` | ESP → clients | retained | ESP publish; Admin/Viewer subscribe |
| `smartfarm/v2/schedule/{id}/set` | Dashboard → ESP | QoS 1, non-retained | Admin publish; ESP subscribe |
| `smartfarm/v2/emergency/status` | ESP → clients | retained | ESP publish; Admin/Viewer subscribe |
| `smartfarm/v2/emergency/set` | Command source → ESP | non-retained | ESP subscribe; deny Dashboard unless explicit feature is approved |
| `smartfarm/v2/system/error` | ESP → clients | non-retained | ESP publish; Admin/Viewer subscribe |
| `smartfarm/v2/time` | ESP → clients | as implemented | ESP publish; Admin/Viewer subscribe if UI needs it |
| `smartfarm/v2/config/telegram/status` | ESP → clients | as implemented | ESP publish; Admin/Viewer subscribe only if needed |
| `smartfarm/v2/config/telegram/{set,test}` | Admin/config service → ESP | non-retained | ESP subscribe; deny Viewer and default Dashboard |
| `smartfarm/v2/reminder/status` | ESP → clients | as implemented | ESP publish; Admin/Viewer subscribe if UI needs it |
| `smartfarm/v2/reminder/set` | Admin/config service → ESP | non-retained | ESP subscribe; deny Viewer and default Dashboard |
| `smartfarm/v2/ai/alert/status` | ESP → clients | as implemented | ESP publish; Admin/Viewer subscribe if UI needs it |
| `smartfarm/v2/ai/alert/set` | Admin/config service → ESP | non-retained | ESP subscribe; deny Viewer and default Dashboard |

Relay/schedule IDs ที่ใช้ในโปรเจกต์คือ `pump`, `zone1`, `lighthome`, `lightsala` การใช้ `+` ใน ACL ทำให้กฎครอบคลุมหนึ่งระดับ เช่น `relay/+/status`; ถ้าต้องการจำกัด ID ให้แคบที่สุด ให้สร้างกฎแยกต่อ ID แทน wildcard

### กฎมาตรฐานที่ควรใช้กับคำสั่ง

- คำสั่ง relay/mode/schedule ใช้ QoS 1 และ `retain: false` ตาม protocol ปัจจุบัน
- ห้ามให้ Dashboard Publish ไปยัง `#`, `smartfarm/v2/#` หรือ topic ที่มี `/status`
- จำกัด `emergency/set` และ configuration topics ให้เฉพาะผู้มีสิทธิ์ที่กำหนดชัดเจน หรือปิดไว้จนกว่าจะมี workflow/การทดสอบรองรับ
- MQTT PUBACK แปลว่า broker รับข้อความ ไม่ใช่หลักฐานว่า ESP ทำงานสำเร็จ Dashboard ต้องรอ status/ack ที่ตรงกับคำสั่ง
- ACL ใน broker ควบคุมขอบเขต topic แต่ไม่แทน hardware interlock, relay safety หรือการยืนยันสถานะโหลดจริง

## 3. ACL สำหรับสาม client identities

ตั้งกฎใน **Access Control → Authorization** โดยแยก Publish และ Subscribe อย่าใช้ `Publish & Subscribe` หาก client ไม่จำเป็นต้องใช้ทั้งสองทิศทาง

### ESP8266: `smartfarm-device`

| สิทธิ์ | Topic filter |
|---|---|
| Publish | `smartfarm/v2/status/online` |
| Publish | `smartfarm/v2/status/device` |
| Publish | `smartfarm/v2/sensor/dht11` |
| Publish | `smartfarm/v2/relay/+/status` |
| Publish | `smartfarm/v2/mode/status` |
| Publish | `smartfarm/v2/schedule/+/status` |
| Publish | `smartfarm/v2/emergency/status` |
| Publish | `smartfarm/v2/system/error` |
| Publish | `smartfarm/v2/time` |
| Publish | `smartfarm/v2/config/telegram/status` |
| Publish | `smartfarm/v2/reminder/status` |
| Publish | `smartfarm/v2/ai/alert/status` |
| Subscribe | `smartfarm/v2/relay/+/set` |
| Subscribe | `smartfarm/v2/schedule/+/set` |
| Subscribe | `smartfarm/v2/mode/set` |
| Subscribe | `smartfarm/v2/emergency/set` |
| Subscribe | `smartfarm/v2/config/telegram/set` |
| Subscribe | `smartfarm/v2/config/telegram/test` |
| Subscribe | `smartfarm/v2/reminder/set` |
| Subscribe | `smartfarm/v2/ai/alert/set` |

ESP ไม่ควร Publish ไปยัง `/set` และไม่จำเป็นต้อง Subscribe status topics หากไม่ได้ใช้ฟีเจอร์ Telegram, reminder หรือ AI alert ให้ตัดกฎของฟีเจอร์นั้นออกหลังตรวจ firmware รุ่นที่ติดตั้งจริง

### Gateway EMQX identity (server-side)

| สิทธิ์ | Topic filter |
|---|---|
| Subscribe | `smartfarm/v2/status/online` |
| Subscribe | `smartfarm/v2/status/device` |
| Subscribe | `smartfarm/v2/sensor/dht11` |
| Subscribe | `smartfarm/v2/relay/+/status` |
| Subscribe | `smartfarm/v2/mode/status` |
| Subscribe | `smartfarm/v2/schedule/+/status` |
| Subscribe | `smartfarm/v2/emergency/status` |
| Subscribe | `smartfarm/v2/system/error` |
| Publish | `smartfarm/v2/relay/+/set` |
| Publish | `smartfarm/v2/mode/set` |
| Publish | `smartfarm/v2/schedule/+/set` |

ไม่ให้ Admin publish `emergency/set`, Telegram, reminder หรือ AI configuration ตามค่าเริ่มต้น ให้เพิ่มแต่ละหัวข้อเฉพาะเมื่อกำหนดผู้รับผิดชอบ ยืนยัน payload และทดสอบการปฏิเสธสิทธิ์แล้ว

### Firebase roles ผ่าน Gateway

| สิทธิ์ | Topic filter |
|---|---|
| Subscribe | `smartfarm/v2/status/online` |
| Subscribe | `smartfarm/v2/status/device` |
| Subscribe | `smartfarm/v2/sensor/dht11` |
| Subscribe | `smartfarm/v2/relay/+/status` |
| Subscribe | `smartfarm/v2/mode/status` |
| Subscribe | `smartfarm/v2/schedule/+/status` |
| Subscribe | `smartfarm/v2/emergency/status` |
| Subscribe | `smartfarm/v2/system/error` |
| Publish | ไม่มี |

Gateway ปฏิเสธ publish ของ role `viewer` ทุก topic รวมถึง `/set`; owner/operator ได้เฉพาะ relay/mode/schedule ที่ตรวจ payload แล้ว. EMQX เห็น gateway service identity จึงจำเป็นต้องใช้ ACL ของ EMQX จำกัด service account ให้แคบ และห้ามใช้สิทธิ์ superuser/public allow.

### Fallback deny

เปิด whitelist behavior โดยเพิ่มกฎ All Users: `Deny` + `Publish & Subscribe` + topic `#` แล้วตรวจ authorization ordering ให้ username-specific rules ถูกพิจารณาก่อน All Users fallback EMQX Cloud ระบุว่า default authorization เป็น blacklist mode ซึ่งอนุญาตโดยปริยาย และอธิบายการเพิ่ม deny `#` เพื่อเปลี่ยนเป็น whitelist mode [EMQX Cloud ACL best practices](https://docs.emqx.com/en/cloud/latest/best_practices/acl_v5.html)

หลังตั้งค่าให้ทดสอบ positive และ negative cases ด้วย MQTTX/client ทดสอบทุก identity แล้ว disconnect/reconnect ก่อนตรวจผล ห้ามถือว่า client ต่อ broker ได้แปลว่า Subscribe ทุก topic ผ่าน

## 4. ผูก Firebase Auth กับ MQTT ตามระดับ deployment

### แนวทาง A ที่เลือก: คง EMQX Serverless + WebSocket Gateway

Serverless รองรับ built-in username/password authentication และ Client/Topic ACL แต่ไม่รองรับ JWT หรือ external auth/authz ตาม feature matrix ปัจจุบัน [EMQX Authentication](https://docs.emqx.com/en/cloud/latest/deployments/auth_overview.html) · [EMQX Cloud ACL](https://docs.emqx.com/en/cloud/latest/best_practices/acl_v5.html)

รูปแบบใช้งาน:

1. Firebase Auth login ใน Dashboard
2. Dashboard ส่ง Firebase ID token ใน auth frame แรกผ่าน WSS ไป Gateway
3. Gateway ตรวจ token ด้วย Firebase Admin SDK และอ่าน active membership/role ล่าสุด
4. Gateway คุม read allowlist และ validation/authorization ของ command แล้ว relay MQTT ด้วย service credential ที่อยู่ใน Cloud Run
5. EMQX ACL จำกัด upstream gateway identity และ per-device ESP identity; browser ไม่ได้รับ MQTT username/password

Gateway principal มีสิทธิ์กว้างกว่า browser จึงเป็น trusted component ที่ต้องป้องกัน: ใช้ Secret Manager, least-privilege EMQX ACL, exact allowed origins, limits, membership recheck และ logging โดยไม่บันทึก token/secret. Per-user authorization เกิดใน Gateway เพราะ Serverless ไม่ได้รู้ Firebase role.

### ทางเลือก B: Dedicated Flex พร้อม backend-issued JWT

แนวทางที่เหมาะกับสิทธิ์ Admin/Viewer แบบรายผู้ใช้คือให้ backend ตรวจ Firebase ID token ก่อน แล้วออก **MQTT token แยกจาก Firebase token** อายุสั้น พร้อม ACL จำกัด role และ farm/topic จากนั้น EMQX ตรวจลายเซ็น token และใช้ ACL claim บังคับสิทธิ์

ตัวอย่าง payload เชิงแนวคิดสำหรับ Admin (เซ็นด้วย private key ของระบบ; ห้ามส่ง private key ให้ client):

```json
{
  "exp": 1790000000,
  "username": "dashboard-user-uid123",
  "clientid": "dash-uid123-browserA",
  "acl": [
    {"permission":"allow","action":"subscribe","topic":"smartfarm/v2/status/online"},
    {"permission":"allow","action":"subscribe","topic":"smartfarm/v2/status/device"},
    {"permission":"allow","action":"subscribe","topic":"smartfarm/v2/sensor/dht11"},
    {"permission":"allow","action":"subscribe","topic":"smartfarm/v2/relay/+/status"},
    {"permission":"allow","action":"subscribe","topic":"smartfarm/v2/mode/status"},
    {"permission":"allow","action":"subscribe","topic":"smartfarm/v2/schedule/+/status"},
    {"permission":"allow","action":"subscribe","topic":"smartfarm/v2/emergency/status"},
    {"permission":"allow","action":"subscribe","topic":"smartfarm/v2/system/error"},
    {"permission":"allow","action":"publish","topic":"smartfarm/v2/relay/+/set","qos":[1],"retain":false},
    {"permission":"allow","action":"publish","topic":"smartfarm/v2/mode/set","qos":[1],"retain":false},
    {"permission":"allow","action":"publish","topic":"smartfarm/v2/schedule/+/set","qos":[1],"retain":false}
  ]
}
```

Viewer token ใช้รายการ Subscribe ชุดเดียวกัน แต่ไม่มี Publish rules หากมีการเรียกใช้ปลายทางที่ไม่ได้อยู่ใน ACL ให้ตรวจ fallback authorization เพื่อให้ถูก deny แทนการปล่อยผ่าน

EMQX JWT ACL รองรับ permission/action/topic และ optional QoS/retain fields ในรูปแบบ ACL ใหม่ตั้งแต่ v5.5.0; ตรวจเวอร์ชัน Dedicated Flex และลำดับ authorizers ก่อน rollout [EMQX JWT ACL format](https://docs.emqx.com/en/emqx/latest/guides/access-control/authn/acl.html) Dedicated Flex รองรับ JWT Authentication และอาจใช้ public key/JWKS ตาม configuration ที่เลือก [EMQX JWT Authentication](https://docs.emqx.com/en/cloud/latest/deployments/jwt_auth.html)

อย่าส่ง Firebase ID token เข้า MQTT ตรง ๆ โดยไม่ตรวจความเข้ากันได้ของ issuer, key/JWKS, claims, revocation และ client binding ก่อน แนวทางที่ชัดเจนกว่าคือ Firebase token → ตรวจที่ backend → ออก MQTT JWT ของแอปที่มี `exp`, username/client ID และ ACL ที่ออกแบบมาเฉพาะ MQTT

## 5. แนะนำ topic รุ่นอนาคตสำหรับหลายฟาร์ม/หลายอุปกรณ์

namespace ปัจจุบันไม่ได้บรรจุ `farmId` หรือ `deviceId` ใน topic จึงเหมาะกับ deployment เดียวหรือ farm เดียวมากกว่า หากต้องรองรับหลายฟาร์ม ให้กำหนด schema รุ่นใหม่ก่อนเปลี่ยน firmware:

```text
smartfarm/v3/farms/{farmId}/devices/{deviceId}/status/online
smartfarm/v3/farms/{farmId}/devices/{deviceId}/status/device
smartfarm/v3/farms/{farmId}/devices/{deviceId}/sensor/dht11
smartfarm/v3/farms/{farmId}/devices/{deviceId}/relay/{relayId}/status
smartfarm/v3/farms/{farmId}/devices/{deviceId}/relay/{relayId}/set
smartfarm/v3/farms/{farmId}/devices/{deviceId}/mode/status
smartfarm/v3/farms/{farmId}/devices/{deviceId}/mode/set
smartfarm/v3/farms/{farmId}/devices/{deviceId}/schedule/{scheduleId}/status
smartfarm/v3/farms/{farmId}/devices/{deviceId}/schedule/{scheduleId}/set
```

ประโยชน์คือ backend ออก ACL ของ Admin/Viewer ให้จำกัดอยู่ใน `{farmId}` เดียวได้ และ ESP จำกัดอยู่ที่ `{deviceId}` ของตัวเอง ห้ามใช้ `+` ครอบทุก farm ใน credential ที่ให้ผู้ใช้ทั่วไป และอย่าเปลี่ยน v2 เป็น v3 แบบเงียบ ๆ ให้ทำ migration ที่ทดสอบ compatibility ของ Dashboard, firmware, retained topics และ ACL พร้อมกัน

## 6. ต้นทุนและความปลอดภัย

| หัวข้อ | EMQX Serverless | EMQX Dedicated Flex |
|---|---|---|
| รูปแบบคิดเงิน | ตาม session minutes, traffic และ rule actions | ค่าคลัสเตอร์ตาม tier ที่จอง + public egress |
| ราคาเริ่มต้นหน้า pricing | $0/เดือนภายใน free quota; เกิน quota คิดเพิ่ม | เริ่ม $0.32/ชั่วโมง หรือประมาณ $234/เดือน ตามราคาแสดงปัจจุบัน |
| Free quota | 1 ล้าน session-minutes, 1 GB traffic, 1 ล้าน rule actions/เดือน | 100 GB public egress/เดือนตาม pricing docs; มี trial 14 วันตาม plan matrix |
| ตัวอย่างราคา overage | $2 ต่อ 1M session-minutes; $0.15/GB traffic; $0.25 ต่อ 1M rule actions | public egress เกินโควตา $0.15/GB; ราคาฐานเพิ่มตาม sessions/TPS tier |
| ขนาด/การแยกทรัพยากร | shared multi-tenant; จำกัดสูงสุด 1,000 sessions และ 1,000 deployment TPS ตาม feature matrix | isolated dedicated cluster; capacity ตาม tier และมี private networking/VPC options |
| Authentication | Password และ X.509 ตาม feature matrix; ไม่มี JWT/extended auth บน Serverless | รองรับ password, JWT, X.509 และ extended auth ตามแผน/configuration |
| External auth/ACL | ไม่รองรับ external authorization | รองรับ feature ขั้นสูงตาม deployment, version และ config |
| SLA/Support | 99.9% SLA, support 8x5 ตาม plan matrix | 99.99% SLA, support 24x7 ตาม plan matrix |
| ความเสี่ยงหลัก | ง่าย/ถูก แต่ role-based dynamic authorization ต้องทำเพิ่มที่ backend และการแชร์ role credentials เสี่ยง | มีค่าใช้จ่ายคงที่กว่าและต้องดูแล token issuer, signing keys, ACL claims, expiry/revocation และ monitoring |

แหล่งราคา: [EMQX Pricing](https://www.emqx.com/en/pricing) และ [Pricing and Billing](https://docs.emqx.com/en/cloud/latest/price/pricing.html) ราคา Dedicated Flex แตกต่างตาม cloud provider, region, tier และ billing method; หน้า deployment ที่เลือกเป็นราคาที่ใช้จริง ควรคำนวณ session minutes, traffic และ rule actions จากการใช้งานจริงก่อนตัดสินใจ

### ตัวอย่างประมาณต้นทุนฐาน Dedicated Flex

ที่ราคาเริ่มต้น $0.32/ชั่วโมง หากเปิดตลอดเดือน 730 ชั่วโมง จะมี base fee ประมาณ `$0.32 × 730 = $233.60` ต่อเดือน ก่อน traffic ที่เกิน free quota และค่าใช้จ่ายอื่น ราคาเริ่มต้นนี้เป็น tier เริ่มต้น ไม่ใช่ราคาเหมาะสมสำหรับทุก workload

Serverless อาจมีค่า broker เป็นศูนย์เมื่อใช้ต่ำกว่า free quota แต่ต้องตั้ง spend limit และเลือกว่าจะ suspend หรือ continue billing เมื่อถึง limit หากเลือก suspend ระบบอาจหยุดรับข้อมูล/คำสั่งเมื่อใช้ quota/limit หมด [Pricing and Billing](https://docs.emqx.com/en/cloud/latest/price/pricing.html)

## 7. แนวทางเลือกสำหรับโปรเจกต์นี้

- **เลือก Serverless** หากมี farm/อุปกรณ์จำนวนน้อย ใช้งานไม่หนัก ยอมรับ role credentials แบบบริหารผ่าน backend หรือสร้าง MQTT gateway ได้ และต้องการหลีกเลี่ยง fixed monthly cost
- **เลือก Dedicated Flex** หากต้องการ MQTT token อายุสั้นรายผู้ใช้, ACL claim แยก Admin/Viewer แบบไดนามิก, external authentication/authorization, private networking หรือ SLA/support ระดับสูงกว่า
- **ก่อนย้าย:** ต้นทุนและความปลอดภัยต้องชั่งพร้อมกัน การย้ายไป Dedicated Flex ไม่ได้ทำให้ระบบปลอดภัยขึ้นเอง ต้องสร้าง token issuer ที่ตรวจ Firebase จริง ตั้ง ACL และ deny-by-default, จำกัด client ID, ตั้ง expiry/key rotation และทดสอบ revoke/disconnect ให้ครบ
- **สำหรับฟาร์มควบคุมปั๊ม/รีเลย์:** เริ่มด้วย Serverless ได้ถ้า broker ACL และ backend role gate มีครบ แต่ห้ามใช้ shared Admin password ในหน้าเว็บหรือส่ง credential เดียวให้ Viewer และ Admin

## 8. Checklist ก่อนเปิดใช้งาน

1. Firebase Admin SDK ตรวจ ID token และตรวจ active membership/role จากข้อมูลฝั่ง server
2. ผู้ใช้ Viewer publish `/set` ไม่ได้; Admin publish ได้เฉพาะ relay/mode/schedule ที่อนุมัติ
3. ESP publish ได้เฉพาะ telemetry/status และ subscribe ได้เฉพาะ command topics
4. All Users fallback deny `#` ทำงานและ authorization ordering ถูกต้อง
5. ทุก command เป็น non-retained และมี status/ack ฝั่งอุปกรณ์
6. ทดสอบ allow และ deny สำหรับทุก identity รวมถึง user ไม่มี ACL
7. มีแผนหมุน/เพิกถอน credential และตัด MQTT sessions ที่กำลังเชื่อมต่อ
8. ทดสอบ relay/pump โดยถอดโหลดจริงก่อน และรักษา hardware safety interlock แยกจาก MQTT

## แหล่งอ้างอิง

- [Firebase: Control Access with Custom Claims and Security Rules](https://firebase.google.com/docs/auth/admin/custom-claims)
- [Firebase: Verify ID Tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
- [EMQX Cloud: Authentication](https://docs.emqx.com/en/cloud/latest/deployments/auth_overview.html)
- [EMQX Cloud: Authorization ACL Best Practices](https://docs.emqx.com/en/cloud/latest/best_practices/acl_v5.html)
- [EMQX Cloud: JWT Authentication](https://docs.emqx.com/en/cloud/latest/deployments/jwt_auth.html)
- [EMQX: JWT ACL Format](https://docs.emqx.com/en/emqx/latest/guides/access-control/authn/acl.html)
- [EMQX Cloud: Product Plans](https://docs.emqx.com/en/cloud/latest/price/plans.html)
- [EMQX Cloud: Pricing and Billing](https://docs.emqx.com/en/cloud/latest/price/pricing.html)
- [EMQX Pricing](https://www.emqx.com/en/pricing)
- Smart Farm repo docs: `mqtt-topics.md`, `mqtt-firmware-provisioning.md`


## สถานะ implementation ของ gateway

มี source, policy/integration tests และ deployment guide ใน `backend/mqtt-gateway/`. ยังไม่ได้ deploy Cloud Run, provision EMQX service principal/ACL หรือทดสอบกับ Firebase/EMQX production. รายการ READ_FILTERS และคำสั่งที่รับได้ใน `backend/mqtt-gateway/src/policy.mjs` คือขอบเขตจริงของ dashboard gateway รุ่นนี้; อย่าเพิ่ม ACL/topic โดยไม่ทดสอบ firmware และ UI.
