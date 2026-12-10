# Firebase Authentication and membership

Dashboard ใช้ Firebase Authentication แบบ Email/Password และอนุญาตให้เข้าแอปเมื่อ `/members/{uid}` มี `active: true` และ role ที่รองรับเท่านั้น: `admin`, `owner` (legacy), `operator` หรือ `viewer`. หากอ่าน membership ไม่ได้, record หายหรือถูกปิด, role ไม่ถูกต้อง หรือสิทธิ์ถูกเพิกถอนระหว่าง session ระบบปิดหน้าแอปและตัด MQTT client ที่เชื่อมต่ออยู่

ใช้ Firebase project `lungna-smart-farm-2026-auth` เท่านั้นสำหรับ dashboard นี้. Firebase Hosting URL คือ <https://lungna-smart-farm-2026-auth.web.app/>. โปรเจกต์เดิม `lungna-smart-farm` ไม่ได้ใช้กับการตั้งค่านี้

## เตรียม Authentication และบัญชี admin

1. ใน Firebase Console ของโปรเจกต์ `lungna-smart-farm-2026-auth` เปิด Email/Password ใน **Authentication → Sign-in method**. อย่าเปิด public sign-up; dashboard ไม่มีแบบฟอร์มสมัครสมาชิก
2. ใช้บัญชีเพียงบัญชีเดียวที่มีอยู่แล้วใน **Authentication → Users** เป็น admin. ห้ามสร้างบัญชี admin ใหม่. คัดลอก UID ของบัญชีเดิม
3. ใน Realtime Database สร้าง `/members/{UID}` ของบัญชีเดิมเป็น:

   ```json
   { "active": true, "role": "admin" }
   ```

4. สำหรับผู้ปฏิบัติงานให้ใช้ `operator`; สำหรับผู้ชมแบบอ่านอย่างเดียวให้ใช้ `viewer`. Script สำหรับสมาชิกทั่วไปรับเฉพาะสอง role นี้และใช้ UID ของบัญชีที่มีอยู่แล้ว
5. บัญชีเดิมที่ยังมี role `owner` รองรับเพื่อความเข้ากันได้ย้อนหลังและคงสิทธิ์ระดับ admin. ห้ามกำหนด `owner` ให้บัญชีใหม่หรือสมาชิกอื่น

Client อ่าน membership ได้เฉพาะ UID ของผู้ใช้ที่ลงชื่อเข้าใช้ และเขียน membership ไม่ได้. เปลี่ยนสิทธิ์ผ่าน Firebase Console หรือ trusted Admin SDK เท่านั้น. RTDB rules ใน `database.rules.json` ปิด root read/write และไม่ควรเปิดสิทธิ์ client เพิ่ม

การยืนยันตัวตนใช้ `browserSessionPersistence`; session จะไม่คงอยู่ข้าม browser session. ห้ามใส่ Firebase Admin SDK service-account credentials ในหน้าเว็บ. การแก้ source ต้อง deploy Hosting ใหม่โดยผู้ดูแลหลังตรวจสอบ branch; การเปลี่ยนแปลง source ในงานนี้ยังไม่ได้ deploy

## Role matrix สำหรับ UI

| Role | Telemetry | Relay/mode/schedule | MQTT connection | Settings | Finance |
| --- | --- | --- | --- | --- | --- |
| `admin` | Yes | Yes, with heartbeat/safety/confirmation/ACK | Yes | Yes | Yes |
| `owner` (legacy) | Yes | Yes, with heartbeat/safety/confirmation/ACK | Yes | Yes | Yes |
| `operator` | Yes | Yes, with heartbeat/safety/confirmation/ACK | Yes | Connection access only | No |
| `viewer` | Yes | Read-only | No | No | No |

## MQTT และขอบเขตความปลอดภัย

Role checks ใน JavaScript เป็น UI guard เท่านั้น ไม่ใช่ security boundary เพราะผู้ใช้ควบคุม browser และ client code ได้. MQTT Broker ACL เป็นขอบเขตจริงสำหรับ publish/subscribe. ห้ามใช้ browser MQTT credentials ที่มีสิทธิ์กว้างหรือ subscribe `#`; แยก EMQX users และ ACL ตามการใช้งาน. ห้ามใส่ MQTT/OTA passwords หรือ tokens ใน source, URL หรือ logs. Static hosting ยังคงเผยแพร่ source และ client bundles ต่อสาธารณะ

## ตรวจสอบก่อนและหลัง deploy

รันจาก root ของ repository:

```sh
python3 -m json.tool database.rules.json >/dev/null
node --test tests/auth-policy.test.cjs
./scripts/pre-deploy-check.sh
```

การทดสอบในเครื่องไม่ยืนยันบัญชีจริง, allowed domains, RTDB rules ที่ deploy แล้ว หรือ membership. หลัง deploy Hosting ให้ทดสอบ sign-in ด้วยบัญชี admin ที่อนุมัติ และทดสอบบัญชีที่ไม่มี membership กับบัญชีที่ membership ถูกปิดหรือเพิกถอน โดยไม่เปิด public sign-up
